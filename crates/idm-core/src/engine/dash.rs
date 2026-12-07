use crate::engine::retry::RetryPolicy;
use crate::engine::throttle::HierarchicalThrottler;
use crate::error::{classify_http_status, CoreError, Result};
use crate::models::HlsVariant;
use reqwest::Client;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use tokio::io::AsyncWriteExt;
use tokio::sync::Semaphore;
use tokio_util::sync::CancellationToken;
use url::Url;

#[derive(Debug, Clone)]
pub struct DashRepresentation {
    pub id: String,
    pub is_audio: bool,
    pub mime_type: String,
    pub codecs: Option<String>,
    pub bandwidth: u64,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub init_url: Option<String>,
    pub segment_urls: Vec<String>,
}

#[derive(Debug, Clone)]
pub struct DashManifest {
    pub representations: Vec<DashRepresentation>,
}

pub fn is_dash_url_or_mime(url: &str, mime: Option<&str>) -> bool {
    let url_clean = url.split('#').next().unwrap_or(url);
    let path_mpd = Url::parse(url_clean)
        .ok()
        .map(|u| u.path().to_ascii_lowercase().ends_with(".mpd"))
        .unwrap_or_else(|| url_clean.to_ascii_lowercase().contains(".mpd"));
    if path_mpd {
        return true;
    }
    if let Some(m) = mime {
        let lower = m.to_ascii_lowercase();
        if lower.contains("application/dash+xml") || lower.contains("dash+xml") {
            return true;
        }
    }
    false
}

fn extract_attr(tag: &str, name: &str) -> Option<String> {
    let double = format!("{name}=\"");
    if let Some(idx) = tag.find(&double) {
        let rest = &tag[idx + double.len()..];
        if let Some(end) = rest.find('"') {
            return Some(unescape_xml(&rest[..end]));
        }
    }
    let single = format!("{name}='");
    if let Some(idx) = tag.find(&single) {
        let rest = &tag[idx + single.len()..];
        if let Some(end) = rest.find('\'') {
            return Some(unescape_xml(&rest[..end]));
        }
    }
    None
}

fn unescape_xml(s: &str) -> String {
    s.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
}

fn extract_tag_blocks<'a>(xml: &'a str, tag_name: &str) -> Vec<(&'a str, &'a str)> {
    let mut blocks = Vec::new();
    let open_pat = format!("<{tag_name}");
    let close_pat = format!("</{tag_name}>");
    let mut cursor = 0;

    while let Some(rel_start) = xml[cursor..].find(&open_pat) {
        let start = cursor + rel_start;
        let after_name = start + open_pat.len();
        let next_ch = xml[after_name..].chars().next();
        if !matches!(next_ch, Some(' ' | '\t' | '\r' | '\n' | '>' | '/')) {
            cursor = after_name;
            continue;
        }
        let Some(tag_end_rel) = xml[after_name..].find('>') else {
            break;
        };
        let open_end = after_name + tag_end_rel + 1;
        let open_tag = &xml[start..open_end];
        if open_tag.ends_with("/>") {
            blocks.push((open_tag, ""));
            cursor = open_end;
            continue;
        }
        if let Some(close_rel) = xml[open_end..].find(&close_pat) {
            let body_end = open_end + close_rel;
            blocks.push((open_tag, &xml[open_end..body_end]));
            cursor = body_end + close_pat.len();
        } else {
            break;
        }
    }
    blocks
}

fn extract_first_base_url(xml_slice: &str) -> Option<String> {
    extract_tag_blocks(xml_slice, "BaseURL")
        .into_iter()
        .map(|(_, body)| unescape_xml(body.trim()))
        .find(|s| !s.is_empty())
}

fn resolve_dash_url(base: &Url, relative: &str) -> String {
    if relative.starts_with("http://") || relative.starts_with("https://") {
        relative.to_string()
    } else {
        base.join(relative)
            .map(|u| u.to_string())
            .unwrap_or_else(|_| relative.to_string())
    }
}

fn parse_iso8601_duration_secs(dur: &str) -> Option<f64> {
    let s = dur.trim().strip_prefix("PT")?;
    let mut total = 0.0;
    let mut num = String::new();
    for ch in s.chars() {
        if ch.is_ascii_digit() || ch == '.' {
            num.push(ch);
        } else {
            let val: f64 = num.parse().ok()?;
            num.clear();
            match ch {
                'H' | 'h' => total += val * 3600.0,
                'M' | 'm' => total += val * 60.0,
                'S' | 's' => total += val,
                _ => {}
            }
        }
    }
    if total > 0.0 {
        Some(total)
    } else {
        None
    }
}

