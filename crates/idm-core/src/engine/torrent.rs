use crate::engine::probe::build_header_map;
use crate::error::{CoreError, Result};
use crate::models::{infer_category, resolve_dest_dir, AppSettings, Category, ProbePreview};
use librqbit::api::{Api, TorrentIdOrHash};
use librqbit::limits::LimitsConfig;
use librqbit::{
    AddTorrent, AddTorrentOptions, AddTorrentResponse, DhtSessionConfig, ListenerMode,
    ListenerOptions, ManagedTorrent, Session, SessionOptions,
};
use librqbit_core::hash_id::Id20;
use librqbit_core::magnet::Magnet;
use librqbit_core::torrent_metainfo::torrent_from_bytes;
use reqwest::Client;
use std::collections::HashMap;
use std::net::Ipv6Addr;
use std::num::NonZeroU32;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::{OnceCell, RwLock};
use tokio_util::sync::CancellationToken;
use url::Url;

const MAX_TORRENT_FILE_BYTES: usize = 32 * 1024 * 1024;

#[derive(Debug, Clone)]
pub struct TorrentMetadataSummary {
    pub name: String,
    pub total_size: Option<u64>,
    pub info_hash_hex: String,
    pub category: Category,
    pub file_count: usize,
}

#[derive(Debug, Clone)]
pub struct TorrentOutputPlan {
    pub info_hash: Id20,
    pub display_name: String,
    pub total_size: Option<u64>,
    pub is_directory_torrent: bool,
    pub output_folder: PathBuf,
    pub final_path: PathBuf,
}

struct InspectedTorrent {
    info_hash: Id20,
    total_size: Option<u64>,
    is_directory_torrent: bool,
    display_name: String,
    largest_file_name: Option<String>,
    file_count: usize,
}

fn inspect_torrent_metainfo(bytes: &[u8], fallback_name: Option<&str>) -> Result<InspectedTorrent> {
    let parsed = torrent_from_bytes(bytes)
        .map_err(|e| CoreError::InvalidInput(format!("Invalid .torrent metadata: {e}")))?;
    let info_hash_hex = parsed.info_hash.as_string();
    let validated = parsed
        .info
        .data
        .validate()
        .map_err(|e| CoreError::InvalidInput(format!("Invalid .torrent file info: {e}")))?;

    let is_directory_torrent = validated.info().files.is_some();
    let total_len = validated.lengths().total_length();
    let mut largest_name: Option<String> = None;
    let mut largest_len: u64 = 0;
    let mut file_count = 0usize;

    for fd in validated.iter_file_details() {
        if fd.attrs().padding {
            continue;
        }
        file_count += 1;
        if fd.len >= largest_len {
            largest_len = fd.len;
            largest_name = fd
                .filename
                .to_pathbuf()
                .file_name()
                .and_then(|n| n.to_str())
                .map(|s| s.to_string());
        }
    }

    let raw_name = validated
        .name()
        .map(|raw| raw.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| largest_name.clone())
        .or_else(|| {
            fallback_name
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| s.trim_end_matches(".torrent").to_string())
        })
        .unwrap_or_else(|| format!("torrent_{}", &info_hash_hex[..info_hash_hex.len().min(12)]));

    let display_name = crate::engine::probe::sanitize_filename(&raw_name);

    Ok(InspectedTorrent {
        info_hash: parsed.info_hash,
        total_size: (total_len > 0).then_some(total_len),
        is_directory_torrent,
        display_name,
        largest_file_name: largest_name,
        file_count: file_count.max(1),
    })
}

/// Computes the destination folder and final path for a torrent payload:
/// directory/multi-file torrents get `<dest_dir>/<torrent_name>/`; single-file torrents
/// save directly inside `<dest_dir>/<filename>`.
pub fn plan_torrent_output(
    bytes: &[u8],
    dest_dir: &Path,
    fallback_name: &str,
) -> Result<TorrentOutputPlan> {
    let inspected = inspect_torrent_metainfo(bytes, Some(fallback_name))?;
    let (output_folder, final_path) = if inspected.is_directory_torrent {
        let folder = dest_dir.join(&inspected.display_name);
        (folder.clone(), folder)
    } else {
        (dest_dir.to_path_buf(), dest_dir.join(&inspected.display_name))
    };

    Ok(TorrentOutputPlan {
        info_hash: inspected.info_hash,
        display_name: inspected.display_name,
        total_size: inspected.total_size,
        is_directory_torrent: inspected.is_directory_torrent,
        output_folder,
        final_path,
    })
}

