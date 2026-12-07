use crate::engine::merger::resolve_destination_path;
use crate::engine::probe::sanitize_filename;
use crate::error::{CoreError, Result};
use crate::models::{
    resolve_dest_dir, AppSettings, Category, HlsVariant, ProbePreview, ProxyConfig, ProxyMode,
    ProxyProtocol, VideoToolsStatus,
};
use reqwest::Client;
use serde_json::Value;
use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio_util::sync::CancellationToken;
use url::Url;

const DIRECT_MEDIA_OR_ARCHIVE_EXTS: &[&str] = &[
    "mp4", "mkv", "webm", "avi", "mov", "flv", "wmv", "mp3", "m4a", "flac", "wav", "aac", "ogg",
    "m3u8", "ts", "zip", "rar", "7z", "tar", "gz", "xz", "iso", "exe", "msi", "dmg", "deb", "rpm",
    "apk", "pdf",
];

pub fn tools_dir() -> PathBuf {
    dirs::data_local_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("IDM_Clone")
        .join("tools")
}

pub fn is_video_page_url(raw_url: &str) -> bool {
    let Ok(parsed) = Url::parse(raw_url) else {
        return false;
    };
    if !matches!(parsed.scheme(), "http" | "https") {
        return false;
    }
    let path_lower = parsed.path().to_ascii_lowercase();
    if let Some(ext) = Path::new(&path_lower).extension().and_then(|e| e.to_str()) {
        if DIRECT_MEDIA_OR_ARCHIVE_EXTS.contains(&ext) {
            return false;
        }
    }

    let Some(host) = parsed.host_str().map(str::to_ascii_lowercase) else {
        return false;
    };

    if host == "youtu.be" || host.ends_with(".youtu.be") {
        return path_lower.len() > 1;
    }
    if host == "youtube.com" || host.ends_with(".youtube.com") || host == "youtube-nocookie.com" {
        return path_lower.starts_with("/watch")
            || path_lower.starts_with("/shorts/")
            || path_lower.starts_with("/live/")
            || path_lower.starts_with("/embed/")
            || path_lower.starts_with("/v/");
    }
    if host == "vimeo.com" || host == "player.vimeo.com" {
        return path_lower.chars().any(|c| c.is_ascii_digit());
    }
    if host == "dailymotion.com" || host.ends_with(".dailymotion.com") || host == "dai.ly" {
        return path_lower.contains("/video/") || host == "dai.ly";
    }
    if host == "tiktok.com" || host.ends_with(".tiktok.com") {
        return path_lower.contains("/video/");
    }
    if host == "twitch.tv" || host.ends_with(".twitch.tv") {
        return path_lower.contains("/videos/") || path_lower.contains("/clip/");
    }
    if host == "fb.watch" || host == "facebook.com" || host.ends_with(".facebook.com") {
        return host == "fb.watch"
            || path_lower.contains("/watch")
            || path_lower.contains("/videos/")
            || path_lower.contains("/reel/");
    }
    if host == "instagram.com" || host.ends_with(".instagram.com") {
        return path_lower.contains("/reel/")
            || path_lower.contains("/p/")
            || path_lower.contains("/tv/");
    }
    if host == "x.com" || host == "twitter.com" || host.ends_with(".twitter.com") {
        return path_lower.contains("/status/");
    }
    if host == "bilibili.com" || host.ends_with(".bilibili.com") {
        return path_lower.contains("/video/");
    }
    false
}

pub fn resolve_ytdlp_binary(settings: &AppSettings) -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    let bin_name = "yt-dlp.exe";
    #[cfg(not(target_os = "windows"))]
    let bin_name = "yt-dlp";

    resolve_binary_candidate(&settings.ytdlp_path, bin_name)
}

pub fn resolve_ffmpeg_binary(settings: &AppSettings) -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    let bin_name = "ffmpeg.exe";
    #[cfg(not(target_os = "windows"))]
    let bin_name = "ffmpeg";

    resolve_binary_candidate(&settings.ffmpeg_path, bin_name)
}

