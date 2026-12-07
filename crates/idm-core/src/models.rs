use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DownloadStatus {
    Queued,
    Probing,
    Downloading,
    Paused,
    Merging,
    Verifying,
    Completed,
    Error,
    Cancelled,
}

impl DownloadStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Queued => "queued",
            Self::Probing => "probing",
            Self::Downloading => "downloading",
            Self::Paused => "paused",
            Self::Merging => "merging",
            Self::Verifying => "verifying",
            Self::Completed => "completed",
            Self::Error => "error",
            Self::Cancelled => "cancelled",
        }
    }

    pub fn from_db(s: &str) -> Self {
        match s {
            "queued" => Self::Queued,
            "probing" => Self::Probing,
            "downloading" => Self::Downloading,
            "paused" => Self::Paused,
            "merging" => Self::Merging,
            "verifying" => Self::Verifying,
            "completed" => Self::Completed,
            "error" => Self::Error,
            "cancelled" => Self::Cancelled,
            _ => Self::Paused,
        }
    }

    pub fn is_active(&self) -> bool {
        matches!(
            self,
            Self::Probing | Self::Downloading | Self::Merging | Self::Verifying
        )
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SegmentStatus {
    Pending,
    Active,
    Paused,
    Completed,
    Failed,
}

impl SegmentStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Pending => "pending",
            Self::Active => "active",
            Self::Paused => "paused",
            Self::Completed => "completed",
            Self::Failed => "failed",
        }
    }

    pub fn from_db(s: &str) -> Self {
        match s {
            "pending" => Self::Pending,
            "active" => Self::Active,
            "paused" => Self::Paused,
            "completed" => Self::Completed,
            "failed" => Self::Failed,
            _ => Self::Paused,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Category {
    Compressed,
    Documents,
    Music,
    Programs,
    Video,
    General,
}

impl Category {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Compressed => "Compressed",
            Self::Documents => "Documents",
            Self::Music => "Music",
            Self::Programs => "Programs",
            Self::Video => "Video",
            Self::General => "General",
        }
    }

    pub fn from_db(s: &str) -> Self {
        match s {
            "Compressed" => Self::Compressed,
            "Documents" => Self::Documents,
            "Music" => Self::Music,
            "Programs" => Self::Programs,
            "Video" => Self::Video,
            _ => Self::General,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ChecksumAlgo {
    Md5,
    Sha256,
}

impl ChecksumAlgo {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Md5 => "md5",
            Self::Sha256 => "sha256",
        }
    }

    pub fn from_db(s: &str) -> Option<Self> {
        match s.to_ascii_lowercase().as_str() {
            "md5" => Some(Self::Md5),
            "sha256" => Some(Self::Sha256),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PostAction {
    None,
    Notify,
    Exit,
    Command,
    Sleep,
    Hibernate,
    Shutdown,
}

impl PostAction {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::None => "none",
            Self::Notify => "notify",
            Self::Exit => "exit",
            Self::Command => "command",
            Self::Sleep => "sleep",
            Self::Hibernate => "hibernate",
            Self::Shutdown => "shutdown",
        }
    }

    pub fn from_db(s: &str) -> Self {
        match s {
            "notify" => Self::Notify,
            "exit" => Self::Exit,
            "command" => Self::Command,
            "sleep" => Self::Sleep,
            "hibernate" => Self::Hibernate,
            "shutdown" => Self::Shutdown,
            _ => Self::None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum ProxyMode {
    #[default]
    System,
    None,
    Manual,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum ProxyProtocol {
    #[default]
    Http,
    Https,
    Socks5,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ProxyConfig {
    #[serde(default)]
    pub mode: ProxyMode,
    #[serde(default)]
    pub protocol: ProxyProtocol,
    #[serde(default)]
    pub host: String,
    #[serde(default)]
    pub port: u16,
    #[serde(default)]
    pub username: Option<String>,
    #[serde(default)]
    pub password: Option<String>,
    #[serde(default)]
    pub bypass_list: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SiteLogin {
    pub id: String,
    pub host: String,
    pub username: String,
    pub password: String,
    pub path_prefix: Option<String>,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HlsVariant {
    pub url: String,
    pub bandwidth: u64,
    pub resolution: Option<String>,
    pub codecs: Option<String>,
    pub name: String,
    pub audio_url: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FileCollisionPolicy {
    AutoRename,
    Overwrite,
    Ask,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CustomCategory {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub extensions: Vec<String>,
    #[serde(default)]
    pub save_dir: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionSyncConfig {
    pub enabled: bool,
    pub intercept_extensions: Vec<String>,
    pub excluded_domains: Vec<String>,
    pub video_panel_mini: bool,
    #[serde(default = "default_prevent_download_key")]
    pub prevent_download_key: String,
    #[serde(default = "default_force_download_key")]
    pub force_download_key: String,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DuplicateCheckResult {
    pub existing_url_task: Option<DownloadTask>,
    pub disk_file_exists: bool,
    pub target_path: String,
    pub auto_renamed_filename: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BatchCheckItem {
    pub url: String,
    pub reachable: bool,
    pub filename: String,
    pub total_size: Option<u64>,
    pub supports_ranges: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ZipEntryPreview {
    pub index: u32,
    pub filename: String,
    pub compressed_size: u64,
    pub uncompressed_size: u64,
    pub compression_method: u16,
    pub local_header_offset: u64,
    pub is_dir: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GrabberProject {
    pub id: String,
    pub name: String,
    pub root_url: String,
    pub max_depth: u8,
    pub same_domain_only: bool,
    pub preset: String,
    pub custom_extensions: String,
    pub preserve_folder_structure: bool,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DownloadTask {
    pub id: String,
    pub url: String,
    pub final_url: Option<String>,
    pub filename: String,
    pub dest_dir: String,
    pub temp_dir: String,
    pub category: Category,
    pub mime_type: Option<String>,
    pub total_size: Option<u64>,
    pub downloaded_bytes: u64,
    pub supports_ranges: bool,
    pub etag: Option<String>,
    pub last_modified: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub headers: Option<HashMap<String, String>>,
    pub incognito: bool,
    pub expected_checksum_algo: Option<ChecksumAlgo>,
    pub expected_checksum_hex: Option<String>,
    pub actual_checksum_hex: Option<String>,
    pub status: DownloadStatus,
    pub error_message: Option<String>,
    pub max_connections: u32,
    pub speed_limit_bps: Option<u64>,
    pub retry_count: u32,
    pub queue_id: Option<String>,
    pub created_at: i64,
    pub last_try_at: i64,
    pub completed_at: Option<i64>,
    #[serde(default)]
    pub mirrors: Vec<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub queue_order: i64,
    #[serde(default)]
    pub on_complete_open_file: bool,
    #[serde(default)]
    pub on_complete_open_folder: bool,
    #[serde(default)]
    pub av_status: Option<String>,
    #[serde(default)]
    pub video_format: Option<String>,
    #[serde(default)]
    pub custom_category: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Segment {
    pub id: i64,
    pub download_id: String,
    pub segment_index: u32,
    pub start_byte: u64,
    /// Inclusive end byte (`u64::MAX` sentinel persisted as `-1` when unknown single stream).
    pub end_byte: Option<u64>,
    pub downloaded_bytes: u64,
    pub temp_filename: String,
    pub status: SegmentStatus,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QueueConfig {
    pub id: String,
    pub name: String,
    pub max_concurrent: u32,
    pub start_time: Option<String>,
    pub stop_time: Option<String>,
    pub days_mask: u8,
    pub post_action: PostAction,
    pub post_command: Option<String>,
    pub enabled: bool,
    #[serde(default)]
    pub one_time_start_at: Option<i64>,
    #[serde(default)]
    pub stop_at_end: bool,
}

impl Default for QueueConfig {
    fn default() -> Self {
        Self {
            id: "default".to_string(),
            name: "Main Download Queue".to_string(),
            max_concurrent: 3,
            start_time: None,
            stop_time: None,
            days_mask: 127,
            post_action: PostAction::None,
            post_command: None,
            enabled: true,
            one_time_start_at: None,
            stop_at_end: false,
        }
    }
}

fn default_true() -> bool {
    true
}

fn default_language() -> String {
    "en".to_string()
}

fn default_theme() -> String {
    "classic".to_string()
}

fn default_chromium_ids() -> Vec<String> {
    vec!["igimnpajjafpkbmfhnkdmdmmcdkpcdog".to_string()]
}

fn default_firefox_ids() -> Vec<String> {
    vec!["idm-clone@example.org".to_string()]
}

fn default_ffmpeg_path() -> String {
    "ffmpeg".to_string()
}

fn default_ytdlp_path() -> String {
    "yt-dlp".to_string()
}

fn default_av_command() -> String {
    #[cfg(target_os = "windows")]
    {
        r"C:\Program Files\Windows Defender\MpCmdRun.exe".to_string()
    }
    #[cfg(not(target_os = "windows"))]
    {
        String::new()
    }
}

fn default_speed_limiter_bps() -> u64 {
    512 * 1024
}

fn default_toolbar_style() -> String {
    "modern".to_string()
}

fn default_extension_intercept_exts() -> Vec<String> {
    vec![
        "zip", "rar", "7z", "tar", "gz", "iso", "exe", "msi", "dmg", "deb", "rpm", "apk", "mp4",
        "mkv", "avi", "mov", "mp3", "flac", "pdf", "torrent",
    ]
    .into_iter()
    .map(String::from)
    .collect()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppSettings {
    pub default_connections: u32,
    pub min_segment_size_bytes: u64,
    pub min_split_size_bytes: u64,
    pub global_speed_limit_bps: Option<u64>,
    pub max_retries: u32,
    pub base_retry_delay_ms: u64,
    pub max_retry_delay_ms: u64,
    pub default_download_dir: String,
    pub temp_dir: String,
    pub auto_resume_on_startup: bool,
    pub show_progress_dialog_on_start: bool,
    pub file_collision_policy: FileCollisionPolicy,
    pub category_extensions: HashMap<String, Vec<String>>,
    #[serde(default = "default_true")]
    pub use_category_subfolders: bool,
    #[serde(default)]
    pub category_dirs: HashMap<String, String>,
    #[serde(default = "default_true")]
    pub confirm_before_download: bool,
    #[serde(default = "default_true")]
    pub show_complete_dialog: bool,
    #[serde(default)]
    pub clipboard_monitor: bool,
    #[serde(default = "default_language")]
    pub language: String,
    #[serde(default = "default_theme")]
    pub theme: String,
    #[serde(default)]
    pub show_drop_target: bool,
    #[serde(default)]
    pub update_manifest_url: String,
    #[serde(default = "default_chromium_ids")]
    pub chromium_extension_ids: Vec<String>,
    #[serde(default = "default_firefox_ids")]
    pub firefox_extension_ids: Vec<String>,
    #[serde(default)]
    pub proxy: ProxyConfig,
    #[serde(default)]
    pub per_domain_max_connections: HashMap<String, u32>,
    #[serde(default = "default_true")]
    pub minimize_to_tray_on_close: bool,
    #[serde(default)]
    pub launch_on_startup: bool,
    #[serde(default)]
    pub scan_with_antivirus: bool,
    #[serde(default = "default_av_command")]
    pub av_command: String,
    #[serde(default = "default_ffmpeg_path")]
    pub ffmpeg_path: String,
    #[serde(default = "default_ytdlp_path")]
    pub ytdlp_path: String,
    #[serde(default)]
    pub speed_limiter_enabled: bool,
    #[serde(default = "default_speed_limiter_bps")]
    pub speed_limiter_bps: u64,
    #[serde(default)]
    pub custom_categories: Vec<CustomCategory>,
    #[serde(default = "default_true")]
    pub play_sounds: bool,
    #[serde(default = "default_true")]
    pub prompt_duplicate_url: bool,
    #[serde(default = "default_toolbar_style")]
    pub toolbar_style: String,
    #[serde(default)]
    pub hidden_columns: Vec<String>,
    #[serde(default)]
    pub column_widths: HashMap<String, u32>,
    #[serde(default)]
    pub excluded_domains: Vec<String>,
    #[serde(default = "default_extension_intercept_exts")]
    pub extension_intercept_exts: Vec<String>,
    #[serde(default)]
    pub video_panel_mini: bool,
    #[serde(default = "default_prevent_download_key")]
    pub prevent_download_key: String,
    #[serde(default = "default_force_download_key")]
    pub force_download_key: String,
}

fn default_prevent_download_key() -> String {
    "Alt".to_string()
}

fn default_force_download_key() -> String {
    "Ctrl+Alt".to_string()
}

impl Default for AppSettings {
    fn default() -> Self {
        let download_dir = dirs::download_dir()
            .unwrap_or_else(|| PathBuf::from("."))
            .to_string_lossy()
            .to_string();
        let temp_dir = dirs::data_local_dir()
            .unwrap_or_else(std::env::temp_dir)
            .join("IDM_Clone")
            .join("temp")
            .to_string_lossy()
            .to_string();

        let mut category_extensions = HashMap::new();
        category_extensions.insert(
            "Compressed".into(),
            vec!["zip", "rar", "7z", "tar", "gz", "xz", "bz2", "zst", "iso"]
                .into_iter()
                .map(String::from)
                .collect(),
        );
        category_extensions.insert(
            "Documents".into(),
            vec!["pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "txt", "csv", "md", "epub"]
                .into_iter()
                .map(String::from)
                .collect(),
        );
        category_extensions.insert(
            "Music".into(),
            vec!["mp3", "flac", "wav", "aac", "ogg", "m4a", "opus", "wma"]
                .into_iter()
                .map(String::from)
                .collect(),
        );
        category_extensions.insert(
            "Programs".into(),
            vec!["exe", "msi", "dmg", "pkg", "deb", "rpm", "appimage", "apk", "bin"]
                .into_iter()
                .map(String::from)
                .collect(),
        );
        category_extensions.insert(
            "Video".into(),
            vec!["mp4", "mkv", "avi", "mov", "webm", "flv", "wmv", "m4v"]
                .into_iter()
                .map(String::from)
                .collect(),
        );

        Self {
            default_connections: 16,
            min_segment_size_bytes: 256 * 1024,
            min_split_size_bytes: 512 * 1024,
            global_speed_limit_bps: None,
            max_retries: 5,
            base_retry_delay_ms: 1_000,
            max_retry_delay_ms: 60_000,
            default_download_dir: download_dir,
            temp_dir,
            auto_resume_on_startup: false,
            show_progress_dialog_on_start: true,
            file_collision_policy: FileCollisionPolicy::AutoRename,
            category_extensions,
            use_category_subfolders: true,
            category_dirs: HashMap::new(),
            confirm_before_download: true,
            show_complete_dialog: true,
            clipboard_monitor: false,
            language: "en".to_string(),
            theme: "classic".to_string(),
            show_drop_target: false,
            update_manifest_url: String::new(),
            chromium_extension_ids: default_chromium_ids(),
            firefox_extension_ids: default_firefox_ids(),
            proxy: ProxyConfig::default(),
            per_domain_max_connections: HashMap::new(),
            minimize_to_tray_on_close: true,
            launch_on_startup: false,
            scan_with_antivirus: false,
            av_command: default_av_command(),
            ffmpeg_path: default_ffmpeg_path(),
            ytdlp_path: default_ytdlp_path(),
            speed_limiter_enabled: false,
            speed_limiter_bps: default_speed_limiter_bps(),
            custom_categories: Vec::new(),
            play_sounds: true,
            prompt_duplicate_url: true,
            toolbar_style: default_toolbar_style(),
            hidden_columns: Vec::new(),
            column_widths: HashMap::new(),
            excluded_domains: Vec::new(),
            extension_intercept_exts: default_extension_intercept_exts(),
            video_panel_mini: false,
            prevent_download_key: default_prevent_download_key(),
            force_download_key: default_force_download_key(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: Option<String>,
    pub update_available: bool,
    pub release_notes: Option<String>,
    pub download_url: Option<String>,
    pub checked_at: i64,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VideoToolsStatus {
    pub ytdlp_path: Option<String>,
    pub ffmpeg_path: Option<String>,
    pub tools_dir: String,
    pub ready: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProbePreview {
    pub final_url: String,
    pub filename: String,
    pub mime_type: Option<String>,
    pub total_size: Option<u64>,
    pub supports_ranges: bool,
    pub category: Category,
    pub suggested_dest_dir: String,
    #[serde(default)]
    pub is_hls: bool,
    #[serde(default)]
    pub is_video_page: bool,
    #[serde(default)]
    pub video_tools_ready: bool,
    #[serde(default)]
    pub hls_variants: Vec<HlsVariant>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GrabbedLink {
    pub url: String,
    pub filename: String,
    pub category: Category,
    pub source_tag: String,
    #[serde(default)]
    pub size_bytes: Option<u64>,
}

pub fn resolve_dest_dir_for_task(
    settings: &AppSettings,
    category: Category,
    custom_category: Option<&str>,
    explicit_dest_dir: Option<&str>,
) -> String {
    if let Some(dir) = explicit_dest_dir.filter(|s| !s.trim().is_empty()) {
        return dir.to_string();
    }
    if let Some(cid) = custom_category.filter(|s| !s.trim().is_empty()) {
        if let Some(cc) = settings.custom_categories.iter().find(|c| c.id == cid) {
            if let Some(dir) = cc.save_dir.as_deref().filter(|s| !s.trim().is_empty()) {
                return dir.to_string();
            }
            if settings.use_category_subfolders {
                return PathBuf::from(&settings.default_download_dir)
                    .join(&cc.name)
                    .to_string_lossy()
                    .to_string();
            }
        }
    }
    resolve_dest_dir(settings, category, explicit_dest_dir)
}

pub fn infer_custom_category(filename: &str, settings: &AppSettings) -> Option<CustomCategory> {
    let ext = std::path::Path::new(filename)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())?;
    settings
        .custom_categories
        .iter()
        .find(|cc| cc.extensions.iter().any(|candidate| candidate.eq_ignore_ascii_case(&ext)))
        .cloned()
}

pub fn resolve_dest_dir(
    settings: &AppSettings,
    category: Category,
    explicit_dest_dir: Option<&str>,
) -> String {
    if let Some(dir) = explicit_dest_dir.filter(|s| !s.trim().is_empty()) {
        return dir.to_string();
    }
    if let Some(custom) = settings
        .category_dirs
        .get(category.as_str())
        .filter(|s| !s.trim().is_empty())
    {
        return custom.clone();
    }
    if settings.use_category_subfolders && category != Category::General {
        return PathBuf::from(&settings.default_download_dir)
            .join(category.as_str())
            .to_string_lossy()
            .to_string();
    }
    settings.default_download_dir.clone()
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct AddDownloadRequest {
    pub url: String,
    pub filename: Option<String>,
    pub dest_dir: Option<String>,
    pub category: Option<Category>,
    pub headers: Option<HashMap<String, String>>,
    pub incognito: bool,
    pub max_connections: Option<u32>,
    pub speed_limit_bps: Option<u64>,
    pub expected_checksum_algo: Option<ChecksumAlgo>,
    pub expected_checksum_hex: Option<String>,
    pub queue_id: Option<String>,
    pub start_immediately: bool,
    #[serde(default)]
    pub mirrors: Vec<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub on_complete_open_file: bool,
    #[serde(default)]
    pub on_complete_open_folder: bool,
    #[serde(default)]
    pub video_format: Option<String>,
    #[serde(default)]
    pub custom_category: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SegmentProgress {
    pub id: i64,
    pub segment_index: u32,
    pub start_byte: u64,
    pub end_byte: Option<u64>,
    pub downloaded_bytes: u64,
    pub speed_bps: u64,
    pub status: SegmentStatus,
    pub retry_count: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProgressSnapshot {
    pub download_id: String,
    pub status: DownloadStatus,
    pub total_size: Option<u64>,
    pub downloaded_bytes: u64,
    pub speed_bps: u64,
    pub eta_seconds: Option<u64>,
    pub active_connections: u32,
    pub segments: Vec<SegmentProgress>,
    pub merge_progress_pct: Option<f32>,
    pub actual_checksum_hex: Option<String>,
    pub error_message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DownloadDetail {
    pub task: DownloadTask,
    pub segments: Vec<Segment>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum EngineEvent {
    TaskAdded { task: DownloadTask },
    TaskUpdated { task: DownloadTask },
    TaskRemoved { download_id: String },
    ProgressBatch { snapshots: Vec<ProgressSnapshot> },
    QueueCompleted { queue_id: String, post_action: PostAction },
    AuthRequired { download_id: String, url: String, host: String },
}

/// Determines the IDM category for a filename using extension mappings and MIME fallback.
pub fn infer_category(
    filename: &str,
    mime_type: Option<&str>,
    ext_map: &HashMap<String, Vec<String>>,
) -> Category {
    if let Some(ext) = std::path::Path::new(filename)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
    {
        for (cat_name, exts) in ext_map {
            if exts.iter().any(|candidate| candidate.eq_ignore_ascii_case(&ext)) {
                return Category::from_db(cat_name);
            }
        }
    }

    if let Some(mime) = mime_type.map(|m| m.to_ascii_lowercase()) {
        if mime.starts_with("video/") {
            return Category::Video;
        }
        if mime.starts_with("audio/") {
            return Category::Music;
        }
        if mime.contains("zip") || mime.contains("compressed") || mime.contains("tar") {
            return Category::Compressed;
        }
        if mime.starts_with("text/") || mime.contains("pdf") || mime.contains("document") {
            return Category::Documents;
        }
        if mime.contains("executable") || mime.contains("x-msdownload") {
            return Category::Programs;
        }
    }

    Category::General
}