pub fn is_magnet_url(raw_url: &str) -> bool {
    raw_url
        .trim_start()
        .to_ascii_lowercase()
        .starts_with("magnet:")
}

pub fn is_torrent_file_url(raw_url: &str) -> bool {
    let Ok(parsed) = Url::parse(raw_url.trim()) else {
        return false;
    };
    if !matches!(parsed.scheme(), "http" | "https" | "file") {
        return false;
    }
    parsed.path().to_ascii_lowercase().ends_with(".torrent")
}

pub fn is_torrent_target(raw_url: &str) -> bool {
    is_magnet_url(raw_url) || is_torrent_file_url(raw_url)
}

pub fn is_torrent_mime_or_filename(mime: Option<&str>, filename: &str) -> bool {
    if mime.is_some_and(|m| m.eq_ignore_ascii_case("application/x-bittorrent")) {
        return true;
    }
    filename.trim().to_ascii_lowercase().ends_with(".torrent")
}

pub fn local_path_from_torrent_file_url(raw_url: &str) -> Option<PathBuf> {
    let parsed = Url::parse(raw_url.trim()).ok()?;
    if parsed.scheme() != "file" {
        return None;
    }
    if !parsed.path().to_ascii_lowercase().ends_with(".torrent") {
        return None;
    }
    parsed.to_file_path().ok()
}

/// Validates and parses metadata from a `magnet:` URI without connecting to peers.
pub fn parse_magnet_summary(
    raw_url: &str,
    settings: &AppSettings,
    hint_filename: Option<&str>,
) -> Result<TorrentMetadataSummary> {
    let magnet = Magnet::parse(raw_url.trim())
        .map_err(|e| CoreError::InvalidInput(format!("Invalid magnet link: {e}")))?;

    let info_hash_hex = magnet
        .as_id20()
        .map(|h| h.as_string())
        .or_else(|| magnet.as_id32().map(|h| h.as_string()))
        .ok_or_else(|| CoreError::InvalidInput("Magnet link is missing btih infohash".into()))?;

    let parsed = Url::parse(raw_url.trim()).ok();
    let xl_size = parsed.as_ref().and_then(|u| {
        u.query_pairs()
            .find(|(k, _)| k == "xl")
            .and_then(|(_, v)| v.parse::<u64>().ok())
            .filter(|&s| s > 0)
    });

    let display_name = magnet
        .name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(crate::engine::probe::sanitize_filename)
        .or_else(|| {
            hint_filename
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(crate::engine::probe::sanitize_filename)
        })
        .unwrap_or_else(|| format!("torrent_{}", &info_hash_hex[..info_hash_hex.len().min(12)]));

    let category = infer_category(&display_name, None, &settings.category_extensions);

    Ok(TorrentMetadataSummary {
        name: display_name,
        total_size: xl_size,
        info_hash_hex,
        category,
        file_count: 1,
    })
}

/// Parses bencoded `.torrent` metainfo bytes into name, total size, infohash, and category.
pub fn parse_torrent_bytes_summary(
    bytes: &[u8],
    settings: &AppSettings,
    hint_filename: Option<&str>,
) -> Result<TorrentMetadataSummary> {
    let inspected = inspect_torrent_metainfo(bytes, hint_filename)?;
    let cat_probe_name = inspected
        .largest_file_name
        .as_deref()
        .unwrap_or(&inspected.display_name);
    let category = infer_category(cat_probe_name, None, &settings.category_extensions);

    Ok(TorrentMetadataSummary {
        name: inspected.display_name,
        total_size: inspected.total_size,
        info_hash_hex: inspected.info_hash.as_string(),
        category,
        file_count: inspected.file_count,
    })
}

async fn fetch_torrent_bytes(
    raw_url: &str,
    client: &Client,
    headers: Option<&HashMap<String, String>>,
) -> Result<Vec<u8>> {
    if let Some(local_path) = local_path_from_torrent_file_url(raw_url) {
        let bytes = tokio::fs::read(&local_path).await?;
        if bytes.len() > MAX_TORRENT_FILE_BYTES {
            return Err(CoreError::InvalidInput(".torrent file exceeds 32 MiB limit".into()));
        }
        return Ok(bytes);
    }

    let resp = client
        .get(raw_url)
        .headers(build_header_map(headers))
        .send()
        .await?;
    if !resp.status().is_success() {
        return Err(CoreError::InvalidInput(format!(
            "Failed to download .torrent file: HTTP {}",
            resp.status()
        )));
    }
    let bytes = resp.bytes().await?;
    if bytes.len() > MAX_TORRENT_FILE_BYTES {
        return Err(CoreError::InvalidInput(".torrent response exceeds 32 MiB limit".into()));
    }
    Ok(bytes.to_vec())
}