fn resolve_binary_candidate(configured: &str, default_exe_name: &str) -> Option<PathBuf> {
    let trimmed = configured.trim();
    if !trimmed.is_empty() {
        let p = PathBuf::from(trimmed);
        if p.is_file() {
            return Some(p);
        }
        if !trimmed.contains(['\\', '/']) {
            if let Some(found) = find_in_path(trimmed) {
                return Some(found);
            }
            #[cfg(target_os = "windows")]
            if !trimmed.to_ascii_lowercase().ends_with(".exe") {
                if let Some(found) = find_in_path(&format!("{trimmed}.exe")) {
                    return Some(found);
                }
            }
        }
    }

    let tdir = tools_dir();
    let direct_tool = tdir.join(default_exe_name);
    if direct_tool.is_file() {
        return Some(direct_tool);
    }

    if let Ok(entries) = std::fs::read_dir(&tdir) {
        for entry in entries.flatten() {
            let candidate = entry.path().join("bin").join(default_exe_name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }

    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let sibling = dir.join(default_exe_name);
            if sibling.is_file() {
                return Some(sibling);
            }
        }
    }

    find_in_path(default_exe_name)
}

fn find_in_path(binary: &str) -> Option<PathBuf> {
    let path_var = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path_var) {
        let full = dir.join(binary);
        if full.is_file() {
            return Some(full);
        }
    }
    None
}

pub fn get_video_tools_status(settings: &AppSettings) -> VideoToolsStatus {
    let ytdlp = resolve_ytdlp_binary(settings);
    let ffmpeg = resolve_ffmpeg_binary(settings);
    let ready = ytdlp.is_some();
    VideoToolsStatus {
        ytdlp_path: ytdlp.map(|p| p.to_string_lossy().to_string()),
        ffmpeg_path: ffmpeg.map(|p| p.to_string_lossy().to_string()),
        tools_dir: tools_dir().to_string_lossy().to_string(),
        ready,
    }
}

fn proxy_arg_from_config(cfg: &ProxyConfig) -> Option<String> {
    if cfg.mode != ProxyMode::Manual {
        return None;
    }
    let host = cfg.host.trim();
    if host.is_empty() || cfg.port == 0 {
        return None;
    }
    let scheme = match cfg.protocol {
        ProxyProtocol::Http => "http",
        ProxyProtocol::Https => "https",
        ProxyProtocol::Socks5 => "socks5",
    };
    if let Some(user) = cfg.username.as_deref().filter(|u| !u.is_empty()) {
        let pass = cfg.password.as_deref().unwrap_or("");
        Some(format!("{scheme}://{user}:{pass}@{host}:{}", cfg.port))
    } else {
        Some(format!("{scheme}://{host}:{}", cfg.port))
    }
}

fn resolve_js_runtime(settings: &AppSettings) -> Option<(&'static str, PathBuf)> {
    #[cfg(target_os = "windows")]
    let (deno_name, node_name) = ("deno.exe", "node.exe");
    #[cfg(not(target_os = "windows"))]
    let (deno_name, node_name) = ("deno", "node");

    if let Some(p) = resolve_binary_candidate("", deno_name) {
        return Some(("deno", p));
    }
    if let Some(home) = dirs::home_dir() {
        let user_deno = home.join(".deno").join("bin").join(deno_name);
        if user_deno.is_file() {
            return Some(("deno", user_deno));
        }
    }

    if let Some(p) = resolve_binary_candidate("", node_name) {
        return Some(("node", p));
    }
    #[cfg(target_os = "windows")]
    for env_key in ["ProgramFiles", "ProgramW6432", "ProgramFiles(x86)"] {
        if let Some(dir) = std::env::var_os(env_key) {
            let candidate = PathBuf::from(dir).join("nodejs").join("node.exe");
            if candidate.is_file() {
                return Some(("node", candidate));
            }
        }
    }
    let _ = settings;
    None
}

struct TempCookieFile {
    path: PathBuf,
}

impl Drop for TempCookieFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.path);
    }
}

static COOKIE_FILE_SEQ: AtomicU64 = AtomicU64::new(1);

fn cookie_domain_for_url(raw_url: &str) -> String {
    let Ok(parsed) = Url::parse(raw_url) else {
        return ".youtube.com".to_string();
    };
    let Some(host) = parsed.host_str() else {
        return ".youtube.com".to_string();
    };
    let lower = host.to_ascii_lowercase();
    if lower == "youtu.be" || lower == "youtube.com" || lower.ends_with(".youtube.com") {
        return ".youtube.com".to_string();
    }
    let parts: Vec<&str> = lower.split('.').collect();
    if parts.len() >= 2 {
        format!(".{}.{}", parts[parts.len() - 2], parts[parts.len() - 1])
    } else {
        lower
    }
}

