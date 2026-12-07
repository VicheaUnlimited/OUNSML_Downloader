use crate::error::{classify_http_status, parse_retry_after, CoreError, Result};
use reqwest::header::{
    HeaderMap, HeaderName, HeaderValue, ACCEPT_RANGES, CONTENT_DISPOSITION, CONTENT_LENGTH,
    CONTENT_RANGE, CONTENT_TYPE, ETAG, LAST_MODIFIED, RANGE, USER_AGENT,
};
use reqwest::{Client, Response};
use std::collections::HashMap;
use url::Url;

#[derive(Debug, Clone)]
pub struct ProbeResult {
    pub final_url: String,
    pub filename: String,
    pub mime_type: Option<String>,
    pub total_size: Option<u64>,
    pub supports_ranges: bool,
    pub etag: Option<String>,
    pub last_modified: Option<String>,
}

/// Converts a user/browser header map into a `reqwest::HeaderMap`, injecting a fallback User-Agent.
pub fn build_header_map(headers: Option<&HashMap<String, String>>) -> HeaderMap {
    let mut map = HeaderMap::new();
    if let Some(raw) = headers {
        for (k, v) in raw {
            if let (Ok(name), Ok(val)) = (
                HeaderName::from_bytes(k.as_bytes()),
                HeaderValue::from_str(v),
            ) {
                map.insert(name, val);
            }
        }
    }
    if !map.contains_key(USER_AGENT) {
        map.insert(
            USER_AGENT,
            HeaderValue::from_static("IDM-Clone/0.1 (+https://github.com/idm-clone)"),
        );
    }
    map
}

/// Probes target URL using `HEAD` and falling back to `GET Range: bytes=0-0`.
pub async fn probe_url(
    client: &Client,
    raw_url: &str,
    headers: Option<&HashMap<String, String>>,
    hint_filename: Option<&str>,
) -> Result<ProbeResult> {
    let base_headers = build_header_map(headers);

    let head_resp = client
        .head(raw_url)
        .headers(base_headers.clone())
        .send()
        .await;

    let mut head_meta: Option<ProbeResult> = None;
    if let Ok(resp) = head_resp {
        if resp.status().is_success() {
            let meta = extract_metadata(&resp, raw_url, hint_filename);
            if meta.total_size.is_some() && meta.supports_ranges {
                return Ok(meta);
            }
            head_meta = Some(meta);
        }
    }

    // Fallback or confirm range capability with GET Range: bytes=0-0.
    let mut range_headers = base_headers;
    range_headers.insert(RANGE, HeaderValue::from_static("bytes=0-0"));

    let resp = client.get(raw_url).headers(range_headers).send().await?;
    let status = resp.status();
    if !status.is_success() && status.as_u16() != 206 {
        // Handle servers rejecting Range on 0-byte resources (416) or falling back to plain GET.
        if status.as_u16() == 416 {
            if let Some(meta) = head_meta {
                return Ok(meta);
            }
        }
        let retry_after = resp
            .headers()
            .get(reqwest::header::RETRY_AFTER)
            .and_then(|v| v.to_str().ok())
            .and_then(parse_retry_after);
        return Err(CoreError::HttpStatus {
            status: status.as_u16(),
            message: status.canonical_reason().unwrap_or("HTTP Error").to_string(),
            retry_after,
            classification: classify_http_status(status),
        });
    }

    let mut result = extract_metadata(&resp, raw_url, hint_filename);
    if status.as_u16() == 206 {
        result.supports_ranges = true;
    }
    if result.total_size.is_none() {
        if let Some(hm) = head_meta {
            result.total_size = hm.total_size;
            if result.etag.is_none() {
                result.etag = hm.etag;
            }
            if result.last_modified.is_none() {
                result.last_modified = hm.last_modified;
            }
        }
    }

    // Drop body stream immediately without downloading entire payload.
    drop(resp);
    Ok(result)
}