fn expand_dash_template(
    tmpl: &str,
    rep_id: &str,
    bandwidth: u64,
    number: Option<u64>,
    time: Option<u64>,
) -> String {
    let mut out = tmpl
        .replace("$RepresentationID$", rep_id)
        .replace("$Bandwidth$", &bandwidth.to_string());
    if let Some(n) = number {
        out = out.replace("$Number$", &n.to_string());
        // Handle printf-style padded $Number%04d$
        while let Some(idx) = out.find("$Number%") {
            let rest = &out[idx + 8..];
            if let Some(end_rel) = rest.find('$') {
                let fmt = &rest[..end_rel];
                let width: usize = fmt
                    .trim_end_matches('d')
                    .parse()
                    .unwrap_or(1);
                let formatted = format!("{n:0width$}");
                let end = idx + 8 + end_rel + 1;
                out.replace_range(idx..end, &formatted);
            } else {
                break;
            }
        }
    }
    if let Some(t) = time {
        out = out.replace("$Time$", &t.to_string());
    }
    out.replace("$$", "$")
}

/// Parses an MPEG-DASH `.mpd` manifest into selectable video and audio representations.
pub fn parse_mpd_manifest(xml: &str, mpd_url: &str) -> Result<DashManifest> {
    let clean_url = mpd_url.split('#').next().unwrap_or(mpd_url);
    let mut root_base = Url::parse(clean_url)
        .map_err(|e| CoreError::InvalidInput(format!("Invalid DASH MPD URL: {e}")))?;

    let mpd_duration_secs = extract_tag_blocks(xml, "MPD")
        .first()
        .and_then(|(tag, _)| extract_attr(tag, "mediaPresentationDuration"))
        .and_then(|d| parse_iso8601_duration_secs(&d));

    // Check top-level BaseURL before first Period
    let pre_period = xml.split("<Period").next().unwrap_or(xml);
    if let Some(top_base) = extract_first_base_url(pre_period) {
        if let Ok(joined) = root_base.join(&top_base) {
            root_base = joined;
        }
    }

    let mut representations = Vec::new();
    let adaptation_sets = extract_tag_blocks(xml, "AdaptationSet");

    for (aset_tag, aset_body) in adaptation_sets {
        let aset_mime = extract_attr(aset_tag, "mimeType").unwrap_or_default();
        let aset_content = extract_attr(aset_tag, "contentType").unwrap_or_default();
        let aset_tmpl = extract_tag_blocks(aset_body, "SegmentTemplate").into_iter().next();

        let mut aset_base = root_base.clone();
        let pre_rep = aset_body.split("<Representation").next().unwrap_or(aset_body);
        if let Some(b) = extract_first_base_url(pre_rep) {
            if let Ok(joined) = aset_base.join(&b) {
                aset_base = joined;
            }
        }

        for (rep_tag, rep_body) in extract_tag_blocks(aset_body, "Representation") {
            let id = extract_attr(rep_tag, "id")
                .unwrap_or_else(|| format!("rep_{}", representations.len() + 1));
            let mime_type = extract_attr(rep_tag, "mimeType")
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| aset_mime.clone());
            let codecs = extract_attr(rep_tag, "codecs");
            let bandwidth = extract_attr(rep_tag, "bandwidth")
                .and_then(|v| v.parse::<u64>().ok())
                .unwrap_or(0);
            let width = extract_attr(rep_tag, "width").and_then(|v| v.parse::<u32>().ok());
            let height = extract_attr(rep_tag, "height").and_then(|v| v.parse::<u32>().ok());

            let is_audio = aset_content.eq_ignore_ascii_case("audio")
                || mime_type.to_ascii_lowercase().starts_with("audio/");

            let mut rep_base = aset_base.clone();
            let rep_direct_base = extract_first_base_url(rep_body);
            if let Some(ref b) = rep_direct_base {
                if let Ok(joined) = rep_base.join(b) {
                    rep_base = joined;
                }
            }

            let mut init_url: Option<String> = None;
            let mut segment_urls: Vec<String> = Vec::new();

            // 1. Check SegmentList
            if let Some((_, list_body)) = extract_tag_blocks(rep_body, "SegmentList").into_iter().next() {
                if let Some((init_tag, _)) = extract_tag_blocks(list_body, "Initialization").into_iter().next() {
                    if let Some(src) = extract_attr(init_tag, "sourceURL") {
                        init_url = Some(resolve_dash_url(&rep_base, &src));
                    }
                }
                for (seg_tag, _) in extract_tag_blocks(list_body, "SegmentURL") {
                    if let Some(media) = extract_attr(seg_tag, "media") {
                        segment_urls.push(resolve_dash_url(&rep_base, &media));
                    }
                }
            }
            // 2. Check SegmentTemplate (representation-level or AdaptationSet-level)
            else if let Some((tmpl_tag, tmpl_body)) = extract_tag_blocks(rep_body, "SegmentTemplate")
                .into_iter()
                .next()
                .or(aset_tmpl)
            {
                if let Some(init_tmpl) = extract_attr(tmpl_tag, "initialization") {
                    let expanded = expand_dash_template(&init_tmpl, &id, bandwidth, None, None);
                    init_url = Some(resolve_dash_url(&rep_base, &expanded));
                }
                if let Some(media_tmpl) = extract_attr(tmpl_tag, "media") {
                    let start_num = extract_attr(tmpl_tag, "startNumber")
                        .and_then(|v| v.parse::<u64>().ok())
                        .unwrap_or(1);

                    let timeline_blocks = extract_tag_blocks(tmpl_body, "SegmentTimeline");
                    if let Some((_, tl_body)) = timeline_blocks.into_iter().next() {
                        let mut cur_time: u64 = 0;
                        let mut seg_num = start_num;
                        for (s_tag, _) in extract_tag_blocks(tl_body, "S") {
                            if let Some(t) = extract_attr(s_tag, "t").and_then(|v| v.parse::<u64>().ok()) {
                                cur_time = t;
                            }
                            let d = extract_attr(s_tag, "d")
                                .and_then(|v| v.parse::<u64>().ok())
                                .unwrap_or(0);
                            let repeat = extract_attr(s_tag, "r")
                                .and_then(|v| v.parse::<i64>().ok())
                                .unwrap_or(0)
                                .max(0) as u64;
                            for _ in 0..=repeat {
                                let expanded = expand_dash_template(
                                    &media_tmpl,
                                    &id,
                                    bandwidth,
                                    Some(seg_num),
                                    Some(cur_time),
                                );
                                segment_urls.push(resolve_dash_url(&rep_base, &expanded));
                                cur_time = cur_time.saturating_add(d);
                                seg_num += 1;
                                if segment_urls.len() >= 10_000 {
                                    break;
                                }
                            }
                        }
                    } else if let (Some(dur), Some(ts), Some(total_s)) = (
                        extract_attr(tmpl_tag, "duration").and_then(|v| v.parse::<f64>().ok()),
                        extract_attr(tmpl_tag, "timescale").and_then(|v| v.parse::<f64>().ok()),
                        mpd_duration_secs,
                    ) {
                        if dur > 0.0 && ts > 0.0 {
                            let seg_sec = dur / ts;
                            let count = ((total_s / seg_sec).ceil() as u64).clamp(1, 10_000);
                            for idx in 0..count {
                                let expanded = expand_dash_template(
                                    &media_tmpl,
                                    &id,
                                    bandwidth,
                                    Some(start_num + idx),
                                    None,
                                );
                                segment_urls.push(resolve_dash_url(&rep_base, &expanded));
                            }
                        }
                    }
                }
            }
            // 3. Single-file direct BaseURL representation
            else if rep_direct_base.is_some() {
                segment_urls.push(rep_base.to_string());
            }

            if !segment_urls.is_empty() {
                representations.push(DashRepresentation {
                    id,
                    is_audio,
                    mime_type,
                    codecs,
                    bandwidth,
                    width,
                    height,
                    init_url,
                    segment_urls,
                });
            }
        }
    }

    if representations.is_empty() {
        return Err(CoreError::InvalidInput(
            "DASH manifest contains no downloadable representations".into(),
        ));
    }

    Ok(DashManifest { representations })
}