pub fn build_netscape_cookies_text(url: &str, cookie_header: &str) -> Option<String> {
    let domain = cookie_domain_for_url(url);
    let mut lines = vec!["# Netscape HTTP Cookie File".to_string()];
    let mut count = 0usize;
    for part in cookie_header.split(';') {
        let trimmed = part.trim();
        let Some((name, value)) = trimmed.split_once('=') else {
            continue;
        };
        let n = name.trim();
        let v = value.trim();
        if n.is_empty() {
            continue;
        }
        lines.push(format!("{domain}\tTRUE\t/\tTRUE\t2147483647\t{n}\t{v}"));
        count += 1;
    }
    if count == 0 {
        None
    } else {
        Some(lines.join("\n") + "\n")
    }
}

fn create_temp_cookie_file(
    url: &str,
    headers: Option<&HashMap<String, String>>,
) -> Option<TempCookieFile> {
    let cookie_val = headers?
        .iter()
        .find(|(k, _)| k.eq_ignore_ascii_case("cookie"))
        .map(|(_, v)| v.as_str())?;
    let content = build_netscape_cookies_text(url, cookie_val)?;
    let seq = COOKIE_FILE_SEQ.fetch_add(1, Ordering::Relaxed);
    let path = std::env::temp_dir().join(format!(
        "idm_yt_cookies_{}_{}.txt",
        std::process::id(),
        seq
    ));
    std::fs::write(&path, content).ok()?;
    Some(TempCookieFile { path })
}

fn append_common_ytdlp_args(
    cmd: &mut Command,
    url: &str,
    settings: &AppSettings,
    headers: Option<&HashMap<String, String>>,
    use_cookies: bool,
) -> Option<TempCookieFile> {
    if let Some(proxy_url) = proxy_arg_from_config(&settings.proxy) {
        cmd.arg("--proxy").arg(proxy_url);
    }
    if let Some(ffmpeg) = resolve_ffmpeg_binary(settings) {
        if let Some(parent) = ffmpeg.parent() {
            cmd.arg("--ffmpeg-location").arg(parent);
        }
    }
    if let Some((runtime, runtime_path)) = resolve_js_runtime(settings) {
        cmd.arg("--js-runtimes")
            .arg(format!("{runtime}:{}", runtime_path.to_string_lossy()))
            .arg("--remote-components")
            .arg("ejs:github");
    }
    let temp_cookies = if use_cookies {
        let tc = create_temp_cookie_file(url, headers);
        if let Some(ref f) = tc {
            cmd.arg("--cookies").arg(&f.path);
        }
        tc
    } else {
        None
    };
    if let Some(hdrs) = headers {
        for (k, v) in hdrs {
            let lower = k.to_ascii_lowercase();
            if lower == "referer" || lower == "user-agent" {
                cmd.arg("--add-header").arg(format!("{k}: {v}"));
            }
        }
    }
    #[cfg(target_os = "windows")]
    cmd.creation_flags(0x0800_0000);
    temp_cookies
}