pub async fn probe_torrent_preview(
    raw_url: &str,
    client: &Client,
    headers: Option<&HashMap<String, String>>,
    hint_filename: Option<&str>,
    settings: &AppSettings,
) -> Result<ProbePreview> {
    let summary = if is_magnet_url(raw_url) {
        parse_magnet_summary(raw_url, settings, hint_filename)?
    } else {
        let bytes = fetch_torrent_bytes(raw_url, client, headers).await?;
        parse_torrent_bytes_summary(&bytes, settings, hint_filename)?
    };

    let suggested_dest_dir = resolve_dest_dir(settings, summary.category, None);
    Ok(ProbePreview {
        final_url: raw_url.to_string(),
        filename: summary.name,
        mime_type: Some("application/x-bittorrent".to_string()),
        total_size: summary.total_size,
        supports_ranges: true,
        category: summary.category,
        suggested_dest_dir,
        is_hls: false,
        is_video_page: false,
        video_tools_ready: true,
        hls_variants: Vec::new(),
    })
}

fn to_nonzero_u32(limit_bps: Option<u64>) -> Option<NonZeroU32> {
    limit_bps
        .filter(|&v| v > 0)
        .and_then(|v| NonZeroU32::new(v.min(u32::MAX as u64) as u32))
}

/// Manages an embedded lazy-initialized `librqbit::Session` for `magnet:` and `.torrent` tasks.
pub struct TorrentEngine {
    session: OnceCell<Arc<Session>>,
    handles: RwLock<HashMap<String, Arc<ManagedTorrent>>>,
}

impl Default for TorrentEngine {
    fn default() -> Self {
        Self::new()
    }
}

impl TorrentEngine {
    pub fn new() -> Self {
        Self {
            session: OnceCell::new(),
            handles: RwLock::new(HashMap::new()),
        }
    }

    pub async fn get_or_init_session(&self, settings: &AppSettings) -> Result<Arc<Session>> {
        let global_limit = if settings.speed_limiter_enabled && settings.speed_limiter_bps > 0 {
            Some(settings.speed_limiter_bps)
        } else {
            settings.global_speed_limit_bps
        };

        let sess = self
            .session
            .get_or_try_init(|| async {
                // Purge any legacy librqbit JSON session directory so deleted/completed torrents
                // are never silently resurrected onto disk by librqbit on startup.
                let legacy_session_root = PathBuf::from(&settings.temp_dir).join("_torrent_session");
                if legacy_session_root.exists() {
                    let _ = tokio::fs::remove_dir_all(&legacy_session_root).await;
                }
                let default_out = PathBuf::from(&settings.default_download_dir);
                tokio::fs::create_dir_all(&default_out).await?;

                let opts = SessionOptions {
                    dht: Some(DhtSessionConfig {
                        persistence: None,
                        ..Default::default()
                    }),
                    fastresume: false,
                    persistence: None,
                    listen: Some(ListenerOptions {
                        mode: ListenerMode::TcpAndUtp,
                        listen_addr: (Ipv6Addr::UNSPECIFIED, 0).into(),
                        enable_upnp_port_forwarding: true,
                        ..Default::default()
                    }),
                    peer_limit: Some(
                        ((settings.default_connections as usize).saturating_mul(10)).clamp(128, 256),
                    ),
                    concurrent_init_limit: Some(5),
                    ratelimits: LimitsConfig {
                        download_bps: to_nonzero_u32(global_limit),
                        upload_bps: None,
                    },
                    ..Default::default()
                };

                Session::new_with_opts(default_out, opts)
                    .await
                    .map_err(|e| CoreError::Internal(format!("Failed to start torrent engine: {e}")))
            })
            .await?;

        Ok(sess.clone())
    }

    pub async fn set_global_limit_bps(&self, limit_bps: Option<u64>) {
        if let Some(sess) = self.session.get() {
            sess.ratelimits.set_download_bps(to_nonzero_u32(limit_bps));
        }
    }