pub fn build_dash_variants(manifest: &DashManifest, mpd_url: &str) -> Vec<HlsVariant> {
    let base_mpd = mpd_url.split('#').next().unwrap_or(mpd_url);
    let mut videos: Vec<&DashRepresentation> = manifest
        .representations
        .iter()
        .filter(|r| !r.is_audio)
        .collect();
    videos.sort_by(|a, b| {
        b.height
            .unwrap_or(0)
            .cmp(&a.height.unwrap_or(0))
            .then_with(|| b.bandwidth.cmp(&a.bandwidth))
    });

    let mut audios: Vec<&DashRepresentation> = manifest
        .representations
        .iter()
        .filter(|r| r.is_audio)
        .collect();
    audios.sort_by(|a, b| b.bandwidth.cmp(&a.bandwidth));

    let mut out = Vec::new();
    for v in videos {
        let res = v.height.map(|h| format!("{h}p"));
        let kbps = v.bandwidth / 1000;
        let name = match (&res, kbps) {
            (Some(r), k) if k > 0 => format!("{r} DASH ({k} kbps)"),
            (Some(r), _) => format!("{r} DASH MP4"),
            (None, k) if k > 0 => format!("DASH Video ({k} kbps)"),
            _ => format!("DASH Video ({})", v.id),
        };
        out.push(HlsVariant {
            url: format!("{base_mpd}#idm_dash_rep={}", v.id),
            bandwidth: v.bandwidth,
            resolution: res,
            codecs: v.codecs.clone(),
            name,
            audio_url: None,
        });
    }
    if let Some(a) = audios.first() {
        let kbps = a.bandwidth / 1000;
        out.push(HlsVariant {
            url: format!("{base_mpd}#idm_dash_rep={}", a.id),
            bandwidth: a.bandwidth,
            resolution: Some("Audio".to_string()),
            codecs: Some("m4a".to_string()),
            name: if kbps > 0 {
                format!("Audio Only (DASH M4A, {kbps} kbps)")
            } else {
                "Audio Only (DASH M4A)".to_string()
            },
            audio_url: None,
        });
    }
    out
}