/// Parses `yt-dlp -J` JSON metadata into a sanitized filename and selectable quality formats.
pub fn parse_ytdlp_probe_json(
    json_str: &str,
    has_ffmpeg: bool,
) -> Result<(String, Option<u64>, Vec<HlsVariant>)> {
    let val: Value = serde_json::from_str(json_str)
        .map_err(|e| CoreError::Internal(format!("Failed to parse video metadata: {e}")))?;

    let raw_title = val
        .get("title")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("video");
    let flat_title = raw_title.replace(['/', '\\'], "_");
    let filename = sanitize_filename(&format!("{flat_title}.mp4"));

    let formats = val.get("formats").and_then(|v| v.as_array());
    let mut best_audio_bytes: u64 = 0;
    let mut height_sizes: HashMap<u64, u64> = HashMap::new();
    let mut heights = BTreeSet::new();

    if let Some(arr) = formats {
        for fmt in arr {
            let vcodec = fmt.get("vcodec").and_then(|v| v.as_str()).unwrap_or("none");
            let acodec = fmt.get("acodec").and_then(|v| v.as_str()).unwrap_or("none");
            let size = fmt
                .get("filesize")
                .and_then(|v| v.as_u64())
                .or_else(|| fmt.get("filesize_approx").and_then(|v| v.as_u64()))
                .unwrap_or(0);

            if vcodec == "none" && acodec != "none" {
                best_audio_bytes = best_audio_bytes.max(size);
            }
            if vcodec != "none" {
                if let Some(h) = fmt.get("height").and_then(|v| v.as_u64()).filter(|&h| h > 0) {
                    heights.insert(h);
                    let entry = height_sizes.entry(h).or_insert(0);
                    *entry = (*entry).max(size);
                }
            }
        }
    }

    let mut variants = Vec::new();
    if has_ffmpeg {
        let std_tiers = [2160u64, 1440, 1080, 720, 480, 360, 240];
        let mut emitted_heights = Vec::new();
        for &tier in &std_tiers {
            if let Some(&actual_h) = heights.iter().rev().find(|&&h| h >= tier && !emitted_heights.contains(&h)) {
                if tier == 1080 && actual_h > 1440 {
                    continue;
                }
                emitted_heights.push(actual_h);
                let label_tag = match actual_h {
                    h if h >= 2160 => "4K Ultra HD",
                    h if h >= 1440 => "2K QHD",
                    h if h >= 1080 => "Full HD",
                    h if h >= 720 => "HD",
                    _ => "SD",
                };
                let video_est = height_sizes.get(&actual_h).copied().unwrap_or(0);
                let total_est = if video_est > 0 {
                    Some(video_est + best_audio_bytes)
                } else {
                    None
                };
                let size_mb = total_est
                    .map(|b| format!(" (~{:.1} MB)", b as f64 / (1024.0 * 1024.0)))
                    .unwrap_or_default();
                let spec = format!(
                    "bestvideo[height={actual_h}][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height={actual_h}]+bestaudio/bestvideo[height<={actual_h}]+bestaudio/best[height<={actual_h}]"
                );
                variants.push(HlsVariant {
                    url: spec,
                    bandwidth: total_est.unwrap_or(actual_h * 1_000),
                    resolution: Some(format!("{actual_h}p")),
                    codecs: Some("mp4+m4a".to_string()),
                    name: format!("{actual_h}p {label_tag} (MP4 + Audio){size_mb}"),
                    audio_url: None,
                });
            }
        }
        if variants.is_empty() {
            variants.push(HlsVariant {
                url: "bestvideo[ext=mp4]+bestaudio[ext=m4a]/bestvideo+bestaudio/best".to_string(),
                bandwidth: 1_000_000,
                resolution: None,
                codecs: Some("mp4".to_string()),
                name: "Best Quality (MP4 + Audio)".to_string(),
                audio_url: None,
            });
        }
    } else {
        variants.push(HlsVariant {
            url: "best[ext=mp4]/best".to_string(),
            bandwidth: 500_000,
            resolution: Some("360p/720p".to_string()),
            codecs: Some("mp4".to_string()),
            name: "Standard MP4 (Single Stream — install FFmpeg for 1080p+)".to_string(),
            audio_url: None,
        });
    }

    let audio_mb = if best_audio_bytes > 0 {
        format!(" (~{:.1} MB)", best_audio_bytes as f64 / (1024.0 * 1024.0))
    } else {
        String::new()
    };
    if has_ffmpeg {
        variants.push(HlsVariant {
            url: "idm:audio:mp3".to_string(),
            bandwidth: best_audio_bytes,
            resolution: Some("Audio".to_string()),
            codecs: Some("mp3".to_string()),
            name: format!("Audio Only (MP3){audio_mb}"),
            audio_url: None,
        });
    }
    variants.push(HlsVariant {
        url: "bestaudio[ext=m4a]/bestaudio".to_string(),
        bandwidth: best_audio_bytes,
        resolution: Some("Audio".to_string()),
        codecs: Some("m4a".to_string()),
        name: format!("Audio Only (M4A){audio_mb}"),
        audio_url: None,
    });

    let top_est = variants.first().and_then(|v| {
        if v.bandwidth > 10_000 {
            Some(v.bandwidth)
        } else {
            None
        }
    });

    Ok((filename, top_est, variants))
}

pub fn parse_ytdlp_progress_line(line: &str) -> Option<(u64, Option<u64>, Option<u64>)> {
    let payload = line.trim().strip_prefix("IDMPROG:")?;
    let parts: Vec<&str> = payload.split(':').collect();
    if parts.len() < 4 {
        return None;
    }
    let downloaded = parts[0].trim().parse::<f64>().ok()? as u64;
    let total = parts[1]
        .trim()
        .parse::<f64>()
        .ok()
        .or_else(|| parts[2].trim().parse::<f64>().ok())
        .filter(|&v| v > 0.0)
        .map(|v| v as u64);
    let speed = parts[3]
        .trim()
        .parse::<f64>()
        .ok()
        .filter(|&v| v > 0.0)
        .map(|v| v as u64);
    Some((downloaded, total, speed))
}

