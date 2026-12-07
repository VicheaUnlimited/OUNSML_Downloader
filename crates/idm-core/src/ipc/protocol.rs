use crate::error::{CoreError, Result};
use crate::models::{AddDownloadRequest, AppSettings, Category, ExtensionSyncConfig, HlsVariant};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use url::Url;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeCookie {
    pub name: String,
    pub value: String,
    pub domain: Option<String>,
    pub path: Option<String>,
    pub secure: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeDownloadRequest {
    pub version: u32,
    pub request_id: String,
    pub url: String,
    pub final_url: Option<String>,
    pub referrer: Option<String>,
    pub filename: Option<String>,
    pub mime: Option<String>,
    pub file_size: Option<u64>,
    #[serde(default)]
    pub cookies: Vec<NativeCookie>,
    #[serde(default)]
    pub headers: HashMap<String, String>,
    #[serde(default)]
    pub incognito: bool,
    #[serde(default = "default_true")]
    pub start_immediately: bool,
    #[serde(default)]
    pub action: Option<String>,
    #[serde(default)]
    pub batch_urls: Vec<String>,
    #[serde(default)]
    pub excluded_domain_add: Option<String>,
    #[serde(default)]
    pub video_format: Option<String>,
    #[serde(default)]
    pub category: Option<String>,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeDownloadResponse {
    pub version: u32,
    pub request_id: String,
    pub accepted: bool,
    pub download_id: Option<String>,
    pub status_message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sync_config: Option<ExtensionSyncConfig>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub probe_variants: Vec<HlsVariant>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub probe_title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub video_tools_ready: Option<bool>,
}

pub fn extension_sync_file_path() -> PathBuf {
    dirs::data_local_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("IDM_Clone")
        .join("extension_sync.json")
}

pub fn build_extension_sync_config(settings: &AppSettings) -> ExtensionSyncConfig {
    ExtensionSyncConfig {
        enabled: true,
        intercept_extensions: settings.extension_intercept_exts.clone(),
        excluded_domains: settings.excluded_domains.clone(),
        video_panel_mini: settings.video_panel_mini,
        prevent_download_key: settings.prevent_download_key.clone(),
        force_download_key: settings.force_download_key.clone(),
        updated_at: chrono::Utc::now().timestamp(),
    }
}

pub fn write_extension_sync_file(settings: &AppSettings) {
    let path = extension_sync_file_path();
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let cfg = build_extension_sync_config(settings);
    if let Ok(json) = serde_json::to_string_pretty(&cfg) {
        let _ = std::fs::write(path, json);
    }
}

pub fn read_extension_sync_file() -> Option<ExtensionSyncConfig> {
    let path = extension_sync_file_path();
    let raw = std::fs::read_to_string(path).ok()?;
    serde_json::from_str(&raw).ok()
}

fn parse_category(raw: &str) -> Option<Category> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "compressed" => Some(Category::Compressed),
        "documents" => Some(Category::Documents),
        "music" => Some(Category::Music),
        "programs" => Some(Category::Programs),
        "video" => Some(Category::Video),
        "general" => Some(Category::General),
        _ => None,
    }
}

