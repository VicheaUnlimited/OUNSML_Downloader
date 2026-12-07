use crate::engine::probe::build_header_map;
use crate::engine::retry::RetryPolicy;
use crate::engine::throttle::HierarchicalThrottler;
use crate::error::{CoreError, Result};
use crate::models::HlsVariant;
use aes::cipher::{block_padding::Pkcs7, BlockDecryptMut, KeyIvInit};
use reqwest::Client;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use tokio::io::{AsyncWriteExt, BufWriter};
use tokio::sync::Semaphore;
use tokio_util::sync::CancellationToken;
use url::Url;

type Aes128CbcDec = cbc::Decryptor<aes::Aes128>;

#[derive(Debug, Clone)]
pub struct HlsSegmentItem {
    pub index: usize,
    pub sequence_num: u64,
    pub url: String,
    pub key_uri: Option<String>,
    pub iv: Option<[u8; 16]>,
}

#[derive(Debug, Clone)]
pub struct HlsMediaPlaylist {
    pub init_segment_url: Option<String>,
    pub segments: Vec<HlsSegmentItem>,
}

pub fn is_hls_url_or_mime(url: &str, mime: Option<&str>) -> bool {
    let lower_url = url.split('?').next().unwrap_or(url).to_ascii_lowercase();
    if lower_url.ends_with(".m3u8") {
        return true;
    }
    if let Some(m) = mime.map(str::to_ascii_lowercase) {
        if m.contains("mpegurl") || m.contains("vnd.apple.mpegurl") {
            return true;
        }
    }
    false
}

/// Parses an HLS master playlist (`#EXT-X-STREAM-INF`) into selectable quality variants.
pub fn parse_master_playlist(base_url: &str, body: &str) -> Vec<HlsVariant> {
    let Ok(base) = Url::parse(base_url) else {
        return Vec::new();
    };
    let mut audio_groups: HashMap<String, String> = HashMap::new();
    let mut variants = Vec::new();

    let lines: Vec<&str> = body.lines().map(str::trim).collect();
    for line in &lines {
        if let Some(rest) = line.strip_prefix("#EXT-X-MEDIA:") {
            let attrs = parse_attr_list(rest);
            if attrs.get("TYPE").map(String::as_str) == Some("AUDIO") {
                if let (Some(group), Some(uri)) = (attrs.get("GROUP-ID"), attrs.get("URI")) {
                    if let Ok(resolved) = base.join(uri) {
                        audio_groups.insert(group.clone(), resolved.to_string());
                    }
                }
            }
        }
    }

    let mut i = 0usize;
    while i < lines.len() {
        let line = lines[i];
        if let Some(rest) = line.strip_prefix("#EXT-X-STREAM-INF:") {
            let attrs = parse_attr_list(rest);
            let mut next_idx = i + 1;
            while next_idx < lines.len()
                && (lines[next_idx].is_empty() || lines[next_idx].starts_with('#'))
            {
                next_idx += 1;
            }
            if next_idx < lines.len() {
                if let Ok(resolved) = base.join(lines[next_idx]) {
                    let bandwidth = attrs
                        .get("BANDWIDTH")
                        .and_then(|s| s.parse::<u64>().ok())
                        .unwrap_or(0);
                    let resolution = attrs.get("RESOLUTION").cloned();
                    let codecs = attrs.get("CODECS").cloned();
                    let audio_url = attrs
                        .get("AUDIO")
                        .and_then(|g| audio_groups.get(g))
                        .cloned();

                    let height_label = resolution
                        .as_deref()
                        .and_then(|r| r.split('x').nth(1))
                        .map(|h| format!("{h}p"));
                    let mbps = if bandwidth > 0 {
                        format!("{:.1} Mbps", bandwidth as f64 / 1_000_000.0)
                    } else {
                        "Auto".to_string()
                    };
                    let name = match height_label {
                        Some(h) => format!("{h} ({mbps})"),
                        None => attrs
                            .get("NAME")
                            .cloned()
                            .unwrap_or_else(|| format!("Stream ({mbps})")),
                    };

                    variants.push(HlsVariant {
                        url: resolved.to_string(),
                        bandwidth,
                        resolution,
                        codecs,
                        name,
                        audio_url,
                    });
                }
                i = next_idx;
            }
        }
        i += 1;
    }

    variants.sort_by(|a, b| b.bandwidth.cmp(&a.bandwidth));
    variants
}