async fn run_ytdlp_probe(
    ytdlp_path: &str,
    url: &str,
    settings: &AppSettings,
    headers: Option<&HashMap<String, String>>,
    use_cookies: bool,
) -> Result<String> {
    let mut cmd = Command::new(ytdlp_path);
    cmd.args([
        "--no-playlist",
        "--dump-single-json",
        "--no-warnings",
        "--ignore-no-formats-error",
    ]);
    let _cookie_guard = append_common_ytdlp_args(&mut cmd, url, settings, headers, use_cookies);
    cmd.arg(url).stdout(Stdio::piped()).stderr(Stdio::piped());

    let out = cmd.output().await?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(CoreError::Internal(format!("yt-dlp probe failed: {stderr}")));
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

pub async fn probe_video_site(
    url: &str,
    headers: Option<&HashMap<String, String>>,
    hint_filename: Option<&str>,
    settings: &AppSettings,
) -> Result<ProbePreview> {
    let status = get_video_tools_status(settings);
    let suggested_dest_dir = resolve_dest_dir(settings, Category::Video, None);

    let Some(ytdlp_path) = status.ytdlp_path.as_deref() else {
        let fallback_name = hint_filename
            .filter(|s| !s.trim().is_empty())
            .map(|s| sanitize_filename(s))
            .unwrap_or_else(|| "youtube_video.mp4".to_string());
        return Ok(ProbePreview {
            final_url: url.to_string(),
            filename: fallback_name,
            mime_type: Some("video/mp4".to_string()),
            total_size: None,
            supports_ranges: false,
            category: Category::Video,
            suggested_dest_dir,
            is_hls: false,
            is_video_page: true,
            video_tools_ready: false,
            hls_variants: Vec::new(),
        });
    };

    let has_ffmpeg = status.ffmpeg_path.is_some();
    let has_cookies = headers
        .map(|h| h.keys().any(|k| k.eq_ignore_ascii_case("cookie")))
        .unwrap_or(false);

    let first_attempt = match run_ytdlp_probe(ytdlp_path, url, settings, headers, has_cookies).await
    {
        Ok(json_text) => parse_ytdlp_probe_json(&json_text, has_ffmpeg).map(|parsed| (json_text, parsed)),
        Err(e) => Err(e),
    };

    let has_real_heights = |variants: &[HlsVariant]| {
        variants
            .iter()
            .any(|v| v.resolution.as_deref().is_some_and(|r| r.ends_with('p') && r != "360p/720p"))
    };

    let (_, (filename, total_est, variants)) = match first_attempt {
        Ok((raw, parsed)) if !has_cookies || has_real_heights(&parsed.2) => (raw, parsed),
        first_res => {
            if has_cookies {
                match run_ytdlp_probe(ytdlp_path, url, settings, headers, false).await {
                    Ok(raw2) => match parse_ytdlp_probe_json(&raw2, has_ffmpeg) {
                        Ok(parsed2) => (raw2, parsed2),
                        Err(e2) => match first_res {
                            Ok(v) => v,
                            Err(_) => return Err(e2),
                        },
                    },
                    Err(e2) => match first_res {
                        Ok(v) => v,
                        Err(_) => return Err(e2),
                    },
                }
            } else {
                first_res?
            }
        }
    };

    Ok(ProbePreview {
        final_url: url.to_string(),
        filename,
        mime_type: Some("video/mp4".to_string()),
        total_size: total_est,
        supports_ranges: true,
        category: Category::Video,
        suggested_dest_dir,
        is_hls: false,
        is_video_page: true,
        video_tools_ready: has_ffmpeg,
        hls_variants: variants,
    })
}

fn is_youtube_url(raw_url: &str) -> bool {
    Url::parse(raw_url)
        .ok()
        .and_then(|u| u.host_str().map(str::to_ascii_lowercase))
        .is_some_and(|host| {
            host == "youtu.be"
                || host.ends_with(".youtu.be")
                || host == "youtube.com"
                || host.ends_with(".youtube.com")
                || host == "youtube-nocookie.com"
        })
}

/// Builds `yt-dlp` concurrency, buffer, chunk-size, and socket-recovery flags.
pub fn build_ytdlp_speed_args(url: &str, max_connections: u32) -> Vec<String> {
    let frags = max_connections.clamp(4, 16);
    let mut args = vec![
        "--concurrent-fragments".to_string(),
        frags.to_string(),
        "--buffer-size".to_string(),
        "128K".to_string(),
        "--socket-timeout".to_string(),
        "15".to_string(),
        "--retries".to_string(),
        "10".to_string(),
        "--fragment-retries".to_string(),
        "10".to_string(),
        "--file-access-retries".to_string(),
        "5".to_string(),
    ];
    if is_youtube_url(url) {
        args.push("--http-chunk-size".to_string());
        args.push("10M".to_string());
    }
    args
}

#[allow(clippy::too_many_arguments)]
async fn run_ytdlp_download_attempt(
    ytdlp_path: &Path,
    url: &str,
    headers: Option<&HashMap<String, String>>,
    dest_dir: &Path,
    template: &Path,
    stem: &str,
    clean_name: &str,
    format_spec: &str,
    max_connections: u32,
    has_ffmpeg: bool,
    limit_bps: Option<u64>,
    settings: &AppSettings,
    use_cookies: bool,
    downloaded_counter: &Arc<AtomicU64>,
    total_size_slot: &Arc<Mutex<Option<u64>>>,
    speed_bps_slot: &AtomicU64,
    cancel: &CancellationToken,
) -> Result<(String, PathBuf, u64)> {
    let is_mp3 = format_spec == "idm:audio:mp3";
    let is_audio_only = is_mp3 || (format_spec.contains("bestaudio") && !format_spec.contains('+'));
    let ytdlp_format = if is_mp3 {
        "bestaudio/best"
    } else {
        format_spec
    };

    let mut cmd = Command::new(ytdlp_path);
    cmd.args([
        "--no-playlist",
        "--no-warnings",
        "--newline",
        "--progress",
        "--continue",
        "--progress-template",
        "download:IDMPROG:%(progress.downloaded_bytes)s:%(progress.total_bytes)s:%(progress.total_bytes_estimate)s:%(progress.speed)s",
        "--print",
        "after_move:IDMFILE:%(filepath)s",
    ])
    .args(build_ytdlp_speed_args(url, max_connections))
    .arg("-f")
    .arg(ytdlp_format)
    .arg("-o")
    .arg(template);

    if is_mp3 {
        cmd.args(["--extract-audio", "--audio-format", "mp3", "--audio-quality", "0"]);
    } else if has_ffmpeg && !is_audio_only {
        cmd.args(["--merge-output-format", "mp4"]);
    }
    if let Some(bps) = limit_bps.filter(|&v| v > 0) {
        let kbps = (bps / 1024).max(1);
        cmd.arg("--limit-rate").arg(format!("{kbps}K"));
    }
    let _cookie_guard = append_common_ytdlp_args(&mut cmd, url, settings, headers, use_cookies);
    cmd.arg(url).stdout(Stdio::piped()).stderr(Stdio::piped());

    let mut child = cmd.spawn()?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| CoreError::Internal("Failed to capture yt-dlp stdout".into()))?;
    let stderr = child
        .stderr
        .take()
        .ok_or_else(|| CoreError::Internal("Failed to capture yt-dlp stderr".into()))?;

    let err_task = tokio::spawn(async move {
        let mut err_lines = Vec::new();
        let mut r = BufReader::new(stderr).lines();
        while let Ok(Some(line)) = r.next_line().await {
            if !line.trim().is_empty() {
                err_lines.push(line);
            }
        }
        err_lines.join("\n")
    });

    let mut lines = BufReader::new(stdout).lines();
    let mut final_reported_path: Option<PathBuf> = None;

    loop {
        let maybe_line = tokio::select! {
            _ = cancel.cancelled() => {
                let _ = child.kill().await;
                let _ = err_task.await;
                return Err(CoreError::Cancelled);
            }
            next = lines.next_line() => next?,
        };
        let Some(line) = maybe_line else {
            break;
        };
        if let Some(path_str) = line.trim().strip_prefix("IDMFILE:") {
            let p = PathBuf::from(path_str.trim());
            if p.exists() {
                final_reported_path = Some(p);
            }
            continue;
        }
        if let Some((dl, tot, spd)) = parse_ytdlp_progress_line(&line) {
            downloaded_counter.store(dl, Ordering::Release);
            if let Some(t) = tot {
                if let Ok(mut guard) = total_size_slot.lock() {
                    *guard = Some(t);
                }
            }
            if let Some(s) = spd {
                speed_bps_slot.store(s, Ordering::Relaxed);
            }
        }
    }

    let exit = child.wait().await?;
    let stderr_text = err_task.await.unwrap_or_default();
    if !exit.success() {
        return Err(CoreError::Internal(if stderr_text.is_empty() {
            format!("yt-dlp exited with code {}", exit.code().unwrap_or(-1))
        } else {
            stderr_text
        }));
    }

    let resolved_final_path = final_reported_path.unwrap_or_else(|| {
        for ext in ["mp3", "mp4", "m4a", "mkv", "webm"] {
            let p = dest_dir.join(format!("{stem}.{ext}"));
            if p.exists() {
                return p;
            }
        }
        dest_dir.join(clean_name)
    });

    let final_filename = resolved_final_path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or(clean_name)
        .to_string();
    let final_size = tokio::fs::metadata(&resolved_final_path)
        .await
        .map(|m| m.len())
        .unwrap_or_else(|_| downloaded_counter.load(Ordering::Acquire));

    Ok((final_filename, resolved_final_path, final_size))
}