pub async fn probe_dash_variants_from_url(
    client: &Client,
    url: &str,
    headers: Option<&HashMap<String, String>>,
) -> Result<Vec<HlsVariant>> {
    let clean_url = url.split('#').next().unwrap_or(url);
    let mut req = client.get(clean_url);
    if let Some(hdrs) = headers {
        for (k, v) in hdrs {
            req = req.header(k.as_str(), v.as_str());
        }
    }
    let resp = req.send().await?;
    if !resp.status().is_success() {
        let st = resp.status();
        return Err(CoreError::HttpStatus {
            status: st.as_u16(),
            message: format!("DASH manifest HTTP {st}"),
            retry_after: None,
            classification: classify_http_status(st),
        });
    }
    let xml = resp.text().await?;
    let manifest = parse_mpd_manifest(&xml, clean_url)?;
    Ok(build_dash_variants(&manifest, clean_url))
}

#[allow(clippy::too_many_arguments)]
async fn download_rep_track(
    client: &Client,
    rep: &DashRepresentation,
    headers: Option<&HashMap<String, String>>,
    track_dir: &Path,
    output_file: &Path,
    max_connections: u32,
    throttler: HierarchicalThrottler,
    retry_policy: RetryPolicy,
    downloaded_counter: Arc<AtomicU64>,
    cancel: CancellationToken,
) -> Result<u64> {
    tokio::fs::create_dir_all(track_dir).await?;
    let mut all_urls = Vec::with_capacity(rep.segment_urls.len() + 1);
    if let Some(ref init) = rep.init_url {
        all_urls.push(init.clone());
    }
    all_urls.extend(rep.segment_urls.iter().cloned());

    let sem = Arc::new(Semaphore::new(max_connections.clamp(1, 32) as usize));
    let mut handles = Vec::with_capacity(all_urls.len());

    for (idx, seg_url) in all_urls.into_iter().enumerate() {
        let sem = sem.clone();
        let client = client.clone();
        let headers = headers.cloned();
        let seg_path = track_dir.join(format!("seg_{idx:06}.m4s"));
        let throttler = throttler.clone();
        let retry_policy = retry_policy.clone();
        let downloaded_counter = downloaded_counter.clone();
        let cancel = cancel.clone();

        handles.push(tokio::spawn(async move {
            let _permit = sem
                .acquire_owned()
                .await
                .map_err(|_| CoreError::Cancelled)?;

            let mut attempt = 0u32;
            loop {
                if cancel.is_cancelled() {
                    return Err(CoreError::Cancelled);
                }
                let mut req = client.get(&seg_url);
                if let Some(ref hdrs) = headers {
                    for (k, v) in hdrs {
                        req = req.header(k.as_str(), v.as_str());
                    }
                }
                let send_res = tokio::select! {
                    _ = cancel.cancelled() => return Err(CoreError::Cancelled),
                    r = req.send() => r,
                };
                match send_res {
                    Ok(resp) if resp.status().is_success() => {
                        let bytes = tokio::select! {
                            _ = cancel.cancelled() => return Err(CoreError::Cancelled),
                            b = resp.bytes() => b?,
                        };
                        throttler.acquire(bytes.len()).await;
                        tokio::fs::write(&seg_path, &bytes).await?;
                        downloaded_counter.fetch_add(bytes.len() as u64, Ordering::Relaxed);
                        return Ok::<PathBuf, CoreError>(seg_path);
                    }
                    Ok(resp) => {
                        let st = resp.status();
                        let err = CoreError::HttpStatus {
                            status: st.as_u16(),
                            message: format!("DASH segment HTTP {st}"),
                            retry_after: None,
                            classification: classify_http_status(st),
                        };
                        if !err.is_retryable() || attempt >= retry_policy.max_retries {
                            return Err(err);
                        }
                    }
                    Err(e) => {
                        let err = CoreError::Http(e);
                        if !err.is_retryable() || attempt >= retry_policy.max_retries {
                            return Err(err);
                        }
                    }
                }
                attempt += 1;
                let delay = retry_policy.next_delay(attempt, None);
                tokio::select! {
                    _ = cancel.cancelled() => return Err(CoreError::Cancelled),
                    _ = tokio::time::sleep(delay) => {}
                }
            }
        }));
    }

    let mut seg_paths = Vec::with_capacity(handles.len());
    for h in handles {
        let p = h
            .await
            .map_err(|e| CoreError::Internal(format!("DASH worker join error: {e}")))??;
        seg_paths.push(p);
    }

    let mut out = tokio::io::BufWriter::with_capacity(
        1024 * 1024,
        tokio::fs::File::create(output_file).await?,
    );
    let mut written: u64 = 0;
    for seg_path in &seg_paths {
        let data = tokio::fs::read(seg_path).await?;
        out.write_all(&data).await?;
        written += data.len() as u64;
    }
    out.flush().await?;
    Ok(written)
}