    pub async fn delete_torrent(&self, download_id: &str, raw_url: &str, delete_files: bool) {
        let mut target_hash: Option<Id20> = {
            let mut guard = self.handles.write().await;
            guard.remove(download_id).map(|h| h.info_hash())
        };
        if target_hash.is_none() && is_magnet_url(raw_url) {
            if let Ok(m) = Magnet::parse(raw_url.trim()) {
                target_hash = m.as_id20();
            }
        }
        if let (Some(sess), Some(ih)) = (self.session.get(), target_hash) {
            let _ = sess.delete(TorrentIdOrHash::Hash(ih), delete_files).await;
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn download_torrent<F, Fut>(
        &self,
        download_id: &str,
        raw_url: &str,
        headers: Option<&HashMap<String, String>>,
        dest_dir: &Path,
        fallback_name: &str,
        speed_limit_bps: Option<u64>,
        client: &Client,
        settings: &AppSettings,
        downloaded_counter: Arc<AtomicU64>,
        total_size_slot: Arc<Mutex<Option<u64>>>,
        speed_bps_slot: &AtomicU64,
        active_peers_slot: &AtomicU32,
        cancel: CancellationToken,
        mut on_metadata_resolved: F,
    ) -> Result<(String, PathBuf, u64)>
    where
        F: FnMut(String, Option<u64>) -> Fut,
        Fut: std::future::Future<Output = ()>,
    {
        tokio::fs::create_dir_all(dest_dir).await?;
        let session = self.get_or_init_session(settings).await?;

        let api = Api::new(session.clone(), None);
        let existing_for_task = self.handles.read().await.get(download_id).cloned();
        let (handle, resolved_display_name, resolved_final_path, mut metadata_reported): (
            Arc<ManagedTorrent>,
            Option<String>,
            Option<PathBuf>,
            bool,
        ) = if let Some(existing) = existing_for_task {
            let existing_out = api
                .api_torrent_details(TorrentIdOrHash::Hash(existing.info_hash()))
                .ok()
                .map(|d| PathBuf::from(d.output_folder))
                .unwrap_or_else(|| dest_dir.to_path_buf());
            tokio::fs::create_dir_all(&existing_out).await?;
            if existing.is_paused() {
                session
                    .unpause(&existing)
                    .await
                    .map_err(|e| CoreError::Internal(format!("Failed to resume torrent: {e}")))?;
            }
            let name = existing
                .name()
                .map(|n| crate::engine::probe::sanitize_filename(&n))
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| fallback_name.to_string());
            let final_path = if existing_out != dest_dir {
                existing_out
            } else {
                dest_dir.join(&name)
            };
            (existing, Some(name), Some(final_path), true)
        } else {
            let cached_magnet_bytes = if is_magnet_url(raw_url) {
                Magnet::parse(raw_url.trim())
                    .ok()
                    .and_then(|m| m.as_id20())
                    .and_then(|ih| session.get(TorrentIdOrHash::Hash(ih)))
                    .and_then(|t| {
                        t.metadata
                            .load()
                            .as_ref()
                            .map(|meta| meta.torrent_bytes.to_vec())
                    })
            } else {
                None
            };

            let (torrent_bytes, seen_peers) = if let Some(cached) = cached_magnet_bytes {
                (cached, None)
            } else if is_magnet_url(raw_url) {
                let list_opts = AddTorrentOptions {
                    list_only: true,
                    overwrite: true,
                    ..Default::default()
                };
                let list_resp = tokio::select! {
                    _ = cancel.cancelled() => return Err(CoreError::Cancelled),
                    res = session.add_torrent(AddTorrent::from_url(raw_url.trim()), Some(list_opts)) => {
                        res.map_err(|e| CoreError::Internal(format!("Failed to resolve magnet metadata: {e}")))?
                    }
                };
                let AddTorrentResponse::ListOnly(list_data) = list_resp else {
                    return Err(CoreError::Internal(
                        "Unexpected response while resolving magnet metadata".into(),
                    ));
                };
                (list_data.torrent_bytes.to_vec(), Some(list_data.seen_peers))
            } else {
                (fetch_torrent_bytes(raw_url, client, headers).await?, None)
            };

            let plan = plan_torrent_output(&torrent_bytes, dest_dir, fallback_name)?;
            tokio::fs::create_dir_all(&plan.output_folder).await?;

            if let Some(sz) = plan.total_size {
                if let Ok(mut guard) = total_size_slot.lock() {
                    *guard = Some(sz);
                }
            }
            on_metadata_resolved(plan.display_name.clone(), plan.total_size).await;

            // If an older session entry for the same infohash points to a different folder
            // (e.g. from before multi-file subfolders were enforced) and is idle, replace it.
            let stale_same_hash = api
                .api_torrent_details(TorrentIdOrHash::Hash(plan.info_hash))
                .ok()
                .map(|d| PathBuf::from(d.output_folder));
            if let Some(old_folder) = stale_same_hash {
                if old_folder != plan.output_folder {
                    let used_elsewhere = self
                        .handles
                        .read()
                        .await
                        .iter()
                        .any(|(k, h)| k != download_id && h.info_hash() == plan.info_hash);
                    if !used_elsewhere {
                        let _ = session
                            .delete(TorrentIdOrHash::Hash(plan.info_hash), false)
                            .await;
                    }
                }
            }

            let opts = AddTorrentOptions {
                paused: false,
                overwrite: true,
                output_folder: Some(plan.output_folder.to_string_lossy().to_string()),
                initial_peers: seen_peers,
                ratelimits: LimitsConfig {
                    download_bps: to_nonzero_u32(speed_limit_bps),
                    upload_bps: None,
                },
                ..Default::default()
            };

            let resp = session
                .add_torrent(AddTorrent::from_bytes(torrent_bytes), Some(opts))
                .await
                .map_err(|e| CoreError::Internal(format!("Failed to add torrent: {e}")))?;

            let handle = match resp {
                AddTorrentResponse::Added(_, h) | AddTorrentResponse::AlreadyManaged(_, h) => h,
                AddTorrentResponse::ListOnly(_) => {
                    return Err(CoreError::Internal(
                        "Unexpected list-only torrent response".into(),
                    ));
                }
            };

            if handle.is_paused() {
                session
                    .unpause(&handle)
                    .await
                    .map_err(|e| CoreError::Internal(format!("Failed to resume torrent: {e}")))?;
            }

            (
                handle,
                Some(plan.display_name),
                Some(plan.final_path),
                true,
            )
        };

        self.handles
            .write()
            .await
            .insert(download_id.to_string(), handle.clone());

        let mut poll = tokio::time::interval(Duration::from_millis(250));

        let wait_fut = handle.wait_until_completed();
        tokio::pin!(wait_fut);

        loop {
            tokio::select! {
                _ = cancel.cancelled() => {
                    let _ = session.pause(&handle).await;
                    active_peers_slot.store(0, Ordering::Relaxed);
                    speed_bps_slot.store(0, Ordering::Relaxed);
                    return Err(CoreError::Cancelled);
                }
                res = &mut wait_fut => {
                    if let Err(err) = res {
                        let _ = session.pause(&handle).await;
                        return Err(CoreError::Internal(format!("Torrent download failed: {err}")));
                    }
                    break;
                }
                _ = poll.tick() => {
                    let stats = handle.stats();
                    if let Some(err_msg) = stats.error {
                        let _ = session.pause(&handle).await;
                        return Err(CoreError::Internal(err_msg));
                    }
                    if stats.total_bytes > 0 {
                        if let Ok(mut guard) = total_size_slot.lock() {
                            *guard = Some(stats.total_bytes);
                        }
                    }
                    downloaded_counter.store(stats.progress_bytes, Ordering::Release);

                    if let Some(live) = stats.live.as_ref() {
                        speed_bps_slot.store(live.download_speed.as_bytes(), Ordering::Relaxed);
                        active_peers_slot.store(
                            live.snapshot.peer_stats.live.max(1),
                            Ordering::Relaxed,
                        );
                    }

                    if !metadata_reported && stats.total_bytes > 0 {
                        if let Some(resolved_name) = handle.name() {
                            let clean = crate::engine::probe::sanitize_filename(&resolved_name);
                            on_metadata_resolved(clean, Some(stats.total_bytes)).await;
                            metadata_reported = true;
                        }
                    }
                }
            }
        }

        let stats = handle.stats();
        let final_name = resolved_display_name
            .or_else(|| {
                handle
                    .name()
                    .map(|n| crate::engine::probe::sanitize_filename(&n))
                    .filter(|s| !s.is_empty())
            })
            .unwrap_or_else(|| fallback_name.to_string());
        let total_bytes = stats.total_bytes.max(stats.progress_bytes);
        downloaded_counter.store(total_bytes, Ordering::Release);
        active_peers_slot.store(0, Ordering::Relaxed);
        speed_bps_slot.store(0, Ordering::Relaxed);

        // Remove completed torrent from librqbit session (keeping downloaded files intact)
        // so file handles are released and the torrent can never re-create deleted folders.
        let completed_hash = handle.info_hash();
        self.handles.write().await.remove(download_id);
        let _ = session
            .delete(TorrentIdOrHash::Hash(completed_hash), false)
            .await;

        let resolved_path = resolved_final_path.unwrap_or_else(|| dest_dir.join(&final_name));

        Ok((final_name, resolved_path, total_bytes))
    }
}