#[allow(clippy::too_many_arguments)]
pub async fn download_video_site(
    url: &str,
    headers: Option<&HashMap<String, String>>,
    dest_dir: &Path,
    requested_filename: &str,
    preferred_format: Option<&str>,
    max_connections: u32,
    limit_bps: Option<u64>,
    settings: &AppSettings,
    downloaded_counter: Arc<AtomicU64>,
    total_size_slot: Arc<Mutex<Option<u64>>>,
    speed_bps_slot: &AtomicU64,
    cancel: CancellationToken,
) -> Result<(String, PathBuf, u64)> {
    let ytdlp_path = resolve_ytdlp_binary(settings).ok_or_else(|| {
        CoreError::InvalidInput(
            "YouTube/Video Engine (yt-dlp) is not installed yet. Click 'Install Video Engine' in Options or the Download confirmation dialog first."
                .into(),
        )
    })?;
    let has_ffmpeg = resolve_ffmpeg_binary(settings).is_some();

    tokio::fs::create_dir_all(dest_dir).await?;
    let base_name = if requested_filename.trim().is_empty() {
        "video.mp4"
    } else {
        requested_filename
    };
    let (clean_name, clean_path) =
        resolve_destination_path(dest_dir, base_name, settings.file_collision_policy);
    let stem = clean_path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("video");
    let template = dest_dir.join(format!("{stem}.%(ext)s"));

    let format_spec = preferred_format
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(if has_ffmpeg {
            "bestvideo+bestaudio/best"
        } else {
            "best[ext=mp4]/best"
        });

    let needs_ffmpeg = format_spec == "idm:audio:mp3" || format_spec.contains('+');
    if needs_ffmpeg && !has_ffmpeg {
        return Err(CoreError::InvalidInput(
            "FFmpeg is required to download HD/2K/4K video or MP3 audio. Open Options -> Video Engine and click 'Install Video Engine' to install FFmpeg."
                .into(),
        ));
    }

    let has_cookies = headers
        .map(|h| h.keys().any(|k| k.eq_ignore_ascii_case("cookie")))
        .unwrap_or(false);

    match run_ytdlp_download_attempt(
        &ytdlp_path,
        url,
        headers,
        dest_dir,
        &template,
        stem,
        &clean_name,
        format_spec,
        max_connections,
        has_ffmpeg,
        limit_bps,
        settings,
        has_cookies,
        &downloaded_counter,
        &total_size_slot,
        speed_bps_slot,
        &cancel,
    )
    .await
    {
        Ok(res) => Ok(res),
        Err(first_err) if has_cookies && !cancel.is_cancelled() => {
            if let Ok(res) = run_ytdlp_download_attempt(
                &ytdlp_path,
                url,
                headers,
                dest_dir,
                &template,
                stem,
                &clean_name,
                format_spec,
                max_connections,
                has_ffmpeg,
                limit_bps,
                settings,
                false,
                &downloaded_counter,
                &total_size_slot,
                speed_bps_slot,
                &cancel,
            )
            .await
            {
                Ok(res)
            } else {
                Err(first_err)
            }
        }
        Err(e) => Err(e),
    }
}

