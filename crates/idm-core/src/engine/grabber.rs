use crate::engine::probe::{build_header_map, sanitize_filename};
use crate::error::{CoreError, Result};
use crate::models::{infer_category, AppSettings, GrabbedLink};
use reqwest::Client;
use std::collections::{HashSet, VecDeque};
use url::Url;

/// Crawls up to `max_depth` (1..=2) HTML pages starting at `root_url` and returns
/// unique downloadable HTTP(S) links filtered by optional extensions.
pub async fn scan_page_links(
    client: &Client,
    root_url: &str,
    max_depth: u8,
    same_domain_only: bool,
    extensions_filter: &[String],
    settings: &AppSettings,
) -> Result<Vec<GrabbedLink>> {
    let parsed_root = Url::parse(root_url)
        .map_err(|e| CoreError::InvalidInput(format!("Invalid Site Grabber URL: {e}")))?;
    if parsed_root.scheme() != "http" && parsed_root.scheme() != "https" {
        return Err(CoreError::InvalidInput(
            "Site Grabber supports http:// and https:// URLs only".into(),
        ));
    }

    let root_host = parsed_root.host_str().map(str::to_ascii_lowercase);
    let depth_limit = max_depth.clamp(1, 2);
    let norm_exts: Vec<String> = extensions_filter
        .iter()
        .map(|s| s.trim().trim_start_matches('.').to_ascii_lowercase())
        .filter(|s| !s.is_empty())
        .collect();

    let mut visited_pages = HashSet::new();
    let mut seen_urls = HashSet::new();
    let mut queue: VecDeque<(String, u8)> = VecDeque::new();
    let mut results = Vec::new();

    queue.push_back((parsed_root.to_string(), 1));

    while let Some((page_url, depth)) = queue.pop_front() {
        if !visited_pages.insert(page_url.clone()) || visited_pages.len() > 25 {
            continue;
        }

        let headers = build_header_map(None);
        let resp = match client.get(&page_url).headers(headers).send().await {
            Ok(r) if r.status().is_success() => r,
            _ => continue,
        };

        let content_type = resp
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_ascii_lowercase();
        if !content_type.contains("text/html") && !content_type.contains("application/xhtml") {
            continue;
        }

        let base_url = resp.url().clone();
        let html = match resp.text().await {
            Ok(t) => t,
            Err(_) => continue,
        };

        for (raw_ref, tag) in extract_html_urls(&html) {
            let Ok(resolved) = base_url.join(&raw_ref) else {
                continue;
            };
            if resolved.scheme() != "http" && resolved.scheme() != "https" {
                continue;
            }
            if same_domain_only {
                let candidate_host = resolved.host_str().map(str::to_ascii_lowercase);
                if candidate_host != root_host {
                    continue;
                }
            }

            let mut clean_url = resolved.clone();
            clean_url.set_fragment(None);
            let url_str = clean_url.to_string();

            if depth < depth_limit
                && tag == "a"
                && is_likely_html_page(&clean_url)
                && !visited_pages.contains(&url_str)
            {
                queue.push_back((url_str.clone(), depth + 1));
            }

            let filename = filename_hint_from_url(&clean_url);
            if !norm_exts.is_empty() {
                let ext = std::path::Path::new(&filename)
                    .extension()
                    .and_then(|e| e.to_str())
                    .map(str::to_ascii_lowercase);
                let matches = ext.as_deref().is_some_and(|e| norm_exts.iter().any(|f| f == e));
                if !matches {
                    continue;
                }
            }

            if seen_urls.insert(url_str.clone()) {
                let category = infer_category(&filename, None, &settings.category_extensions);
                results.push(GrabbedLink {
                    url: url_str,
                    filename,
                    category,
                    source_tag: tag,
                    size_bytes: None,
                });
                if results.len() >= 500 {
                    break;
                }
            }
        }
    }

    probe_grabbed_link_sizes(client, &mut results, 40).await;
    Ok(results)
}