pub fn parse_media_playlist(base_url: &str, body: &str) -> Result<HlsMediaPlaylist> {
    let base = Url::parse(base_url)
        .map_err(|e| CoreError::InvalidInput(format!("Invalid HLS URL: {e}")))?;

    let mut media_sequence: u64 = 0;
    let mut current_key_uri: Option<String> = None;
    let mut current_iv: Option<[u8; 16]> = None;
    let mut init_segment_url: Option<String> = None;
    let mut segments = Vec::new();
    let mut expect_segment = false;

    for raw in body.lines() {
        let line = raw.trim();
        if line.is_empty() {
            continue;
        }
        if let Some(seq_str) = line.strip_prefix("#EXT-X-MEDIA-SEQUENCE:") {
            media_sequence = seq_str.trim().parse::<u64>().unwrap_or(0);
        } else if let Some(rest) = line.strip_prefix("#EXT-X-KEY:") {
            let attrs = parse_attr_list(rest);
            let method = attrs.get("METHOD").map(String::as_str).unwrap_or("NONE");
            if method == "NONE" {
                current_key_uri = None;
                current_iv = None;
            } else if method == "AES-128" {
                current_key_uri = attrs
                    .get("URI")
                    .and_then(|u| base.join(u).ok())
                    .map(|u| u.to_string());
                current_iv = attrs.get("IV").and_then(|iv| parse_hex_iv(iv));
            } else {
                return Err(CoreError::InvalidInput(format!(
                    "Unsupported HLS encryption method: {method}"
                )));
            }
        } else if let Some(rest) = line.strip_prefix("#EXT-X-MAP:") {
            let attrs = parse_attr_list(rest);
            if let Some(uri) = attrs.get("URI") {
                if let Ok(resolved) = base.join(uri) {
                    init_segment_url = Some(resolved.to_string());
                }
            }
        } else if line.starts_with("#EXTINF:") {
            expect_segment = true;
        } else if !line.starts_with('#') && expect_segment {
            expect_segment = false;
            if let Ok(resolved) = base.join(line) {
                let idx = segments.len();
                let seq = media_sequence + idx as u64;
                segments.push(HlsSegmentItem {
                    index: idx,
                    sequence_num: seq,
                    url: resolved.to_string(),
                    key_uri: current_key_uri.clone(),
                    iv: current_iv,
                });
            }
        }
    }

    if segments.is_empty() {
        return Err(CoreError::InvalidInput(
            "HLS playlist contained zero media segments".into(),
        ));
    }

    Ok(HlsMediaPlaylist {
        init_segment_url,
        segments,
    })
}

pub fn decrypt_aes128_cbc(key: &[u8; 16], iv: &[u8; 16], ciphertext: &[u8]) -> Result<Vec<u8>> {
    if ciphertext.is_empty() {
        return Ok(Vec::new());
    }
    let mut buf = ciphertext.to_vec();
    let decrypted = Aes128CbcDec::new(key.into(), iv.into())
        .decrypt_padded_mut::<Pkcs7>(&mut buf)
        .map_err(|e| CoreError::Internal(format!("HLS AES-128 decryption failed: {e}")))?;
    Ok(decrypted.to_vec())
}

pub fn sequence_iv(seq: u64) -> [u8; 16] {
    let mut iv = [0u8; 16];
    iv[8..16].copy_from_slice(&seq.to_be_bytes());
    iv
}

fn parse_hex_iv(raw: &str) -> Option<[u8; 16]> {
    let stripped = raw.trim().trim_start_matches("0x").trim_start_matches("0X");
    let padded = format!("{stripped:0>32}");
    let bytes = hex::decode(padded).ok()?;
    if bytes.len() != 16 {
        return None;
    }
    let mut out = [0u8; 16];
    out.copy_from_slice(&bytes);
    Some(out)
}

fn parse_attr_list(raw: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let mut cur_key = String::new();
    let mut cur_val = String::new();
    let mut in_quotes = false;
    let mut reading_val = false;

    for ch in raw.chars() {
        if ch == '"' {
            in_quotes = !in_quotes;
        } else if ch == '=' && !in_quotes && !reading_val {
            reading_val = true;
        } else if ch == ',' && !in_quotes {
            if !cur_key.is_empty() {
                map.insert(cur_key.trim().to_string(), cur_val.trim().to_string());
            }
            cur_key.clear();
            cur_val.clear();
            reading_val = false;
        } else if reading_val {
            cur_val.push(ch);
        } else {
            cur_key.push(ch);
        }
    }
    if !cur_key.is_empty() {
        map.insert(cur_key.trim().to_string(), cur_val.trim().to_string());
    }
    map
}

pub async fn probe_hls_variants_from_url(
    client: &Client,
    url: &str,
    headers: Option<&HashMap<String, String>>,
) -> Result<Vec<HlsVariant>> {
    let hmap = build_header_map(headers);
    let resp = client.get(url).headers(hmap).send().await?;
    if !resp.status().is_success() {
        return Ok(Vec::new());
    }
    let final_url = resp.url().to_string();
    let text = resp.text().await?;
    Ok(parse_master_playlist(&final_url, &text))
}