#[cfg(target_os = "windows")]
async fn extract_windows_zip_entry(
    zip_path: &Path,
    entry_like: &str,
    dest_exe: &Path,
) -> Result<()> {
    let zip_c = zip_path.to_path_buf();
    let dest_c = dest_exe.to_path_buf();
    let pattern = entry_like.to_string();
    tokio::task::spawn_blocking(move || -> std::io::Result<()> {
        use std::os::windows::process::CommandExt;
        let script = format!(
            "Add-Type -AssemblyName System.IO.Compression.FileSystem; \
             $zip = [System.IO.Compression.ZipFile]::OpenRead('{}'); \
             $entry = $zip.Entries | Where-Object {{ $_.FullName -like '{}' }} | Select-Object -First 1; \
             if ($entry) {{ [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, '{}', $true) }}; \
             $zip.Dispose()",
            zip_c.display().to_string().replace('\'', "''"),
            pattern.replace('\'', "''"),
            dest_c.display().to_string().replace('\'', "''"),
        );
        let out = std::process::Command::new("powershell")
            .args(["-NoProfile", "-NonInteractive", "-Command", &script])
            .creation_flags(0x0800_0000)
            .output()?;
        if !out.status.success() {
            return Err(std::io::Error::new(
                std::io::ErrorKind::Other,
                String::from_utf8_lossy(&out.stderr).to_string(),
            ));
        }
        Ok(())
    })
    .await
    .map_err(|e| CoreError::Internal(e.to_string()))??;
    Ok(())
}

