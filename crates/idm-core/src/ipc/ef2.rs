use crate::models::{AddDownloadRequest, DownloadTask};
use base64::Engine as _;
use std::collections::HashMap;
use url::Url;

/// Parses either IDM `.ef2` structured `< ... >` blocks or plain `.txt` URL lists
/// into `AddDownloadRequest` entries.
pub fn parse_ef2_or_txt(content: &str) -> Vec<AddDownloadRequest> {
    let trimmed = content.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }

    if trimmed.contains('<') && trimmed.contains('>') {
        let mut parsed_blocks = Vec::new();
        let mut in_block = false;
        let mut block_lines: Vec<&str> = Vec::new();

        for raw_line in trimmed.lines() {
            let line = raw_line.trim();
            if line == "<" {
                in_block = true;
                block_lines.clear();
                continue;
            }
            if line == ">" {
                if in_block {
                    if let Some(req) = parse_ef2_block(&block_lines) {
                        parsed_blocks.push(req);
                    }
                    block_lines.clear();
                }
                in_block = false;
                continue;
            }
            if in_block {
                if let Some(inner) = line.strip_prefix('<').and_then(|s| s.strip_suffix('>')) {
                    block_lines.push(inner.trim());
                } else {
                    block_lines.push(line);
                }
            } else if line.starts_with('<') && line.ends_with('>') && line.len() > 2 {
                let inner = line[1..line.len() - 1].trim();
                if let Some(req) = build_plain_request(inner) {
                    parsed_blocks.push(req);
                }
            }
        }

        if !parsed_blocks.is_empty() {
            return parsed_blocks;
        }
    }

    // Fallback: plain newline-delimited `.txt` list of URLs.
    trimmed
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with('#'))
        .filter_map(build_plain_request)
        .collect()
}

fn parse_ef2_block(lines: &[&str]) -> Option<AddDownloadRequest> {
    let mut url: Option<String> = None;
    let mut headers: HashMap<String, String> = HashMap::new();
    let mut username: Option<String> = None;
    let mut password: Option<String> = None;
    let mut filename: Option<String> = None;
    let mut description: Option<String> = None;

    for raw in lines {
        let line = raw.trim();
        if line.is_empty() {
            continue;
        }
        if url.is_none() && is_supported_url(line) {
            url = Some(line.to_string());
            continue;
        }
        if let Some((key, val)) = line.split_once(':') {
            let k_lower = key.trim().to_ascii_lowercase();
            let v = val.trim().to_string();
            if v.is_empty() {
                continue;
            }
            match k_lower.as_str() {
                "url" => {
                    if is_supported_url(&v) {
                        url = Some(v);
                    }
                }
                "referer" => {
                    headers.insert("Referer".to_string(), v);
                }
                "user-agent" => {
                    headers.insert("User-Agent".to_string(), v);
                }
                "cookie" => {
                    headers.insert("Cookie".to_string(), v);
                }
                "username" => {
                    username = Some(v);
                }
                "password" => {
                    password = Some(v);
                }
                "filename" => {
                    filename = Some(v);
                }
                "description" => {
                    description = Some(v);
                }
                _ => {}
            }
        }
    }

    if let (Some(u), Some(p)) = (username, password) {
        if !headers
            .keys()
            .any(|k| k.eq_ignore_ascii_case("authorization"))
        {
            let token = base64::engine::general_purpose::STANDARD.encode(format!("{u}:{p}"));
            headers.insert("Authorization".to_string(), format!("Basic {token}"));
        }
    }

    url.map(|u| AddDownloadRequest {
        url: u,
        filename,
        dest_dir: None,
        category: None,
        headers: if headers.is_empty() { None } else { Some(headers) },
        incognito: false,
        max_connections: None,
        speed_limit_bps: None,
        expected_checksum_algo: None,
        expected_checksum_hex: None,
        queue_id: Some("default".to_string()),
        start_immediately: false,
        mirrors: Vec::new(),
        description,
        on_complete_open_file: false,
        on_complete_open_folder: false,
        video_format: None,
        custom_category: None,
    })
}

fn build_plain_request(line: &str) -> Option<AddDownloadRequest> {
    if !is_supported_url(line) {
        return None;
    }
    Some(AddDownloadRequest {
        url: line.to_string(),
        filename: None,
        dest_dir: None,
        category: None,
        headers: None,
        incognito: false,
        max_connections: None,
        speed_limit_bps: None,
        expected_checksum_algo: None,
        expected_checksum_hex: None,
        queue_id: Some("default".to_string()),
        start_immediately: false,
        mirrors: Vec::new(),
        description: None,
        on_complete_open_file: false,
        on_complete_open_folder: false,
        video_format: None,
        custom_category: None,
    })
}

fn is_supported_url(raw: &str) -> bool {
    Url::parse(raw)
        .map(|u| matches!(u.scheme(), "http" | "https" | "ftp"))
        .unwrap_or(false)
}

/// Serializes tasks into IDM `.ef2` text format (`< url + metadata >`).
pub fn export_ef2(tasks: &[DownloadTask]) -> String {
    let mut out = String::new();
    for task in tasks {
        out.push_str("<\r\n");
        out.push_str(&task.url);
        out.push_str("\r\n");
        if let Some(headers) = &task.headers {
            for (k, v) in headers {
                let lower = k.to_ascii_lowercase();
                if lower == "referer" {
                    out.push_str(&format!("referer: {v}\r\n"));
                } else if lower == "user-agent" {
                    out.push_str(&format!("User-Agent: {v}\r\n"));
                }
            }
        }
        if !task.filename.is_empty() {
            out.push_str(&format!("filename: {}\r\n", task.filename));
        }
        if let Some(desc) = task.description.as_deref().filter(|s| !s.trim().is_empty()) {
            out.push_str(&format!("description: {desc}\r\n"));
        }
        out.push_str(">\r\n");
    }
    out
}