#[allow(clippy::too_many_arguments)]
pub async fn download_dash_stream(
    client: &Client,
    mpd_url: &str,
    headers: Option<&HashMap<String, String>>,
    temp_dir: &Path,
    task_id: &str,
    dest_path: &Path,
    max_connections: u32,
    throttler: HierarchicalThrottler,
    retry_policy: RetryPolicy,
    ffmpeg_path: &str,
    downloaded_counter: Arc<AtomicU64>,
    cancel: CancellationToken,
) -> Result<(PathBuf, u64, bool)> {
    let selected_rep_id = mpd_url
        .split_once("#idm_dash_rep=")
        .map(|(_, id)| id.to_string());
    let clean_url = mpd_url.split('#').next().unwrap_or(mpd_url);

    let mut req = client.get(clean_url);
    if let Some(hdrs) = headers {
        for (k, v) in hdrs {
            req = req.header(k.as_str(), v.as_str());
        }
    }
    let resp = tokio::select! {
        _ = cancel.cancelled() => return Err(CoreError::Cancelled),
        r = req.send() => r?,
    };
    if !resp.status().is_success() {
        let st = resp.status();
        return Err(CoreError::HttpStatus {
            status: st.as_u16(),
            message: format!("DASH manifest HTTP {st}"),
            retry_after: None,
            classification: classify_http_status(st),
        });
    }
    let xml = resp.text().await?;
    let manifest = parse_mpd_manifest(&xml, clean_url)?;

    let primary = if let Some(ref want_id) = selected_rep_id {
        manifest
            .representations
            .iter()
            .find(|r| &r.id == want_id)
            .cloned()
    } else {
        None
    }
    .or_else(|| {
        manifest
            .representations
            .iter()
            .filter(|r| !r.is_audio)
            .max_by_key(|r| (r.height.unwrap_or(0), r.bandwidth))
            .cloned()
    })
    .or_else(|| manifest.representations.first().cloned())
    .ok_or_else(|| CoreError::InvalidInput("No DASH representation found".into()))?;

    let companion_audio = if !primary.is_audio {
        manifest
            .representations
            .iter()
            .filter(|r| r.is_audio)
            .max_by_key(|r| r.bandwidth)
            .cloned()
    } else {
        None
    };

    let work_dir = temp_dir.join(format!("dash_{task_id}"));
    tokio::fs::create_dir_all(&work_dir).await?;

    let primary_file = work_dir.join(if primary.is_audio { "audio.m4a" } else { "video.m4v" });
    let primary_bytes = download_rep_track(
        client,
        &primary,
        headers,
        &work_dir.join("primary"),
        &primary_file,
        max_connections,
        throttler.clone(),
        retry_policy.clone(),
        downloaded_counter.clone(),
        cancel.clone(),
    )
    .await?;

    let audio_file = if let Some(ref audio_rep) = companion_audio {
        let af = work_dir.join("audio.m4a");
        download_rep_track(
            client,
            audio_rep,
            headers,
            &work_dir.join("audio"),
            &af,
            max_connections,
            throttler,
            retry_policy,
            downloaded_counter,
            cancel,
        )
        .await?;
        Some(af)
    } else {
        None
    };

    if let Some(parent) = dest_path.parent() {
        tokio::fs::create_dir_all(parent).await?;
    }

    let final_dest = if primary.is_audio {
        dest_path.with_extension("m4a")
    } else {
        dest_path.with_extension("mp4")
    };

    let ffmpeg_bin = if ffmpeg_path.trim().is_empty() {
        "ffmpeg"
    } else {
        ffmpeg_path.trim()
    };

    let mut mux_cmd = tokio::process::Command::new(ffmpeg_bin);
    mux_cmd.arg("-y").arg("-i").arg(&primary_file);
    if let Some(ref af) = audio_file {
        mux_cmd.arg("-i").arg(af);
    }
    mux_cmd
        .args(["-c", "copy", "-movflags", "+faststart"])
        .arg(&final_dest);
    #[cfg(target_os = "windows")]
    mux_cmd.creation_flags(0x0800_0000);

    let mux_ok = mux_cmd
        .output()
        .await
        .map(|o| o.status.success())
        .unwrap_or(false);

    let (saved_path, total_bytes) = if mux_ok && final_dest.exists() {
        let len = tokio::fs::metadata(&final_dest)
            .await
            .map(|m| m.len())
            .unwrap_or(primary_bytes);
        (final_dest, len)
    } else {
        tokio::fs::copy(&primary_file, &final_dest).await?;
        let len = tokio::fs::metadata(&final_dest)
            .await
            .map(|m| m.len())
            .unwrap_or(primary_bytes);
        (final_dest, len)
    };

    let _ = tokio::fs::remove_dir_all(&work_dir).await;
    Ok((saved_path, total_bytes, mux_ok))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_segment_template_timeline_and_builds_variants() {
        let mpd = r#"<?xml version="1.0" encoding="UTF-8"?>
<MPD mediaPresentationDuration="PT12S">
  <Period>
    <AdaptationSet mimeType="video/mp4" contentType="video">
      <SegmentTemplate initialization="init_$RepresentationID$.mp4" media="chunk_$RepresentationID$_$Number%03d$.m4s" startNumber="1">
        <SegmentTimeline>
          <S t="0" d="4000" r="2"/>
        </SegmentTimeline>
      </SegmentTemplate>
      <Representation id="v720" bandwidth="2500000" width="1280" height="720" codecs="avc1.64001f"/>
      <Representation id="v1080" bandwidth="5000000" width="1920" height="1080" codecs="avc1.640028"/>
    </AdaptationSet>
    <AdaptationSet mimeType="audio/mp4" contentType="audio">
      <Representation id="a128" bandwidth="128000" codecs="mp4a.40.2">
        <BaseURL>audio_128k.m4a</BaseURL>
      </Representation>
    </AdaptationSet>
  </Period>
</MPD>"#;

        let manifest = parse_mpd_manifest(mpd, "https://cdn.example.com/vod/stream.mpd").unwrap();
        assert_eq!(manifest.representations.len(), 3);

        let v1080 = manifest.representations.iter().find(|r| r.id == "v1080").unwrap();
        assert_eq!(
            v1080.init_url.as_deref(),
            Some("https://cdn.example.com/vod/init_v1080.mp4")
        );
        assert_eq!(
            v1080.segment_urls,
            vec![
                "https://cdn.example.com/vod/chunk_v1080_001.m4s",
                "https://cdn.example.com/vod/chunk_v1080_002.m4s",
                "https://cdn.example.com/vod/chunk_v1080_003.m4s",
            ]
        );

        let variants = build_dash_variants(&manifest, "https://cdn.example.com/vod/stream.mpd");
        assert_eq!(variants.len(), 3);
        assert_eq!(variants[0].resolution.as_deref(), Some("1080p"));
        assert_eq!(variants[1].resolution.as_deref(), Some("720p"));
        assert_eq!(variants[2].resolution.as_deref(), Some("Audio"));
        assert!(variants[0].url.ends_with("#idm_dash_rep=v1080"));
    }
}