/// Downloads official `yt-dlp`, `ffmpeg`, and `deno` (if no JS runtime found) into
/// `%LOCALAPPDATA%\IDM_Clone\tools\` using the manager's proxy-aware `reqwest::Client`.
pub async fn install_video_tools(
    client: &Client,
    settings: &AppSettings,
) -> Result<VideoToolsStatus> {
    let dir = tools_dir();
    tokio::fs::create_dir_all(&dir).await?;

    #[cfg(target_os = "windows")]
    let (ytdlp_url, ytdlp_name) = (
        "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe",
        "yt-dlp.exe",
    );
    #[cfg(target_os = "macos")]
    let (ytdlp_url, ytdlp_name) = (
        "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos",
        "yt-dlp",
    );
    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    let (ytdlp_url, ytdlp_name) = (
        "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux",
        "yt-dlp",
    );

    if resolve_ytdlp_binary(settings).is_none() {
        let target_path = dir.join(ytdlp_name);
        download_binary_to(client, ytdlp_url, &target_path).await?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&target_path, std::fs::Permissions::from_mode(0o755));
        }
    }

    #[cfg(target_os = "windows")]
    if resolve_ffmpeg_binary(settings).is_none() {
        let zip_path = dir.join("ffmpeg-essentials.zip");
        let ffmpeg_url = "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip";
        download_binary_to(client, ffmpeg_url, &zip_path).await?;
        let dest_exe = dir.join("ffmpeg.exe");
        extract_windows_zip_entry(&zip_path, "*/bin/ffmpeg.exe", &dest_exe).await?;
        let _ = tokio::fs::remove_file(&zip_path).await;
    }

    #[cfg(target_os = "windows")]
    if resolve_js_runtime(settings).is_none() {
        let zip_path = dir.join("deno.zip");
        let deno_url =
            "https://github.com/denoland/deno/releases/latest/download/deno-x86_64-pc-windows-msvc.zip";
        download_binary_to(client, deno_url, &zip_path).await?;
        let dest_exe = dir.join("deno.exe");
        extract_windows_zip_entry(&zip_path, "*deno.exe", &dest_exe).await?;
        let _ = tokio::fs::remove_file(&zip_path).await;
    }

    Ok(get_video_tools_status(settings))
}

async fn download_binary_to(client: &Client, url: &str, dest: &Path) -> Result<()> {
    let resp = client.get(url).send().await?;
    if !resp.status().is_success() {
        let status = resp.status();
        return Err(CoreError::HttpStatus {
            status: status.as_u16(),
            message: format!("Failed to download tool from {url}: {status}"),
            retry_after: None,
            classification: crate::error::classify_http_status(status),
        });
    }
    let tmp = dest.with_extension("download.tmp");
    let mut file = tokio::fs::File::create(&tmp).await?;
    let mut stream = resp;
    while let Some(chunk) = stream.chunk().await? {
        file.write_all(&chunk).await?;
    }
    file.flush().await?;
    drop(file);
    if dest.exists() {
        let _ = tokio::fs::remove_file(dest).await;
    }
    tokio::fs::rename(&tmp, dest).await?;
    Ok(())
}