fn extract_metadata(resp: &Response, original_url: &str, hint_filename: Option<&str>) -> ProbeResult {
    let headers = resp.headers();
    let final_url = resp.url().to_string();

    let mime_type = headers
        .get(CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.split(';').next().unwrap_or(s).trim().to_string());

    let total_size = headers
        .get(CONTENT_RANGE)
        .and_then(|v| v.to_str().ok())
        .and_then(parse_content_range_total)
        .or_else(|| {
            if resp.status().as_u16() != 206 {
                headers
                    .get(CONTENT_LENGTH)
                    .and_then(|v| v.to_str().ok())
                    .and_then(|s| s.trim().parse::<u64>().ok())
            } else {
                None
            }
        });

    let accept_ranges = headers
        .get(ACCEPT_RANGES)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim().to_ascii_lowercase());

    let supports_ranges = resp.status().as_u16() == 206
        || (accept_ranges.as_deref() == Some("bytes") && total_size.unwrap_or(0) > 0);

    let etag = headers
        .get(ETAG)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim().to_string());

    let last_modified = headers
        .get(LAST_MODIFIED)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim().to_string());

    let cd_filename = headers
        .get(CONTENT_DISPOSITION)
        .and_then(|v| v.to_str().ok())
        .and_then(parse_content_disposition_filename);

    let raw_name = hint_filename
        .filter(|s| !s.trim().is_empty())
        .map(str::to_string)
        .or(cd_filename)
        .or_else(|| filename_from_url(&final_url))
        .or_else(|| filename_from_url(original_url))
        .unwrap_or_else(|| format!("download_{}.bin", chrono::Utc::now().timestamp()));

    ProbeResult {
        final_url,
        filename: sanitize_filename(&raw_name),
        mime_type,
        total_size,
        supports_ranges,
        etag,
        last_modified,
    }
}

/// Parses `bytes 0-0/1048576` -> `Some(1048576)`. Returns `None` for `bytes 0-0/*`.
pub fn parse_content_range_total(header_val: &str) -> Option<u64> {
    let slash_part = header_val.rsplit('/').next()?.trim();
    if slash_part == "*" {
        return None;
    }
    slash_part.parse::<u64>().ok()
}

/// Parses RFC 6266 / RFC 5987 `Content-Disposition` filename parameters.
pub fn parse_content_disposition_filename(header_val: &str) -> Option<String> {
    let mut fallback_filename: Option<String> = None;

    for part in header_val.split(';').skip(1) {
        let trimmed = part.trim();
        let lower = trimmed.to_ascii_lowercase();
        if let Some(rest) = trimmed.strip_prefix("filename*=").or_else(|| {
            if lower.starts_with("filename*=") {
                Some(&trimmed[10..])
            } else {
                None
            }
        }) {
            let value = rest.trim().trim_matches('"');
            let encoded = value.split("''").nth(1).unwrap_or(value);
            if let Ok(decoded) = urlencoding_decode(encoded) {
                if !decoded.trim().is_empty() {
                    return Some(decoded);
                }
            }
        } else if lower.starts_with("filename=") {
            let raw = trimmed[9..].trim().trim_matches('"');
            if !raw.is_empty() {
                fallback_filename = Some(raw.to_string());
            }
        }
    }

    fallback_filename
}

fn urlencoding_decode(input: &str) -> std::result::Result<String, std::string::FromUtf8Error> {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(h), Some(l)) = (
                (bytes[i + 1] as char).to_digit(16),
                (bytes[i + 2] as char).to_digit(16),
            ) {
                out.push(((h << 4) | l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8(out)
}

fn filename_from_url(raw_url: &str) -> Option<String> {
    let parsed = Url::parse(raw_url).ok()?;
    let seg = parsed.path_segments()?.rfind(|s| !s.is_empty())?;
    let decoded = urlencoding_decode(seg).ok()?;
    let trimmed = decoded.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.to_string())
    }
}

/// Sanitizes remote filenames to block directory traversal and OS-forbidden characters.
pub fn sanitize_filename(raw: &str) -> String {
    let basename = raw
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(raw)
        .trim();

    let cleaned: String = basename
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
            c if c.is_control() => '_',
            c => c,
        })
        .collect();

    let trimmed = cleaned.trim_matches(|c| c == '.' || c == ' ');
    if trimmed.is_empty() || trimmed == "." || trimmed == ".." {
        return format!("download_{}.bin", chrono::Utc::now().timestamp());
    }

    let upper_stem = trimmed
        .split('.')
        .next()
        .unwrap_or(trimmed)
        .to_ascii_uppercase();
    let is_windows_reserved = matches!(
        upper_stem.as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    );

    let safe = if is_windows_reserved {
        format!("_{trimmed}")
    } else {
        trimmed.to_string()
    };

    if safe.len() > 200 {
        safe.chars().take(200).collect()
    } else {
        safe
    }
}