/// Downloads an HLS playlist (resolving master playlist automatically if needed),
/// decrypts AES-128 segments if encrypted, writes concatenated stream, and optionally
/// remuxes to MP4 via `ffmpeg` if available on the host.
pub async fn download_hls_stream(
    client: &Client,
    url: &str,
    headers: Option<&HashMap<String, String>>,
    temp_dir: &Path,
    download_id: &str,
    dest_path_mp4: &Path,
    max_connections: u32,
    throttler: HierarchicalThrottler,
    retry_policy: RetryPolicy,
    ffmpeg_path: &str,
    downloaded_counter: Arc<AtomicU64>,
    cancel: CancellationToken,
) -> Result<(PathBuf, u64, bool)> {
    let hmap = build_header_map(headers);
    let resp = client.get(url).headers(hmap.clone()).send().await?;
    let resolved_url = resp.url().to_string();
    let body = resp.text().await?;

    let (media_url, media_body, audio_url) = {
        let variants = parse_master_playlist(&resolved_url, &body);
        if let Some(best) = variants.first() {
            let v_resp = client.get(&best.url).headers(hmap.clone()).send().await?;
            let v_final = v_resp.url().to_string();
            let v_body = v_resp.text().await?;
            (v_final, v_body, best.audio_url.clone())
        } else {
            (resolved_url, body, None)
        }
    };

    let playlist = parse_media_playlist(&media_url, &media_body)?;
    let task_temp = temp_dir.join(download_id);
    tokio::fs::create_dir_all(&task_temp).await?;

    let video_ts_path = task_temp.join("hls_video.ts");
    download_hls_playlist_to_file(
        client,
        &playlist,
        headers,
        &task_temp,
        "v",
        &video_ts_path,
        max_connections,
        throttler.clone(),
        retry_policy.clone(),
        downloaded_counter.clone(),
        cancel.clone(),
    )
    .await?;

    let maybe_audio_path = if let Some(a_url) = audio_url {
        let a_resp = client.get(&a_url).headers(hmap).send().await?;
        let a_final = a_resp.url().to_string();
        let a_body = a_resp.text().await?;
        if let Ok(a_pl) = parse_media_playlist(&a_final, &a_body) {
            let audio_ts_path = task_temp.join("hls_audio.ts");
            download_hls_playlist_to_file(
                client,
                &a_pl,
                headers,
                &task_temp,
                "a",
                &audio_ts_path,
                max_connections,
                throttler,
                retry_policy,
                downloaded_counter,
                cancel,
            )
            .await?;
            Some(audio_ts_path)
        } else {
            None
        }
    } else {
        None
    };

    if let Some(parent) = dest_path_mp4.parent() {
        tokio::fs::create_dir_all(parent).await?;
    }

    let mp4_dest = dest_path_mp4.with_extension("mp4");
    let ffmpeg_ok = try_ffmpeg_remux(
        ffmpeg_path,
        &video_ts_path,
        maybe_audio_path.as_deref(),
        &mp4_dest,
    )
    .await;

    let (final_path, remuxed) = if ffmpeg_ok {
        (mp4_dest, true)
    } else {
        let ts_dest = dest_path_mp4.with_extension("ts");
        tokio::fs::rename(&video_ts_path, &ts_dest).await.or_else(|_| {
            std::fs::copy(&video_ts_path, &ts_dest)?;
            Ok::<_, std::io::Error>(())
        })?;
        (ts_dest, false)
    };

    let final_size = tokio::fs::metadata(&final_path).await?.len();
    let _ = tokio::fs::remove_dir_all(&task_temp).await;

    Ok((final_path, final_size, remuxed))
}