/// Best-effort concurrent `HEAD` probe to populate `size_bytes` for discovered Site Grabber assets.
pub async fn probe_grabbed_link_sizes(
    client: &Client,
    links: &mut [GrabbedLink],
    max_probe: usize,
) {
    let limit = links.len().min(max_probe);
    let mut join_set = tokio::task::JoinSet::new();
    let sem = std::sync::Arc::new(tokio::sync::Semaphore::new(8));

    for (idx, link) in links.iter().take(limit).enumerate() {
        let url = link.url.clone();
        let client_cloned = client.clone();
        let sem_cloned = sem.clone();
        join_set.spawn(async move {
            let Ok(_permit) = sem_cloned.acquire_owned().await else {
                return (idx, None);
            };
            let req = client_cloned
                .head(&url)
                .headers(build_header_map(None))
                .timeout(std::time::Duration::from_secs(3))
                .send()
                .await;
            let size = req.ok().and_then(|resp| {
                if !resp.status().is_success() {
                    return None;
                }
                resp.headers()
                    .get(reqwest::header::CONTENT_LENGTH)
                    .and_then(|v| v.to_str().ok())
                    .and_then(|s| s.trim().parse::<u64>().ok())
            });
            (idx, size)
        });
    }

    while let Some(res) = join_set.join_next().await {
        if let Ok((idx, size)) = res {
            if let Some(link) = links.get_mut(idx) {
                link.size_bytes = size;
            }
        }
    }
}

fn is_likely_html_page(url: &Url) -> bool {
    let path = url.path().to_ascii_lowercase();
    if path.ends_with('/') || path.ends_with(".html") || path.ends_with(".htm") || path.ends_with(".php") {
        return true;
    }
    !path.rsplit('/').next().unwrap_or("").contains('.')
}

fn filename_hint_from_url(url: &Url) -> String {
    let seg = url
        .path_segments()
        .and_then(|mut s| s.rfind(|p| !p.is_empty()))
        .unwrap_or("file.bin");
    sanitize_filename(seg)
}

/// Lightweight attribute extractor scanning `<a href>`, `<video src>`, `<audio src>`,
/// `<source src>`, and `<img src>` values without external HTML parser overhead.
pub fn extract_html_urls(html: &str) -> Vec<(String, String)> {
    let lower = html.to_ascii_lowercase();
    let bytes = html.as_bytes();
    let lower_bytes = lower.as_bytes();
    let mut found = Vec::new();
    let mut i = 0usize;

    while i < bytes.len() {
        if bytes[i] == b'<' {
            let tag_start = i + 1;
            let mut tag_end = tag_start;
            while tag_end < bytes.len() && bytes[tag_end] != b'>' {
                tag_end += 1;
            }
            if tag_end >= bytes.len() {
                break;
            }
            let tag_raw = &html[tag_start..tag_end];
            let tag_low = &lower[tag_start..tag_end];
            let tag_name = tag_low
                .split_whitespace()
                .next()
                .unwrap_or("")
                .trim_start_matches('/');

            let attr_name = match tag_name {
                "a" => Some("href"),
                "video" | "audio" | "source" | "img" => Some("src"),
                _ => None,
            };

            if let Some(attr) = attr_name {
                if let Some(val) = extract_attr_value(tag_raw, tag_low, attr) {
                    if !val.is_empty()
                        && !val.starts_with('#')
                        && !val.to_ascii_lowercase().starts_with("javascript:")
                    {
                        found.push((val, tag_name.to_string()));
                    }
                }
            }
            i = tag_end + 1;
        } else {
            let _ = lower_bytes;
            i += 1;
        }
    }

    found
}

fn extract_attr_value(tag_raw: &str, tag_low: &str, attr: &str) -> Option<String> {
    let mut search_from = 0usize;
    while let Some(pos) = tag_low[search_from..].find(attr) {
        let abs = search_from + pos;
        let before_ok = abs == 0
            || tag_low.as_bytes()[abs - 1].is_ascii_whitespace();
        let after_idx = abs + attr.len();
        if !before_ok {
            search_from = after_idx;
            continue;
        }
        let rest_raw = tag_raw[after_idx..].trim_start();
        if !rest_raw.starts_with('=') {
            search_from = after_idx;
            continue;
        }
        let val_part = rest_raw[1..].trim_start();
        if let Some(q) = val_part.chars().next().filter(|&c| c == '"' || c == '\'') {
            let inner = &val_part[1..];
            if let Some(end_q) = inner.find(q) {
                return Some(inner[..end_q].trim().to_string());
            }
        } else {
            let token = val_part.split_whitespace().next().unwrap_or("").trim();
            if !token.is_empty() {
                return Some(token.to_string());
            }
        }
        return None;
    }
    None
}