impl NativeDownloadRequest {
    /// Validates scheme and resolves the effective URL alongside normalized request headers/cookies.
    pub fn resolve_url_and_headers(&self) -> Result<(String, Option<HashMap<String, String>>)> {
        let target = self
            .final_url
            .as_deref()
            .filter(|u| !u.is_empty())
            .unwrap_or(&self.url);

        let parsed = Url::parse(target)
            .map_err(|e| CoreError::InvalidInput(format!("Invalid download URL: {e}")))?;

        match parsed.scheme() {
            "http" | "https" | "ftp" | "magnet" => {}
            "file" if parsed.path().to_ascii_lowercase().ends_with(".torrent") => {}
            other => {
                return Err(CoreError::InvalidInput(format!(
                    "Unsupported URL scheme '{other}'; only http, https, ftp, magnet, and .torrent files are accepted"
                )));
            }
        }

        let mut merged_headers = HashMap::new();
        for (k, v) in &self.headers {
            // Strip pseudo-headers or hop-by-hop headers captured by browser webRequest.
            let lower = k.to_ascii_lowercase();
            if lower.starts_with(':') || lower == "host" || lower == "content-length" {
                continue;
            }
            merged_headers.insert(k.clone(), v.clone());
        }

        if let Some(ref_url) = self.referrer.as_deref().filter(|r| !r.is_empty()) {
            merged_headers
                .entry("Referer".to_string())
                .or_insert_with(|| ref_url.to_string());
        }

        if !self.cookies.is_empty()
            && !merged_headers
                .keys()
                .any(|k| k.eq_ignore_ascii_case("cookie"))
        {
            let cookie_header = self
                .cookies
                .iter()
                .map(|c| format!("{}={}", c.name, c.value))
                .collect::<Vec<_>>()
                .join("; ");
            if !cookie_header.is_empty() {
                merged_headers.insert("Cookie".to_string(), cookie_header);
            }
        }

        Ok((
            target.to_string(),
            if merged_headers.is_empty() {
                None
            } else {
                Some(merged_headers)
            },
        ))
    }

    /// Validates scheme and converts the browser payload into an `AddDownloadRequest`.
    pub fn into_add_request(self) -> Result<AddDownloadRequest> {
        let (target, headers) = self.resolve_url_and_headers()?;
        let parsed_category = self.category.as_deref().and_then(parse_category);

        Ok(AddDownloadRequest {
            url: target,
            filename: self.filename.filter(|f| !f.trim().is_empty()),
            dest_dir: None,
            category: parsed_category,
            headers,
            incognito: self.incognito,
            max_connections: None,
            speed_limit_bps: None,
            expected_checksum_algo: None,
            expected_checksum_hex: None,
            queue_id: Some("default".to_string()),
            start_immediately: self.start_immediately,
            mirrors: Vec::new(),
            description: None,
            on_complete_open_file: false,
            on_complete_open_folder: false,
            video_format: self.video_format.filter(|s| !s.trim().is_empty()),
            custom_category: None,
        })
    }
}

/// Returns a copy of headers with sensitive credentials masked for safe diagnostic logging.
pub fn redact_headers_for_log(headers: &HashMap<String, String>) -> HashMap<String, String> {
    headers
        .iter()
        .map(|(k, v)| {
            let lower = k.to_ascii_lowercase();
            if lower == "cookie" || lower == "authorization" || lower == "proxy-authorization" {
                (k.clone(), "<redacted>".to_string())
            } else {
                (k.clone(), v.clone())
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn into_add_request_forwards_video_format_and_category() {
        let json = r#"{
            "version": 1,
            "requestId": "req-1",
            "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            "filename": "Sample.mp3",
            "cookies": [],
            "headers": {},
            "incognito": false,
            "startImmediately": true,
            "videoFormat": "idm:audio:mp3",
            "category": "Music"
        }"#;
        let req: NativeDownloadRequest = serde_json::from_str(json).unwrap();
        let add = req.into_add_request().unwrap();
        assert_eq!(add.video_format.as_deref(), Some("idm:audio:mp3"));
        assert_eq!(add.category, Some(Category::Music));
        assert_eq!(add.filename.as_deref(), Some("Sample.mp3"));
    }

    #[test]
    fn native_response_serializes_probe_fields_camel_case() {
        let resp = NativeDownloadResponse {
            version: 1,
            request_id: "req-2".into(),
            accepted: true,
            status_message: "Video formats probed".into(),
            probe_variants: vec![HlsVariant {
                url: "idm:audio:mp3".into(),
                bandwidth: 4_194_304,
                resolution: Some("Audio".into()),
                codecs: Some("mp3".into()),
                name: "Audio Only (MP3)".into(),
                audio_url: None,
            }],
            probe_title: Some("Sample.mp4".into()),
            video_tools_ready: Some(true),
            ..Default::default()
        };
        let serialized = serde_json::to_string(&resp).unwrap();
        assert!(serialized.contains("\"probeVariants\""));
        assert!(serialized.contains("\"probeTitle\":\"Sample.mp4\""));
        assert!(serialized.contains("\"videoToolsReady\":true"));
    }
}