#[allow(clippy::too_many_arguments)]
async fn download_hls_playlist_to_file(
    client: &Client,
    playlist: &HlsMediaPlaylist,
    headers: Option<&HashMap<String, String>>,
    task_temp: &Path,
    prefix: &str,
    out_file_path: &Path,
    max_connections: u32,
    throttler: HierarchicalThrottler,
    retry_policy: RetryPolicy,
    downloaded_counter: Arc<AtomicU64>,
    cancel: CancellationToken,
) -> Result<()> {
    let mut keys_cache: HashMap<String, [u8; 16]> = HashMap::new();
    let hmap = build_header_map(headers);

    for seg in &playlist.segments {
        if let Some(k_uri) = &seg.key_uri {
            if !keys_cache.contains_key(k_uri) {
                let k_bytes = client.get(k_uri).headers(hmap.clone()).send().await?.bytes().await?;
                if k_bytes.len() != 16 {
                    return Err(CoreError::Internal(format!(
                        "Invalid AES-128 key length {} from {k_uri}",
                        k_bytes.len()
                    )));
                }
                let mut arr = [0u8; 16];
                arr.copy_from_slice(&k_bytes);
                keys_cache.insert(k_uri.clone(), arr);
            }
        }
    }

    let keys_arc = Arc::new(keys_cache);
    let sem = Arc::new(Semaphore::new(max_connections.clamp(1, 32) as usize));
    let mut handles = Vec::with_capacity(playlist.segments.len());

    let init_bytes = if let Some(init_url) = &playlist.init_segment_url {
        Some(client.get(init_url).headers(hmap.clone()).send().await?.bytes().await?.to_vec())
    } else {
        None
    };

    for seg in playlist.segments.clone() {
        let permit = sem
            .clone()
            .acquire_owned()
            .await
            .map_err(|_| CoreError::Cancelled)?;
        let client_c = client.clone();
        let hmap_c = hmap.clone();
        let throttler_c = throttler.clone();
        let retry_c = retry_policy.clone();
        let keys_c = keys_arc.clone();
        let counter_c = downloaded_counter.clone();
        let cancel_c = cancel.clone();
        let seg_path = task_temp.join(format!("{prefix}_{:06}.seg", seg.index));

        handles.push(tokio::spawn(async move {
            let _permit = permit;
            if cancel_c.is_cancelled() {
                return Err(CoreError::Cancelled);
            }
            if seg_path.exists() {
                return Ok(seg_path);
            }
            let mut attempt = 0u32;
            loop {
                let res = async {
                    let resp = client_c.get(&seg.url).headers(hmap_c.clone()).send().await?;
                    if !resp.status().is_success() {
                        let status = resp.status();
                        return Err(CoreError::HttpStatus {
                            status: status.as_u16(),
                            message: status.canonical_reason().unwrap_or("HLS HTTP error").to_string(),
                            retry_after: None,
                            classification: crate::error::classify_http_status(status),
                        });
                    }
                    let data = resp.bytes().await?;
                    throttler_c.acquire(data.len()).await;
                    let plain = if let Some(k_uri) = &seg.key_uri {
                        let key = keys_c.get(k_uri).ok_or_else(|| {
                            CoreError::Internal("Missing cached AES-128 key".into())
                        })?;
                        let iv = seg.iv.unwrap_or_else(|| sequence_iv(seg.sequence_num));
                        decrypt_aes128_cbc(key, &iv, &data)?
                    } else {
                        data.to_vec()
                    };
                    tokio::fs::write(&seg_path, &plain).await?;
                    counter_c.fetch_add(plain.len() as u64, Ordering::Relaxed);
                    Ok::<_, CoreError>(seg_path.clone())
                }
                .await;

                match res {
                    Ok(p) => return Ok(p),
                    Err(err) if err.is_retryable() && attempt < retry_c.max_retries => {
                        let d = retry_c.next_delay(attempt, err.retry_after());
                        attempt += 1;
                        tokio::select! {
                            _ = cancel_c.cancelled() => return Err(CoreError::Cancelled),
                            _ = tokio::time::sleep(d) => {}
                        }
                    }
                    Err(e) => return Err(e),
                }
            }
        }));
    }

    let mut ordered_paths = Vec::with_capacity(handles.len());
    for h in handles {
        let p = h.await.map_err(|e| CoreError::Internal(e.to_string()))??;
        ordered_paths.push(p);
    }

    let out_file = tokio::fs::File::create(out_file_path).await?;
    let mut out = BufWriter::with_capacity(1024 * 1024, out_file);
    if let Some(init) = init_bytes {
        out.write_all(&init).await?;
    }
    for seg_path in ordered_paths {
        let bytes = tokio::fs::read(&seg_path).await?;
        out.write_all(&bytes).await?;
        let _ = tokio::fs::remove_file(&seg_path).await;
    }
    out.flush().await?;
    Ok(())
}

async fn try_ffmpeg_remux(
    ffmpeg_path: &str,
    video_path: &Path,
    audio_path: Option<&Path>,
    output_mp4: &Path,
) -> bool {
    let ff = ffmpeg_path.to_string();
    let v = video_path.to_path_buf();
    let a = audio_path.map(Path::to_path_buf);
    let out = output_mp4.to_path_buf();

    tokio::task::spawn_blocking(move || {
        let mut cmd = Command::new(&ff);
        cmd.arg("-y").arg("-i").arg(&v);
        if let Some(audio) = &a {
            cmd.arg("-i").arg(audio);
        }
        cmd.arg("-c").arg("copy").arg("-movflags").arg("+faststart").arg(&out);

        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000);
        }

        cmd.output().is_ok_and(|o| o.status.success() && out.exists())
    })
    .await
    .unwrap_or(false)
}
