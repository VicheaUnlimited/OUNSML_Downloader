use crate::engine::av::scan_file_with_antivirus;
use crate::engine::dash::{download_dash_stream, is_dash_url_or_mime, probe_dash_variants_from_url};
use crate::engine::ftp::download_ftp_file;
use crate::engine::hls::{download_hls_stream, is_hls_url_or_mime, probe_hls_variants_from_url};
use crate::engine::merger::{merge_and_verify_segments, resolve_destination_path};
use crate::engine::probe::probe_url;
use crate::engine::retry::RetryPolicy;
use crate::engine::splitter::{try_split_largest_segment, LiveSegment};
use crate::engine::throttle::{HierarchicalThrottler, TokenBucket};
use crate::engine::torrent::{
    is_magnet_url, is_torrent_mime_or_filename, is_torrent_target, local_path_from_torrent_file_url,
    parse_magnet_summary, probe_torrent_preview, TorrentEngine,
};
use crate::engine::updater::check_for_updates as check_updates_impl;
use crate::engine::video_site::{
    download_video_site, get_video_tools_status as get_tools_status_impl,
    install_video_tools as install_tools_impl, is_video_page_url, probe_video_site,
    resolve_ffmpeg_binary,
};
use crate::engine::worker::{run_segment_worker, WorkerContext};
use crate::engine::zip_preview::{download_zip_entry as extract_zip_entry_impl, preview_remote_zip as preview_zip_impl};
use crate::error::{CoreError, Result};
use crate::ipc::ef2::{export_ef2 as build_ef2_text, parse_ef2_or_txt};
use crate::ipc::protocol::write_extension_sync_file;
use crate::models::{
    infer_category, infer_custom_category, resolve_dest_dir, resolve_dest_dir_for_task,
    AddDownloadRequest, AppSettings, BatchCheckItem, Category, DownloadDetail, DownloadStatus,
    DownloadTask, DuplicateCheckResult, EngineEvent, FileCollisionPolicy, GrabbedLink,
    GrabberProject, ProbePreview, ProgressSnapshot, ProxyConfig, ProxyMode, ProxyProtocol,
    SegmentProgress, SegmentStatus, SiteLogin, UpdateCheckResult, VideoToolsStatus,
    ZipEntryPreview,
};
use crate::storage::sqlite::{NewSegment, SqliteStore};
use base64::Engine as _;
use chrono::Utc;
use reqwest::{Client, Proxy};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::sync::{broadcast, Notify, RwLock};
use tokio::task::JoinSet;
use tokio_util::sync::CancellationToken;
use url::Url;
use uuid::Uuid;

struct ActiveTaskHandle {
    cancel_token: CancellationToken,
    per_download_throttle: Arc<TokenBucket>,
    segments_lock: Arc<tokio::sync::Mutex<Vec<Arc<LiveSegment>>>>,
    stream_downloaded_bytes: Arc<AtomicU64>,
    stream_active_connections: Arc<AtomicU32>,
    stream_speed_override: Arc<AtomicU64>,
    status: Arc<Mutex<DownloadStatus>>,
    total_size: Arc<Mutex<Option<u64>>>,
    merged_bytes: Arc<AtomicU64>,
    actual_checksum: Arc<Mutex<Option<String>>>,
    error_message: Arc<Mutex<Option<String>>>,
    last_speed_bps: AtomicU64,
    last_sample_bytes: AtomicU64,
    last_sample_instant: Mutex<Instant>,
    finished_notify: Arc<Notify>,
}

pub struct DownloadManager {
    store: SqliteStore,
    client: Arc<RwLock<Client>>,
    http1_client: Arc<RwLock<Client>>,
    global_throttle: Arc<TokenBucket>,
    torrent_engine: Arc<TorrentEngine>,
    active_tasks: Arc<RwLock<HashMap<String, Arc<ActiveTaskHandle>>>>,
    settings: Arc<RwLock<AppSettings>>,
    event_tx: broadcast::Sender<EngineEvent>,
    shutdown_token: CancellationToken,
}

fn configure_client_builder(proxy_cfg: &ProxyConfig) -> Result<reqwest::ClientBuilder> {
    let mut builder = Client::builder()
        .pool_max_idle_per_host(64)
        .pool_idle_timeout(Duration::from_secs(90))
        .connect_timeout(Duration::from_secs(15))
        .read_timeout(Duration::from_secs(25))
        .tcp_nodelay(true)
        .tcp_keepalive(Duration::from_secs(30))
        .redirect(reqwest::redirect::Policy::limited(10));

    match proxy_cfg.mode {
        ProxyMode::System => {}
        ProxyMode::None => {
            builder = builder.no_proxy();
        }
        ProxyMode::Manual => {
            let host = proxy_cfg.host.trim();
            if !host.is_empty() && proxy_cfg.port > 0 {
                let scheme = match proxy_cfg.protocol {
                    ProxyProtocol::Http => "http",
                    ProxyProtocol::Https => "https",
                    ProxyProtocol::Socks5 => "socks5h",
                };
                let proxy_url = format!("{scheme}://{host}:{}", proxy_cfg.port);
                let mut proxy = Proxy::all(&proxy_url)?;
                if let Some(user) = proxy_cfg.username.as_deref().filter(|u| !u.is_empty()) {
                    proxy = proxy.basic_auth(user, proxy_cfg.password.as_deref().unwrap_or(""));
                }
                if !proxy_cfg.bypass_list.is_empty() {
                    let bypass = proxy_cfg.bypass_list.join(",");
                    proxy = proxy.no_proxy(reqwest::NoProxy::from_string(&bypass));
                }
                builder = builder.proxy(proxy);
            }
        }
    }

    Ok(builder)
}

pub fn build_http_client(proxy_cfg: &ProxyConfig) -> Result<Client> {
    Ok(configure_client_builder(proxy_cfg)?
        .http2_adaptive_window(true)
        .http2_initial_stream_window_size(Some(2 * 1024 * 1024))
        .http2_initial_connection_window_size(Some(16 * 1024 * 1024))
        .build()?)
}

/// Forces HTTP/1.1 so multi-segment downloads open independent TCP connections instead of
/// sharing one multiplexed HTTP/2 socket congestion window.
pub fn build_http1_segment_client(proxy_cfg: &ProxyConfig) -> Result<Client> {
    Ok(configure_client_builder(proxy_cfg)?.http1_only().build()?)
}

fn effective_global_limit_bps(settings: &AppSettings) -> Option<u64> {
    if settings.speed_limiter_enabled && settings.speed_limiter_bps > 0 {
        Some(settings.speed_limiter_bps)
    } else {
        settings.global_speed_limit_bps.filter(|&v| v > 0)
    }
}

fn domain_capped_connections(settings: &AppSettings, raw_url: &str, requested: u32) -> u32 {
    let domain_cap = Url::parse(raw_url)
        .ok()
        .and_then(|u| u.host_str().map(str::to_ascii_lowercase))
        .and_then(|host| settings.per_domain_max_connections.get(&host).copied())
        .filter(|&v| v > 0);

    match domain_cap {
        Some(cap) => requested.min(cap).clamp(1, 32),
        None => requested.clamp(1, 32),
    }
}

impl DownloadManager {
    pub async fn new(store: SqliteStore) -> Result<Arc<Self>> {
        let settings = store.get_settings().await?;
        write_extension_sync_file(&settings);
        let global_throttle = TokenBucket::new(effective_global_limit_bps(&settings));
        let client = build_http_client(&settings.proxy)?;
        let http1_client = build_http1_segment_client(&settings.proxy)?;

        let (event_tx, _) = broadcast::channel(512);
        let shutdown_token = CancellationToken::new();

        let manager = Arc::new(Self {
            store: store.clone(),
            client: Arc::new(RwLock::new(client)),
            http1_client: Arc::new(RwLock::new(http1_client)),
            global_throttle,
            torrent_engine: Arc::new(TorrentEngine::new()),
            active_tasks: Arc::new(RwLock::new(HashMap::new())),
            settings: Arc::new(RwLock::new(settings.clone())),
            event_tx,
            shutdown_token,
        });

        let auto_resume_ids = store
            .reconcile_on_startup(settings.auto_resume_on_startup)
            .await?;

        Self::spawn_progress_and_checkpoint_loop(manager.clone());

        for id in auto_resume_ids {
            let mgr = manager.clone();
            tokio::spawn(async move {
                let _ = mgr.start_download(&id).await;
            });
        }

        Ok(manager)
    }

    pub fn store(&self) -> &SqliteStore {
        &self.store
    }

    pub fn subscribe(&self) -> broadcast::Receiver<EngineEvent> {
        self.event_tx.subscribe()
    }

    pub async fn http_client(&self) -> Client {
        self.client.read().await.clone()
    }

    pub async fn http1_client(&self) -> Client {
        self.http1_client.read().await.clone()
    }

    pub async fn get_settings(&self) -> AppSettings {
        self.settings.read().await.clone()
    }

    pub async fn update_settings(&self, new_settings: AppSettings) -> Result<()> {
        let new_client = build_http_client(&new_settings.proxy)?;
        let new_http1_client = build_http1_segment_client(&new_settings.proxy)?;
        let global_bps = effective_global_limit_bps(&new_settings);
        self.global_throttle.set_limit(global_bps);
        self.torrent_engine.set_global_limit_bps(global_bps).await;
        self.store.save_settings(new_settings.clone()).await?;
        write_extension_sync_file(&new_settings);
        {
            let mut c_guard = self.client.write().await;
            *c_guard = new_client;
        }
        {
            let mut h1_guard = self.http1_client.write().await;
            *h1_guard = new_http1_client;
        }
        let mut guard = self.settings.write().await;
        *guard = new_settings;
        Ok(())
    }

    pub async fn set_global_speed_limit(&self, limit_bps: Option<u64>) -> Result<()> {
        let mut settings = self.get_settings().await;
        settings.global_speed_limit_bps = limit_bps.filter(|&v| v > 0);
        self.update_settings(settings).await
    }

    pub async fn set_download_speed_limit(&self, id: &str, limit_bps: Option<u64>) -> Result<()> {
        let normalized = limit_bps.filter(|&v| v > 0);
        if let Some(handle) = self.active_tasks.read().await.get(id) {
            handle.per_download_throttle.set_limit(normalized);
        }
        self.store
            .update_download_speed_limit(id.to_string(), normalized)
            .await?;
        if let Some(task) = self.store.get_download(id.to_string()).await? {
            let _ = self.event_tx.send(EngineEvent::TaskUpdated { task });
        }
        Ok(())
    }

    pub async fn list_downloads(&self) -> Result<Vec<DownloadTask>> {
        self.store.list_downloads().await
    }

    pub async fn get_download_detail(&self, id: &str) -> Result<DownloadDetail> {
        let task = self
            .store
            .get_download(id.to_string())
            .await?
            .ok_or_else(|| CoreError::NotFound(id.to_string()))?;
        let segments = self.store.list_segments(id.to_string()).await?;
        Ok(DownloadDetail { task, segments })
    }

    pub async fn toggle_speed_limiter(
        &self,
        enabled: bool,
        limit_bps: Option<u64>,
    ) -> Result<AppSettings> {
        let mut settings = self.get_settings().await;
        settings.speed_limiter_enabled = enabled;
        if let Some(bps) = limit_bps.filter(|&v| v > 0) {
            settings.speed_limiter_bps = bps;
        }
        self.update_settings(settings.clone()).await?;
        Ok(settings)
    }

    pub async fn list_site_logins(&self) -> Result<Vec<SiteLogin>> {
        self.store.list_site_logins().await
    }

    pub async fn upsert_site_login(&self, login: SiteLogin) -> Result<SiteLogin> {
        self.store.upsert_site_login(login).await
    }

    pub async fn delete_site_login(&self, id: &str) -> Result<()> {
        self.store.delete_site_login(id.to_string()).await
    }

    pub async fn submit_site_login_and_resume(
        self: &Arc<Self>,
        download_id: &str,
        username: String,
        password: String,
        save_for_site: bool,
    ) -> Result<()> {
        let task = self
            .store
            .get_download(download_id.to_string())
            .await?
            .ok_or_else(|| CoreError::NotFound(download_id.to_string()))?;

        if save_for_site {
            if let Some(host) = Url::parse(&task.url)
                .ok()
                .and_then(|u| u.host_str().map(str::to_string))
            {
                let _ = self
                    .store
                    .upsert_site_login(SiteLogin {
                        id: String::new(),
                        host,
                        username: username.clone(),
                        password: password.clone(),
                        path_prefix: None,
                        created_at: Utc::now().timestamp(),
                    })
                    .await;
            }
        }

        let mut headers = task.headers.clone().unwrap_or_default();
        let token = base64::engine::general_purpose::STANDARD.encode(format!("{username}:{password}"));
        headers.retain(|k, _| !k.eq_ignore_ascii_case("authorization"));
        headers.insert("Authorization".to_string(), format!("Basic {token}"));
        self.store
            .update_download_headers(download_id.to_string(), headers)
            .await?;

        self.start_download(download_id).await
    }

    pub async fn redownload_task(self: &Arc<Self>, id: &str) -> Result<()> {
        self.pause_download(id).await?;
        if let Some(task) = self.store.get_download(id.to_string()).await? {
            if is_torrent_target(&task.url)
                || task.mime_type.as_deref() == Some("application/x-bittorrent")
            {
                self.torrent_engine
                    .delete_torrent(&task.id, &task.url, false)
                    .await;
            }
            let temp_folder = PathBuf::from(&task.temp_dir).join(&task.id);
            let _ = tokio::fs::remove_dir_all(temp_folder).await;
        }
        self.store
            .reset_download_for_redownload(id.to_string())
            .await?;
        self.emit_task_update(id).await;
        self.start_download(id).await
    }

    pub async fn move_queue_item(&self, id: &str, delta: i32) -> Result<()> {
        self.store
            .move_download_queue_order(id.to_string(), delta)
            .await?;
        self.emit_task_update(id).await;
        Ok(())
    }

    pub async fn move_download_to_queue(&self, id: &str, queue_id: &str) -> Result<()> {
        self.store
            .move_download_to_queue(id.to_string(), queue_id.to_string())
            .await?;
        self.emit_task_update(id).await;
        Ok(())
    }

    pub async fn delete_completed_downloads(&self) -> Result<Vec<String>> {
        let removed_ids = self.store.delete_completed_downloads().await?;
        for id in &removed_ids {
            self.torrent_engine.delete_torrent(id, "", false).await;
            let _ = self
                .event_tx
                .send(EngineEvent::TaskRemoved {
                    download_id: id.clone(),
                });
        }
        Ok(removed_ids)
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn update_download_properties(
        &self,
        id: &str,
        url: String,
        filename: String,
        dest_dir: String,
        category: Category,
        custom_category: Option<String>,
        max_connections: u32,
        description: Option<String>,
        mirrors: Vec<String>,
    ) -> Result<DownloadTask> {
        self.store
            .update_download_properties(
                id.to_string(),
                url,
                crate::engine::probe::sanitize_filename(&filename),
                dest_dir,
                category,
                custom_category,
                max_connections.clamp(1, 32),
                description,
                mirrors,
            )
            .await?;
        self.emit_task_update(id).await;
        self.store
            .get_download(id.to_string())
            .await?
            .ok_or_else(|| CoreError::NotFound(id.to_string()))
    }

    pub async fn append_excluded_domain(&self, domain: &str) -> Result<()> {
        let normalized = domain.trim().trim_start_matches('.').to_ascii_lowercase();
        if normalized.is_empty() {
            return Ok(());
        }
        let mut settings = self.get_settings().await;
        if !settings
            .excluded_domains
            .iter()
            .any(|d| d.eq_ignore_ascii_case(&normalized))
        {
            settings.excluded_domains.push(normalized);
            self.update_settings(settings).await?;
        }
        Ok(())
    }

    pub async fn check_duplicate_or_exists(
        &self,
        url: &str,
        filename: Option<&str>,
        dest_dir: Option<&str>,
        category: Option<Category>,
        custom_category: Option<&str>,
    ) -> Result<DuplicateCheckResult> {
        let settings = self.get_settings().await;
        let existing_url_task = self
            .store
            .find_existing_by_url(url.trim().to_string())
            .await?;
        let clean_name = filename
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(crate::engine::probe::sanitize_filename)
            .unwrap_or_else(|| "download.bin".to_string());
        let cat = category.unwrap_or_else(|| {
            infer_category(&clean_name, None, &settings.category_extensions)
        });
        let dir_str = resolve_dest_dir_for_task(&settings, cat, custom_category, dest_dir);
        let target_path = Path::new(&dir_str).join(&clean_name);
        let disk_file_exists = target_path.exists();
        let (auto_renamed_filename, _) = resolve_destination_path(
            Path::new(&dir_str),
            &clean_name,
            FileCollisionPolicy::AutoRename,
        );
        Ok(DuplicateCheckResult {
            existing_url_task,
            disk_file_exists,
            target_path: target_path.to_string_lossy().to_string(),
            auto_renamed_filename,
        })
    }

    pub async fn batch_check_urls(&self, urls: Vec<String>) -> Vec<BatchCheckItem> {
        let client = self.http_client().await;
        let sem = Arc::new(tokio::sync::Semaphore::new(8));
        let mut join_set = tokio::task::JoinSet::new();

        for (idx, raw_url) in urls.into_iter().take(200).enumerate() {
            let sem_c = sem.clone();
            let cli_c = client.clone();
            join_set.spawn(async move {
                let Ok(_permit) = sem_c.acquire_owned().await else {
                    return (
                        idx,
                        BatchCheckItem {
                            url: raw_url,
                            reachable: false,
                            filename: String::new(),
                            total_size: None,
                            supports_ranges: false,
                            error: Some("Cancelled".into()),
                        },
                    );
                };
                match tokio::time::timeout(
                    Duration::from_secs(6),
                    probe_url(&cli_c, &raw_url, None, None),
                )
                .await
                {
                    Ok(Ok(meta)) => (
                        idx,
                        BatchCheckItem {
                            url: raw_url,
                            reachable: true,
                            filename: meta.filename,
                            total_size: meta.total_size,
                            supports_ranges: meta.supports_ranges,
                            error: None,
                        },
                    ),
                    Ok(Err(e)) => (
                        idx,
                        BatchCheckItem {
                            url: raw_url,
                            reachable: false,
                            filename: String::new(),
                            total_size: None,
                            supports_ranges: false,
                            error: Some(e.to_string()),
                        },
                    ),
                    Err(_) => (
                        idx,
                        BatchCheckItem {
                            url: raw_url,
                            reachable: false,
                            filename: String::new(),
                            total_size: None,
                            supports_ranges: false,
                            error: Some("Timeout".into()),
                        },
                    ),
                }
            });
        }

        let mut indexed = Vec::new();
        while let Some(res) = join_set.join_next().await {
            if let Ok(item) = res {
                indexed.push(item);
            }
        }
        indexed.sort_by_key(|(idx, _)| *idx);
        indexed.into_iter().map(|(_, item)| item).collect()
    }

    pub async fn preview_remote_zip(
        &self,
        url: &str,
        headers: Option<&HashMap<String, String>>,
    ) -> Result<Vec<ZipEntryPreview>> {
        let client = self.http_client().await;
        let eff = self
            .resolve_effective_headers(url, headers.cloned())
            .await;
        preview_zip_impl(&client, url, eff.as_ref()).await
    }

    pub async fn download_single_zip_entry(
        &self,
        url: &str,
        headers: Option<&HashMap<String, String>>,
        entry: ZipEntryPreview,
        dest_dir: Option<&str>,
    ) -> Result<DownloadTask> {
        let settings = self.get_settings().await;
        let client = self.http_client().await;
        let eff = self
            .resolve_effective_headers(url, headers.cloned())
            .await;
        let provisional_name = entry
            .filename
            .rsplit(['/', '\\'])
            .find(|s| !s.is_empty())
            .unwrap_or("extracted_file.bin");
        let cat = infer_category(provisional_name, None, &settings.category_extensions);
        let custom_cat = infer_custom_category(provisional_name, &settings).map(|c| c.id);
        let resolved_dir =
            resolve_dest_dir_for_task(&settings, cat, custom_cat.as_deref(), dest_dir);

        let (final_filename, _saved_path, total_bytes) = extract_zip_entry_impl(
            &client,
            url,
            eff.as_ref(),
            &entry,
            Path::new(&resolved_dir),
            settings.file_collision_policy,
        )
        .await?;

        let now = Utc::now().timestamp();
        let id = Uuid::new_v4().to_string();
        let task = DownloadTask {
            id: id.clone(),
            url: format!("{url}#{}", entry.filename),
            final_url: Some(url.to_string()),
            filename: final_filename,
            dest_dir: resolved_dir,
            temp_dir: settings.temp_dir.clone(),
            category: cat,
            mime_type: None,
            total_size: Some(total_bytes),
            downloaded_bytes: total_bytes,
            supports_ranges: true,
            etag: None,
            last_modified: None,
            headers: None,
            incognito: false,
            expected_checksum_algo: None,
            expected_checksum_hex: None,
            actual_checksum_hex: None,
            status: DownloadStatus::Completed,
            error_message: None,
            max_connections: 1,
            speed_limit_bps: None,
            retry_count: 0,
            queue_id: Some("default".to_string()),
            created_at: now,
            last_try_at: now,
            completed_at: Some(now),
            mirrors: Vec::new(),
            description: Some(format!("Extracted from ZIP: {}", entry.filename)),
            queue_order: 0,
            on_complete_open_file: false,
            on_complete_open_folder: false,
            av_status: None,
            video_format: None,
            custom_category: custom_cat,
        };

        self.store.insert_download(task.clone()).await?;
        let _ = self
            .event_tx
            .send(EngineEvent::TaskAdded { task: task.clone() });
        Ok(task)
    }

    pub async fn list_grabber_projects(&self) -> Result<Vec<GrabberProject>> {
        self.store.list_grabber_projects().await
    }

    pub async fn upsert_grabber_project(&self, project: GrabberProject) -> Result<GrabberProject> {
        self.store.upsert_grabber_project(project).await
    }

    pub async fn delete_grabber_project(&self, id: &str) -> Result<()> {
        self.store.delete_grabber_project(id.to_string()).await
    }

    pub async fn update_download_completion_options(
        &self,
        id: &str,
        open_file: bool,
        open_folder: bool,
        description: Option<String>,
        mirrors: Option<Vec<String>>,
    ) -> Result<()> {
        self.store
            .update_download_completion_options(
                id.to_string(),
                open_file,
                open_folder,
                description,
                mirrors,
            )
            .await?;
        self.emit_task_update(id).await;
        Ok(())
    }

    pub async fn export_ef2(&self, ids: Option<Vec<String>>) -> Result<String> {
        let all = self.store.list_downloads().await?;
        let filtered: Vec<DownloadTask> = match ids {
            Some(ref id_list) if !id_list.is_empty() => all
                .into_iter()
                .filter(|t| id_list.iter().any(|id| id == &t.id))
                .collect(),
            _ => all,
        };
        Ok(build_ef2_text(&filtered))
    }

    pub async fn import_ef2(
        self: &Arc<Self>,
        content: &str,
        queue_id: Option<String>,
        start_immediately: bool,
    ) -> Result<Vec<DownloadTask>> {
        let mut reqs = parse_ef2_or_txt(content);
        let mut created = Vec::with_capacity(reqs.len());
        for req in reqs.drain(..) {
            let mut item = req;
            if let Some(qid) = &queue_id {
                item.queue_id = Some(qid.clone());
            }
            item.start_immediately = start_immediately;
            if let Ok(task) = self.add_download(item).await {
                created.push(task);
            }
        }
        Ok(created)
    }

    pub async fn add_download(self: &Arc<Self>, req: AddDownloadRequest) -> Result<DownloadTask> {
        let parsed = Url::parse(&req.url)
            .map_err(|e| CoreError::InvalidInput(format!("Invalid URL: {e}")))?;
        let is_valid_torrent_file = parsed.scheme() == "file"
            && local_path_from_torrent_file_url(&req.url).is_some();
        if !matches!(parsed.scheme(), "http" | "https" | "ftp" | "magnet") && !is_valid_torrent_file {
            return Err(CoreError::InvalidInput(format!(
                "Unsupported URL scheme '{}'",
                parsed.scheme()
            )));
        }

        let settings = self.get_settings().await;
        let now = Utc::now().timestamp();
        let id = Uuid::new_v4().to_string();

        let magnet_summary = if is_magnet_url(&req.url) {
            parse_magnet_summary(&req.url, &settings, req.filename.as_deref()).ok()
        } else {
            None
        };

        let fallback_name = req
            .filename
            .clone()
            .filter(|s| !s.trim().is_empty())
            .or_else(|| magnet_summary.as_ref().map(|m| m.name.clone()))
            .unwrap_or_else(|| {
                parsed
                    .path_segments()
                    .and_then(|mut s| s.rfind(|seg| !seg.is_empty()))
                    .map(crate::engine::probe::sanitize_filename)
                    .unwrap_or_else(|| format!("download_{now}.bin"))
            });

        let matched_custom = infer_custom_category(&fallback_name, &settings);
        let custom_category = req
            .custom_category
            .filter(|s| !s.trim().is_empty())
            .or_else(|| matched_custom.as_ref().map(|c| c.id.clone()));

        let category = req.category.unwrap_or_else(|| {
            if is_video_page_url(&req.url) {
                Category::Video
            } else if let Some(ref m) = magnet_summary {
                m.category
            } else {
                infer_category(&fallback_name, None, &settings.category_extensions)
            }
        });

        let dest_dir = resolve_dest_dir_for_task(
            &settings,
            category,
            custom_category.as_deref(),
            req.dest_dir.as_deref(),
        );

        let max_connections = domain_capped_connections(
            &settings,
            &req.url,
            req.max_connections.unwrap_or(settings.default_connections),
        );

        let task = DownloadTask {
            id: id.clone(),
            url: req.url,
            final_url: None,
            filename: fallback_name,
            dest_dir,
            temp_dir: settings.temp_dir.clone(),
            category,
            mime_type: None,
            total_size: magnet_summary.and_then(|m| m.total_size),
            downloaded_bytes: 0,
            supports_ranges: false,
            etag: None,
            last_modified: None,
            headers: req.headers,
            incognito: req.incognito,
            expected_checksum_algo: req.expected_checksum_algo,
            expected_checksum_hex: req.expected_checksum_hex.map(|s| s.trim().to_ascii_lowercase()),
            actual_checksum_hex: None,
            status: DownloadStatus::Queued,
            error_message: None,
            max_connections,
            speed_limit_bps: req.speed_limit_bps.filter(|&v| v > 0),
            retry_count: 0,
            queue_id: req.queue_id.or_else(|| Some("default".to_string())),
            created_at: now,
            last_try_at: now,
            completed_at: None,
            mirrors: req.mirrors,
            description: req.description,
            queue_order: 0,
            on_complete_open_file: req.on_complete_open_file,
            on_complete_open_folder: req.on_complete_open_folder,
            av_status: None,
            video_format: req.video_format,
            custom_category,
        };

        self.store.insert_download(task.clone()).await?;
        let _ = self
            .event_tx
            .send(EngineEvent::TaskAdded { task: task.clone() });

        if req.start_immediately {
            self.start_download(&id).await?;
        }

        Ok(self
            .store
            .get_download(id)
            .await?
            .unwrap_or(task))
    }

    pub async fn start_download(self: &Arc<Self>, id: &str) -> Result<()> {
        if self.active_tasks.read().await.contains_key(id) {
            return Ok(());
        }

        let task = self
            .store
            .get_download(id.to_string())
            .await?
            .ok_or_else(|| CoreError::NotFound(id.to_string()))?;

        if task.status == DownloadStatus::Completed {
            return Ok(());
        }

        let handle = Arc::new(ActiveTaskHandle {
            cancel_token: self.shutdown_token.child_token(),
            per_download_throttle: TokenBucket::new(task.speed_limit_bps),
            segments_lock: Arc::new(tokio::sync::Mutex::new(Vec::new())),
            stream_downloaded_bytes: Arc::new(AtomicU64::new(0)),
            stream_active_connections: Arc::new(AtomicU32::new(0)),
            stream_speed_override: Arc::new(AtomicU64::new(0)),
            status: Arc::new(Mutex::new(DownloadStatus::Probing)),
            total_size: Arc::new(Mutex::new(task.total_size)),
            merged_bytes: Arc::new(AtomicU64::new(0)),
            actual_checksum: Arc::new(Mutex::new(task.actual_checksum_hex.clone())),
            error_message: Arc::new(Mutex::new(None)),
            last_speed_bps: AtomicU64::new(0),
            last_sample_bytes: AtomicU64::new(task.downloaded_bytes),
            last_sample_instant: Mutex::new(Instant::now()),
            finished_notify: Arc::new(Notify::new()),
        });

        {
            let mut active = self.active_tasks.write().await;
            if active.contains_key(id) {
                return Ok(());
            }
            active.insert(id.to_string(), handle.clone());
        }

        let mgr = self.clone();
        let id_owned = id.to_string();
        tokio::spawn(async move {
            mgr.run_download_lifecycle(id_owned, handle).await;
        });

        Ok(())
    }

    pub async fn pause_download(&self, id: &str) -> Result<()> {
        let maybe_handle = self.active_tasks.read().await.get(id).cloned();
        if let Some(handle) = maybe_handle {
            handle.cancel_token.cancel();
            let _ = tokio::time::timeout(Duration::from_secs(5), handle.finished_notify.notified())
                .await;
        } else if let Some(task) = self.store.get_download(id.to_string()).await? {
            if !matches!(
                task.status,
                DownloadStatus::Completed | DownloadStatus::Cancelled
            ) {
                self.store
                    .update_download_status(id.to_string(), DownloadStatus::Paused, None)
                    .await?;
                if let Some(updated) = self.store.get_download(id.to_string()).await? {
                    let _ = self
                        .event_tx
                        .send(EngineEvent::TaskUpdated { task: updated });
                }
            }
        }
        Ok(())
    }

    pub async fn stop_all(&self) -> Result<()> {
        let handles: Vec<Arc<ActiveTaskHandle>> =
            self.active_tasks.read().await.values().cloned().collect();
        for h in &handles {
            h.cancel_token.cancel();
        }
        for h in handles {
            let _ =
                tokio::time::timeout(Duration::from_secs(5), h.finished_notify.notified()).await;
        }
        Ok(())
    }

    pub async fn delete_downloads(
        &self,
        ids: Vec<String>,
        delete_files_on_disk: bool,
    ) -> Result<()> {
        for id in &ids {
            let _ = self.pause_download(id).await;
        }

        let mut cleanup_targets = Vec::new();
        for id in &ids {
            if let Some(task) = self.store.get_download(id.clone()).await? {
                cleanup_targets.push(task);
            }
        }

        self.store.delete_downloads(ids.clone()).await?;

        for task in cleanup_targets {
            if is_torrent_target(&task.url)
                || task.mime_type.as_deref() == Some("application/x-bittorrent")
            {
                self.torrent_engine
                    .delete_torrent(&task.id, &task.url, delete_files_on_disk)
                    .await;
            }
            let temp_folder = PathBuf::from(&task.temp_dir).join(&task.id);
            let _ = tokio::fs::remove_dir_all(temp_folder).await;
            if delete_files_on_disk {
                let final_file = PathBuf::from(&task.dest_dir).join(&task.filename);
                if final_file.is_dir() {
                    let _ = tokio::fs::remove_dir_all(final_file).await;
                } else {
                    let _ = tokio::fs::remove_file(final_file).await;
                }
            }
        }

        for id in ids {
            let _ = self
                .event_tx
                .send(EngineEvent::TaskRemoved { download_id: id });
        }

        Ok(())
    }

    pub async fn refresh_download_address(
        &self,
        id: &str,
        new_url: String,
        new_headers: Option<HashMap<String, String>>,
    ) -> Result<()> {
        let parsed = Url::parse(&new_url)
            .map_err(|e| CoreError::InvalidInput(format!("Invalid URL: {e}")))?;
        let is_torrent_file = local_path_from_torrent_file_url(&new_url).is_some();
        if !matches!(parsed.scheme(), "http" | "https" | "ftp" | "magnet") && !is_torrent_file {
            return Err(CoreError::InvalidInput(
                "Only http/https/ftp/magnet URLs or .torrent files are supported".into(),
            ));
        }
        self.pause_download(id).await?;
        self.store
            .refresh_download_address(id.to_string(), new_url, new_headers)
            .await?;
        if let Some(task) = self.store.get_download(id.to_string()).await? {
            let _ = self.event_tx.send(EngineEvent::TaskUpdated { task });
        }
        Ok(())
    }

    pub async fn active_count(&self) -> usize {
        self.active_tasks.read().await.len()
    }

    async fn resolve_effective_headers(
        &self,
        url: &str,
        existing: Option<HashMap<String, String>>,
    ) -> Option<HashMap<String, String>> {
        let has_auth = existing
            .as_ref()
            .is_some_and(|h| h.keys().any(|k| k.eq_ignore_ascii_case("authorization")));
        if has_auth {
            return existing;
        }
        if let Ok(Some(login)) = self.store.find_site_login_for_url(url).await {
            let mut map = existing.unwrap_or_default();
            let token = base64::engine::general_purpose::STANDARD
                .encode(format!("{}:{}", login.username, login.password));
            map.insert("Authorization".to_string(), format!("Basic {token}"));
            return Some(map);
        }
        existing
    }

    pub async fn probe_preview(
        &self,
        url: &str,
        headers: Option<&HashMap<String, String>>,
        hint_filename: Option<&str>,
    ) -> Result<ProbePreview> {
        let parsed = Url::parse(url)
            .map_err(|e| CoreError::InvalidInput(format!("Invalid URL: {e}")))?;
        let scheme = parsed.scheme();
        let is_local_torrent = local_path_from_torrent_file_url(url).is_some();
        if !matches!(scheme, "http" | "https" | "ftp" | "magnet") && !is_local_torrent {
            return Err(CoreError::InvalidInput(format!(
                "Unsupported URL scheme '{scheme}'"
            )));
        }
        let settings = self.get_settings().await;

        if scheme == "magnet" || is_torrent_target(url) {
            let eff_headers = if scheme == "http" || scheme == "https" {
                self.resolve_effective_headers(url, headers.cloned()).await
            } else {
                None
            };
            let client = self.http_client().await;
            return probe_torrent_preview(
                url,
                &client,
                eff_headers.as_ref(),
                hint_filename,
                &settings,
            )
            .await;
        }

        if scheme == "ftp" {
            let fallback_name = hint_filename
                .filter(|s| !s.trim().is_empty())
                .map(crate::engine::probe::sanitize_filename)
                .unwrap_or_else(|| {
                    parsed
                        .path_segments()
                        .and_then(|mut s| s.rfind(|seg| !seg.is_empty()))
                        .map(crate::engine::probe::sanitize_filename)
                        .unwrap_or_else(|| "ftp_download.bin".to_string())
                });
            let category = infer_category(&fallback_name, None, &settings.category_extensions);
            let suggested_dest_dir = resolve_dest_dir(&settings, category, None);
            return Ok(ProbePreview {
                final_url: url.to_string(),
                filename: fallback_name,
                mime_type: None,
                total_size: None,
                supports_ranges: true,
                category,
                suggested_dest_dir,
                is_hls: false,
                is_video_page: false,
                video_tools_ready: true,
                hls_variants: Vec::new(),
            });
        }

        let eff_headers = self
            .resolve_effective_headers(url, headers.cloned())
            .await;

        if is_video_page_url(url) {
            return probe_video_site(url, eff_headers.as_ref(), hint_filename, &settings).await;
        }

        let client = self.http_client().await;
        let probe = probe_url(&client, url, eff_headers.as_ref(), hint_filename).await?;

        if is_torrent_mime_or_filename(probe.mime_type.as_deref(), &probe.filename) {
            return probe_torrent_preview(
                &probe.final_url,
                &client,
                eff_headers.as_ref(),
                Some(&probe.filename),
                &settings,
            )
            .await;
        }

        let is_hls = is_hls_url_or_mime(&probe.final_url, probe.mime_type.as_deref());
        let is_dash = !is_hls && is_dash_url_or_mime(&probe.final_url, probe.mime_type.as_deref());
        let is_adaptive = is_hls || is_dash;
        let hls_variants = if is_hls {
            probe_hls_variants_from_url(&client, &probe.final_url, eff_headers.as_ref())
                .await
                .unwrap_or_default()
        } else if is_dash {
            probe_dash_variants_from_url(&client, &probe.final_url, eff_headers.as_ref())
                .await
                .unwrap_or_default()
        } else {
            Vec::new()
        };

        let filename = if is_adaptive {
            Path::new(&probe.filename)
                .with_extension("mp4")
                .to_string_lossy()
                .to_string()
        } else {
            probe.filename
        };

        let category = if is_adaptive {
            Category::Video
        } else {
            infer_category(
                &filename,
                probe.mime_type.as_deref(),
                &settings.category_extensions,
            )
        };
        let suggested_dest_dir = resolve_dest_dir(&settings, category, None);

        Ok(ProbePreview {
            final_url: probe.final_url,
            filename,
            mime_type: probe.mime_type,
            total_size: if is_adaptive { None } else { probe.total_size },
            supports_ranges: probe.supports_ranges,
            category,
            suggested_dest_dir,
            is_hls: is_adaptive,
            is_video_page: false,
            video_tools_ready: true,
            hls_variants,
        })
    }

    pub async fn scan_site_links(
        &self,
        root_url: &str,
        max_depth: u8,
        same_domain_only: bool,
        extensions_filter: &[String],
    ) -> Result<Vec<GrabbedLink>> {
        let settings = self.get_settings().await;
        let client = self.http_client().await;
        crate::engine::grabber::scan_page_links(
            &client,
            root_url,
            max_depth,
            same_domain_only,
            extensions_filter,
            &settings,
        )
        .await
    }

    pub async fn get_video_tools_status(&self) -> VideoToolsStatus {
        let settings = self.get_settings().await;
        get_tools_status_impl(&settings)
    }

    pub async fn install_video_tools(&self) -> Result<VideoToolsStatus> {
        let settings = self.get_settings().await;
        let client = self.http_client().await;
        install_tools_impl(&client, &settings).await
    }

    pub async fn check_for_updates(
        &self,
        current_version: &str,
        override_url: Option<&str>,
    ) -> UpdateCheckResult {
        let settings = self.get_settings().await;
        let client = self.http_client().await;
        let url = override_url
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(settings.update_manifest_url.as_str());
        check_updates_impl(&client, current_version, url).await
    }

    pub fn shutdown(&self) {
        self.shutdown_token.cancel();
    }

    async fn run_download_lifecycle(self: Arc<Self>, id: String, handle: Arc<ActiveTaskHandle>) {
        let outcome = self.execute_download_pipeline(&id, &handle).await;

        // Flush any dirty segment progress before transitioning out of active_tasks.
        self.flush_task_checkpoint(&id, &handle).await;

        let mut auth_required_url: Option<String> = None;

        match outcome {
            Ok(()) => {}
            Err(CoreError::Cancelled) => {
                set_handle_status(&handle, DownloadStatus::Paused, None);
                let _ = self
                    .store
                    .update_download_status(id.clone(), DownloadStatus::Paused, None)
                    .await;
            }
            Err(CoreError::HttpStatus { status: 401, ref message, .. }) => {
                let msg = format!("HTTP 401: {message}");
                set_handle_status(&handle, DownloadStatus::Paused, Some(msg.clone()));
                let _ = self
                    .store
                    .update_download_status(id.clone(), DownloadStatus::Paused, Some(msg))
                    .await;
                if let Ok(Some(t)) = self.store.get_download(id.clone()).await {
                    auth_required_url = Some(t.url);
                }
            }
            Err(err) => {
                let msg = err.to_string();
                let next_status = match err {
                    CoreError::HttpStatus {
                        classification: crate::error::ErrorClassification::AuthOrMissing,
                        ..
                    }
                    | CoreError::ValidatorMismatch(_) => DownloadStatus::Paused,
                    _ => DownloadStatus::Error,
                };
                set_handle_status(&handle, next_status, Some(msg.clone()));
                let _ = self
                    .store
                    .update_download_status(id.clone(), next_status, Some(msg))
                    .await;
            }
        }

        if let Ok(Some(task)) = self.store.get_download(id.clone()).await {
            let _ = self.event_tx.send(EngineEvent::TaskUpdated { task });
        }

        if let Some(url) = auth_required_url {
            let host = Url::parse(&url)
                .ok()
                .and_then(|u| u.host_str().map(str::to_string))
                .unwrap_or_else(|| "server".to_string());
            let _ = self.event_tx.send(EngineEvent::AuthRequired {
                download_id: id.clone(),
                url,
                host,
            });
        }

        self.active_tasks.write().await.remove(&id);
        handle.finished_notify.notify_waiters();
    }

    async fn execute_download_pipeline(
        &self,
        id: &str,
        handle: &Arc<ActiveTaskHandle>,
    ) -> Result<()> {
        let settings = self.get_settings().await;
        let client = self.http_client().await;
        let http1_client = self.http1_client().await;
        let mut task = self
            .store
            .get_download(id.to_string())
            .await?
            .ok_or_else(|| CoreError::NotFound(id.to_string()))?;

        let throttler = HierarchicalThrottler::new(
            self.global_throttle.clone(),
            handle.per_download_throttle.clone(),
        );
        let retry_policy = RetryPolicy::new(
            settings.max_retries,
            settings.base_retry_delay_ms,
            settings.max_retry_delay_ms,
        );

        let effective_headers = self
            .resolve_effective_headers(&task.url, task.headers.clone())
            .await;

        // Branch 1: FTP protocol downloads (RFC 959 PASV + REST resume).
        if Url::parse(&task.url).is_ok_and(|u| u.scheme() == "ftp") {
            let (final_filename, final_path) = resolve_destination_path(
                Path::new(&task.dest_dir),
                &task.filename,
                settings.file_collision_policy,
            );
            let fallback_creds = self
                .store
                .find_site_login_for_url(&task.url)
                .await
                .ok()
                .flatten()
                .map(|l| (l.username, l.password));

            set_handle_status(handle, DownloadStatus::Downloading, None);
            self.store
                .update_download_status(id.to_string(), DownloadStatus::Downloading, None)
                .await?;
            self.emit_task_update(id).await;

            let total_bytes = download_ftp_file(
                &task.url,
                fallback_creds,
                &final_path,
                throttler,
                handle.stream_downloaded_bytes.clone(),
                handle.cancel_token.clone(),
            )
            .await?;

            if settings.scan_with_antivirus {
                let av = scan_file_with_antivirus(&settings.av_command, &final_path).await;
                let _ = self
                    .store
                    .update_download_av_status(id.to_string(), Some(av))
                    .await;
            }

            self.store
                .mark_download_completed(id.to_string(), final_filename, total_bytes, None)
                .await?;
            set_handle_status(handle, DownloadStatus::Completed, None);
            self.emit_task_update(id).await;
            return Ok(());
        }

        // Branch 1B: YouTube & video page extraction via yt-dlp + ffmpeg muxing.
        if is_video_page_url(&task.url) {
            set_handle_status(handle, DownloadStatus::Downloading, None);
            self.store
                .update_download_status(id.to_string(), DownloadStatus::Downloading, None)
                .await?;
            self.emit_task_update(id).await;

            let eff_limit = match (effective_global_limit_bps(&settings), task.speed_limit_bps) {
                (Some(g), Some(d)) => Some(g.min(d)),
                (g, d) => g.or(d),
            };
            let video_conns =
                domain_capped_connections(&settings, &task.url, task.max_connections);
            let (final_filename, saved_path, total_bytes) = download_video_site(
                &task.url,
                effective_headers.as_ref(),
                Path::new(&task.dest_dir),
                &task.filename,
                task.video_format.as_deref(),
                video_conns,
                eff_limit,
                &settings,
                handle.stream_downloaded_bytes.clone(),
                handle.total_size.clone(),
                &handle.last_speed_bps,
                handle.cancel_token.clone(),
            )
            .await?;

            if settings.scan_with_antivirus {
                let av = scan_file_with_antivirus(&settings.av_command, &saved_path).await;
                let _ = self
                    .store
                    .update_download_av_status(id.to_string(), Some(av))
                    .await;
            }

            self.store
                .mark_download_completed(id.to_string(), final_filename, total_bytes, None)
                .await?;
            set_handle_status(handle, DownloadStatus::Completed, None);
            self.emit_task_update(id).await;
            return Ok(());
        }

        // Branch 1C: BitTorrent (`magnet:` links and `.torrent` files/URLs) via embedded librqbit.
        if is_torrent_target(&task.url)
            || task.mime_type.as_deref() == Some("application/x-bittorrent")
        {
            return self
                .run_torrent_task(
                    id,
                    &task.url,
                    &task,
                    effective_headers.as_ref(),
                    &settings,
                    &client,
                    handle,
                )
                .await;
        }

        let mut existing_segments = self.store.list_segments(id.to_string()).await?;

        // Step 1: Probe URL if no segments exist yet (or previous run did not allocate any).
        if existing_segments.is_empty() {
            set_handle_status(handle, DownloadStatus::Probing, None);
            self.store
                .update_download_status(id.to_string(), DownloadStatus::Probing, None)
                .await?;
            self.emit_task_update(id).await;

            let probe = tokio::select! {
                _ = handle.cancel_token.cancelled() => return Err(CoreError::Cancelled),
                res = probe_url(&client, &task.url, effective_headers.as_ref(), None) => res?,
            };

            let url_guess = Url::parse(&task.url)
                .ok()
                .and_then(|u| {
                    u.path_segments()
                        .and_then(|mut s| s.rfind(|seg| !seg.is_empty()).map(str::to_string))
                })
                .map(|s| crate::engine::probe::sanitize_filename(&s));
            let resolved_filename = if task.filename.is_empty()
                || task.filename.starts_with("download_")
                || url_guess.as_deref() == Some(task.filename.as_str())
            {
                probe.filename.clone()
            } else {
                task.filename.clone()
            };

            // Branch 2B: HTTP URL redirecting to `.torrent` MIME or filename.
            if is_torrent_mime_or_filename(probe.mime_type.as_deref(), &resolved_filename) {
                return self
                    .run_torrent_task(
                        id,
                        &probe.final_url,
                        &task,
                        effective_headers.as_ref(),
                        &settings,
                        &client,
                        handle,
                    )
                    .await;
            }

            // Branch 2: HLS `.m3u8` adaptive stream download + AES-128 decryption + ffmpeg MP4 remux.
            if is_hls_url_or_mime(&probe.final_url, probe.mime_type.as_deref()) {
                let hls_name = Path::new(&resolved_filename)
                    .with_extension("mp4")
                    .to_string_lossy()
                    .to_string();
                let hls_dest_dir = if task.dest_dir == settings.default_download_dir {
                    resolve_dest_dir(&settings, Category::Video, None)
                } else {
                    task.dest_dir.clone()
                };
                self.store
                    .update_download_after_probe(
                        id.to_string(),
                        probe.final_url.clone(),
                        hls_name.clone(),
                        Category::Video,
                        Some(hls_dest_dir.clone()),
                        probe.mime_type.clone(),
                        None,
                        false,
                        None,
                        None,
                    )
                    .await?;

                set_handle_status(handle, DownloadStatus::Downloading, None);
                self.store
                    .update_download_status(id.to_string(), DownloadStatus::Downloading, None)
                    .await?;
                self.emit_task_update(id).await;

                let (candidate_name, candidate_path) = resolve_destination_path(
                    Path::new(&hls_dest_dir),
                    &hls_name,
                    settings.file_collision_policy,
                );
                let _ = candidate_name;
                let domain_conns =
                    domain_capped_connections(&settings, &probe.final_url, task.max_connections);

                let resolved_ffmpeg = resolve_ffmpeg_binary(&settings)
                    .map(|p| p.to_string_lossy().to_string())
                    .unwrap_or_else(|| settings.ffmpeg_path.clone());

                let (saved_path, total_bytes, _remuxed) = download_hls_stream(
                    &client,
                    &probe.final_url,
                    effective_headers.as_ref(),
                    Path::new(&task.temp_dir),
                    id,
                    &candidate_path,
                    domain_conns,
                    throttler,
                    retry_policy,
                    &resolved_ffmpeg,
                    handle.stream_downloaded_bytes.clone(),
                    handle.cancel_token.clone(),
                )
                .await?;

                let actual_filename = saved_path
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or(&hls_name)
                    .to_string();

                if settings.scan_with_antivirus {
                    let av = scan_file_with_antivirus(&settings.av_command, &saved_path).await;
                    let _ = self
                        .store
                        .update_download_av_status(id.to_string(), Some(av))
                        .await;
                }

                self.store
                    .mark_download_completed(id.to_string(), actual_filename, total_bytes, None)
                    .await?;
                set_handle_status(handle, DownloadStatus::Completed, None);
                self.emit_task_update(id).await;
                return Ok(());
            }

            // Branch 2B: MPEG-DASH `.mpd` adaptive stream download + ffmpeg MP4/M4A muxing.
            if is_dash_url_or_mime(&probe.final_url, probe.mime_type.as_deref()) {
                let dash_url = if task.url.contains("#idm_dash_rep=") {
                    task.url.clone()
                } else {
                    probe.final_url.clone()
                };
                let dash_name = Path::new(&resolved_filename)
                    .with_extension("mp4")
                    .to_string_lossy()
                    .to_string();
                let dash_dest_dir = if task.dest_dir == settings.default_download_dir {
                    resolve_dest_dir(&settings, Category::Video, None)
                } else {
                    task.dest_dir.clone()
                };
                self.store
                    .update_download_after_probe(
                        id.to_string(),
                        dash_url.clone(),
                        dash_name.clone(),
                        Category::Video,
                        Some(dash_dest_dir.clone()),
                        probe.mime_type.clone(),
                        None,
                        false,
                        None,
                        None,
                    )
                    .await?;

                set_handle_status(handle, DownloadStatus::Downloading, None);
                self.store
                    .update_download_status(id.to_string(), DownloadStatus::Downloading, None)
                    .await?;
                self.emit_task_update(id).await;

                let (_candidate_name, candidate_path) = resolve_destination_path(
                    Path::new(&dash_dest_dir),
                    &dash_name,
                    settings.file_collision_policy,
                );
                let domain_conns =
                    domain_capped_connections(&settings, &dash_url, task.max_connections);
                let resolved_ffmpeg = resolve_ffmpeg_binary(&settings)
                    .map(|p| p.to_string_lossy().to_string())
                    .unwrap_or_else(|| settings.ffmpeg_path.clone());

                let (saved_path, total_bytes, _muxed) = download_dash_stream(
                    &client,
                    &dash_url,
                    effective_headers.as_ref(),
                    Path::new(&task.temp_dir),
                    id,
                    &candidate_path,
                    domain_conns,
                    throttler,
                    retry_policy,
                    &resolved_ffmpeg,
                    handle.stream_downloaded_bytes.clone(),
                    handle.cancel_token.clone(),
                )
                .await?;

                let actual_filename = saved_path
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or(&dash_name)
                    .to_string();

                if settings.scan_with_antivirus {
                    let av = scan_file_with_antivirus(&settings.av_command, &saved_path).await;
                    let _ = self
                        .store
                        .update_download_av_status(id.to_string(), Some(av))
                        .await;
                }

                self.store
                    .mark_download_completed(id.to_string(), actual_filename, total_bytes, None)
                    .await?;
                set_handle_status(handle, DownloadStatus::Completed, None);
                self.emit_task_update(id).await;
                return Ok(());
            }

            let resolved_category = infer_category(
                &resolved_filename,
                probe.mime_type.as_deref(),
                &settings.category_extensions,
            );

            let maybe_new_dest = if task.dest_dir == settings.default_download_dir
                && task.custom_category.is_none()
            {
                Some(resolve_dest_dir(&settings, resolved_category, None))
            } else {
                None
            };

            self.store
                .update_download_after_probe(
                    id.to_string(),
                    probe.final_url.clone(),
                    resolved_filename.clone(),
                    resolved_category,
                    maybe_new_dest,
                    probe.mime_type.clone(),
                    probe.total_size,
                    probe.supports_ranges,
                    probe.etag.clone(),
                    probe.last_modified.clone(),
                )
                .await?;

            if let Ok(mut sz_guard) = handle.total_size.lock() {
                *sz_guard = probe.total_size;
            }

            let domain_conns =
                domain_capped_connections(&settings, &probe.final_url, task.max_connections);
            let new_segments = build_initial_segments(
                probe.total_size,
                probe.supports_ranges,
                domain_conns,
                settings.min_segment_size_bytes,
            );

            existing_segments = self
                .store
                .replace_segments(id.to_string(), new_segments)
                .await?;
            task = self
                .store
                .get_download(id.to_string())
                .await?
                .ok_or_else(|| CoreError::NotFound(id.to_string()))?;
        }

        // Step 2: Populate live segment table.
        let max_seg_idx = existing_segments
            .iter()
            .map(|s| s.segment_index)
            .max()
            .unwrap_or(0)
            + 1;
        let next_segment_index = AtomicU32::new(max_seg_idx);

        let live_segments: Vec<Arc<LiveSegment>> = existing_segments
            .iter()
            .map(|s| {
                let initial_written = if !task.supports_ranges && s.status != SegmentStatus::Completed {
                    0
                } else {
                    s.downloaded_bytes
                };
                Arc::new(LiveSegment {
                    id: s.id,
                    segment_index: s.segment_index,
                    start_byte: s.start_byte,
                    end_byte: AtomicU64::new(s.end_byte.unwrap_or(u64::MAX)),
                    downloaded_bytes: AtomicU64::new(initial_written),
                    flushed_bytes: AtomicU64::new(initial_written),
                    speed_bps: AtomicU64::new(0),
                    retry_count: AtomicU32::new(0),
                    status: Mutex::new(if s.status == SegmentStatus::Completed {
                        SegmentStatus::Completed
                    } else {
                        SegmentStatus::Pending
                    }),
                    temp_filename: s.temp_filename.clone(),
                })
            })
            .collect();

        {
            let mut seg_guard = handle.segments_lock.lock().await;
            *seg_guard = live_segments.clone();
        }

        // Step 3: Enter Downloading state and launch workers.
        set_handle_status(handle, DownloadStatus::Downloading, None);
        self.store
            .update_download_status(id.to_string(), DownloadStatus::Downloading, None)
            .await?;
        self.emit_task_update(id).await;

        let target_url = task
            .final_url
            .clone()
            .filter(|u| !u.is_empty())
            .unwrap_or_else(|| task.url.clone());

        let domain_conns = domain_capped_connections(&settings, &target_url, task.max_connections);
        let (primary_client, fallback_client) = if task.supports_ranges && domain_conns > 1 {
            (http1_client, Some(client))
        } else {
            (client, None)
        };

        let worker_ctx = Arc::new(WorkerContext {
            client: primary_client,
            fallback_client,
            url: target_url.clone(),
            mirrors: task.mirrors.clone(),
            headers: effective_headers,
            temp_dir: PathBuf::from(&task.temp_dir),
            download_id: id.to_string(),
            supports_ranges: task.supports_ranges,
            etag: task.etag.clone(),
            last_modified: task.last_modified.clone(),
            throttler,
            retry_policy,
            cancel_token: handle.cancel_token.clone(),
        });

        let mut join_set: JoinSet<(i64, Result<()>)> = JoinSet::new();

        for seg in &live_segments {
            if seg.get_status() != SegmentStatus::Completed {
                spawn_worker_into(&mut join_set, worker_ctx.clone(), seg.clone());
            }
        }

        // If resuming with fewer active chunks than `domain_conns`, dynamically split remaining work!
        if task.supports_ranges && task.total_size.is_some() {
            while let Ok(Some(new_seg)) = try_split_largest_segment(
                &self.store,
                id,
                &handle.segments_lock,
                domain_conns,
                settings.min_split_size_bytes,
                &next_segment_index,
            )
            .await
            {
                spawn_worker_into(&mut join_set, worker_ctx.clone(), new_seg);
            }
        }

        while let Some(join_res) = join_set.join_next().await {
            let (seg_id, worker_res) = match join_res {
                Ok(v) => v,
                Err(e) => {
                    handle.cancel_token.cancel();
                    return Err(CoreError::Internal(format!("Worker panicked: {e}")));
                }
            };

            match worker_res {
                Ok(()) => {
                    // Flush individual completed segment immediately (drop lock before computing total).
                    let completed_bytes = {
                        let guard = handle.segments_lock.lock().await;
                        guard
                            .iter()
                            .find(|s| s.id == seg_id)
                            .map(|s| s.flushed_bytes.load(Ordering::Acquire))
                    };
                    if let Some(bytes) = completed_bytes {
                        let total_flushed = compute_total_flushed(&handle.segments_lock).await;
                        let _ = self
                            .store
                            .batch_update_segments(
                                id.to_string(),
                                total_flushed,
                                vec![(seg_id, bytes, SegmentStatus::Completed)],
                            )
                            .await;
                    }

                    // Dynamic segment splitting: split largest remaining segment when a worker finishes early.
                    if task.supports_ranges && task.total_size.is_some() && !handle.cancel_token.is_cancelled() {
                        if let Ok(Some(new_seg)) = try_split_largest_segment(
                            &self.store,
                            id,
                            &handle.segments_lock,
                            domain_conns,
                            settings.min_split_size_bytes,
                            &next_segment_index,
                        )
                        .await
                        {
                            spawn_worker_into(&mut join_set, worker_ctx.clone(), new_seg);
                        }
                    }
                }
                Err(CoreError::Cancelled) => {
                    handle.cancel_token.cancel();
                    while join_set.join_next().await.is_some() {}
                    return Err(CoreError::Cancelled);
                }
                Err(err) => {
                    handle.cancel_token.cancel();
                    while join_set.join_next().await.is_some() {}
                    return Err(err);
                }
            }
        }

        if handle.cancel_token.is_cancelled() {
            return Err(CoreError::Cancelled);
        }

        // Step 4: Merge chunks and verify MD5/SHA-256 checksum.
        self.flush_task_checkpoint(id, handle).await;
        set_handle_status(handle, DownloadStatus::Merging, None);
        self.store
            .update_download_status(id.to_string(), DownloadStatus::Merging, None)
            .await?;
        self.emit_task_update(id).await;

        let final_segments = self.store.list_segments(id.to_string()).await?;
        let merge_output = merge_and_verify_segments(
            id.to_string(),
            task.filename.clone(),
            PathBuf::from(&task.dest_dir),
            PathBuf::from(&task.temp_dir),
            task.total_size,
            final_segments,
            task.expected_checksum_algo,
            task.expected_checksum_hex.clone(),
            settings.file_collision_policy,
            handle.merged_bytes.clone(),
        )
        .await?;

        set_handle_status(handle, DownloadStatus::Verifying, None);
        if let Ok(mut cs) = handle.actual_checksum.lock() {
            *cs = Some(merge_output.computed_checksum_hex.clone());
        }
        self.store
            .update_download_status(id.to_string(), DownloadStatus::Verifying, None)
            .await?;

        self.store
            .mark_download_completed(
                id.to_string(),
                merge_output.final_filename,
                merge_output.total_bytes,
                Some(merge_output.computed_checksum_hex),
            )
            .await?;

        if settings.scan_with_antivirus {
            let av_res =
                scan_file_with_antivirus(&settings.av_command, &merge_output.final_path).await;
            let _ = self
                .store
                .update_download_av_status(id.to_string(), Some(av_res))
                .await;
        }

        set_handle_status(handle, DownloadStatus::Completed, None);
        self.emit_task_update(id).await;
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    async fn run_torrent_task(
        &self,
        id: &str,
        target_url: &str,
        task: &DownloadTask,
        effective_headers: Option<&HashMap<String, String>>,
        settings: &AppSettings,
        client: &Client,
        handle: &Arc<ActiveTaskHandle>,
    ) -> Result<()> {
        set_handle_status(handle, DownloadStatus::Downloading, None);
        self.store
            .update_download_status(id.to_string(), DownloadStatus::Downloading, None)
            .await?;
        self.emit_task_update(id).await;

        let eff_limit = match (effective_global_limit_bps(settings), task.speed_limit_bps) {
            (Some(g), Some(d)) => Some(g.min(d)),
            (g, d) => g.or(d),
        };

        let store_ref = self.store.clone();
        let event_tx = self.event_tx.clone();
        let id_owned = id.to_string();
        let url_owned = target_url.to_string();
        let ext_map = settings.category_extensions.clone();
        let cur_cat = task.category;

        let (final_filename, saved_path, total_bytes) = self
            .torrent_engine
            .download_torrent(
                id,
                target_url,
                effective_headers,
                Path::new(&task.dest_dir),
                &task.filename,
                eff_limit,
                client,
                settings,
                handle.stream_downloaded_bytes.clone(),
                handle.total_size.clone(),
                &handle.stream_speed_override,
                &handle.stream_active_connections,
                handle.cancel_token.clone(),
                move |resolved_name, resolved_size| {
                    let st = store_ref.clone();
                    let tx = event_tx.clone();
                    let dl_id = id_owned.clone();
                    let final_u = url_owned.clone();
                    let exts = ext_map.clone();
                    async move {
                        let cat = if cur_cat == Category::General {
                            infer_category(&resolved_name, None, &exts)
                        } else {
                            cur_cat
                        };
                        let _ = st
                            .update_download_after_probe(
                                dl_id.clone(),
                                final_u,
                                resolved_name,
                                cat,
                                None,
                                Some("application/x-bittorrent".to_string()),
                                resolved_size,
                                true,
                                None,
                                None,
                            )
                            .await;
                        if let Ok(Some(updated)) = st.get_download(dl_id).await {
                            let _ = tx.send(EngineEvent::TaskUpdated { task: updated });
                        }
                    }
                },
            )
            .await?;

        if saved_path.is_file() && settings.scan_with_antivirus {
            let av = scan_file_with_antivirus(&settings.av_command, &saved_path).await;
            let _ = self
                .store
                .update_download_av_status(id.to_string(), Some(av))
                .await;
        }

        self.store
            .mark_download_completed(id.to_string(), final_filename, total_bytes, None)
            .await?;
        set_handle_status(handle, DownloadStatus::Completed, None);
        self.emit_task_update(id).await;
        Ok(())
    }

    async fn emit_task_update(&self, id: &str) {
        if let Ok(Some(task)) = self.store.get_download(id.to_string()).await {
            let _ = self.event_tx.send(EngineEvent::TaskUpdated { task });
        }
    }

    async fn flush_task_checkpoint(&self, id: &str, handle: &Arc<ActiveTaskHandle>) {
        let updates: Vec<(i64, u64, SegmentStatus)> = {
            let segs = handle.segments_lock.lock().await;
            if segs.is_empty() {
                return;
            }
            segs.iter()
                .map(|s| {
                    (
                        s.id,
                        s.flushed_bytes.load(Ordering::Acquire),
                        s.get_status(),
                    )
                })
                .collect()
        };
        let total_flushed: u64 = updates.iter().map(|(_, b, _)| *b).sum();
        let _ = self
            .store
            .batch_update_segments(id.to_string(), total_flushed, updates)
            .await;
    }

    fn spawn_progress_and_checkpoint_loop(manager: Arc<Self>) {
        tokio::spawn(async move {
            let mut interval = tokio::time::interval(Duration::from_millis(100));
            let mut tick_count = 0u64;

            loop {
                tokio::select! {
                    _ = manager.shutdown_token.cancelled() => break,
                    _ = interval.tick() => {}
                }
                tick_count += 1;

                let active_entries: Vec<(String, Arc<ActiveTaskHandle>)> = {
                    let guard = manager.active_tasks.read().await;
                    guard
                        .iter()
                        .map(|(k, v)| (k.clone(), v.clone()))
                        .collect()
                };

                if active_entries.is_empty() {
                    continue;
                }

                let mut snapshots = Vec::with_capacity(active_entries.len());
                for (id, handle) in &active_entries {
                    let status = handle
                        .status
                        .lock()
                        .map(|g| *g)
                        .unwrap_or(DownloadStatus::Downloading);
                    let total_size = handle.total_size.lock().map(|g| *g).unwrap_or(None);
                    let actual_checksum_hex =
                        handle.actual_checksum.lock().map(|g| g.clone()).unwrap_or(None);
                    let error_message =
                        handle.error_message.lock().map(|g| g.clone()).unwrap_or(None);

                    let segs_guard = handle.segments_lock.lock().await;
                    let mut seg_snaps = Vec::with_capacity(segs_guard.len());
                    let mut total_downloaded = 0u64;
                    let mut active_connections = 0u32;

                    for seg in segs_guard.iter() {
                        let written = seg.downloaded_bytes.load(Ordering::Acquire);
                        total_downloaded += written;
                        let seg_status = seg.get_status();
                        if seg_status == SegmentStatus::Active {
                            active_connections += 1;
                        }
                        let end_raw = seg.end_byte.load(Ordering::Acquire);
                        seg_snaps.push(SegmentProgress {
                            id: seg.id,
                            segment_index: seg.segment_index,
                            start_byte: seg.start_byte,
                            end_byte: if end_raw == u64::MAX {
                                None
                            } else {
                                Some(end_raw)
                            },
                            downloaded_bytes: written,
                            speed_bps: seg.speed_bps.load(Ordering::Relaxed),
                            status: seg_status,
                            retry_count: seg.retry_count.load(Ordering::Relaxed),
                        });
                    }
                    drop(segs_guard);

                    if seg_snaps.is_empty() && status == DownloadStatus::Downloading {
                        let stream_bytes = handle.stream_downloaded_bytes.load(Ordering::Acquire);
                        if stream_bytes > 0 {
                            total_downloaded = stream_bytes;
                        }
                        let conn_override = handle.stream_active_connections.load(Ordering::Relaxed);
                        active_connections = if conn_override > 0 { conn_override } else { 1 };
                    }

                    // Compute smooth EWMA overall transfer speed across ~500ms windows (or stream override).
                    let spd_override = handle.stream_speed_override.load(Ordering::Relaxed);
                    let speed_bps = if spd_override > 0 && status == DownloadStatus::Downloading {
                        spd_override
                    } else {
                        let mut last_inst = handle.last_sample_instant.lock().unwrap();
                        let elapsed = last_inst.elapsed().as_secs_f64();
                        if elapsed >= 0.4 {
                            let prev_bytes = handle.last_sample_bytes.swap(total_downloaded, Ordering::Relaxed);
                            let delta = total_downloaded.saturating_sub(prev_bytes);
                            let inst_bps = (delta as f64 / elapsed) as u64;
                            let prev_ewma = handle.last_speed_bps.load(Ordering::Relaxed);
                            let ewma = if prev_ewma == 0 {
                                inst_bps
                            } else {
                                ((prev_ewma as f64 * 0.6) + (inst_bps as f64 * 0.4)) as u64
                            };
                            handle.last_speed_bps.store(ewma, Ordering::Relaxed);
                            *last_inst = Instant::now();
                            ewma
                        } else {
                            handle.last_speed_bps.load(Ordering::Relaxed)
                        }
                    };

                    let eta_seconds = match (total_size, speed_bps) {
                        (Some(tot), spd) if spd > 0 && tot > total_downloaded => {
                            Some((tot - total_downloaded) / spd)
                        }
                        _ => None,
                    };

                    let merge_progress_pct = if status == DownloadStatus::Merging {
                        total_size.filter(|&s| s > 0).map(|s| {
                            let merged = handle.merged_bytes.load(Ordering::Relaxed);
                            ((merged as f64 / s as f64) * 100.0).min(100.0) as f32
                        })
                    } else {
                        None
                    };

                    snapshots.push(ProgressSnapshot {
                        download_id: id.clone(),
                        status,
                        total_size,
                        downloaded_bytes: total_downloaded,
                        speed_bps,
                        eta_seconds,
                        active_connections,
                        segments: seg_snaps,
                        merge_progress_pct,
                        actual_checksum_hex,
                        error_message,
                    });

                    // Flush segment progress into SQLite every 1 second (10 ticks).
                    if tick_count % 10 == 0 && status == DownloadStatus::Downloading {
                        manager.flush_task_checkpoint(id, handle).await;
                    }
                }

                let _ = manager
                    .event_tx
                    .send(EngineEvent::ProgressBatch { snapshots });
            }
        });
    }
}

fn spawn_worker_into(
    join_set: &mut JoinSet<(i64, Result<()>)>,
    ctx: Arc<WorkerContext>,
    seg: Arc<LiveSegment>,
) {
    let seg_id = seg.id;
    join_set.spawn(async move {
        let res = run_segment_worker(
            WorkerContext {
                client: ctx.client.clone(),
                fallback_client: ctx.fallback_client.clone(),
                url: ctx.url.clone(),
                mirrors: ctx.mirrors.clone(),
                headers: ctx.headers.clone(),
                temp_dir: ctx.temp_dir.clone(),
                download_id: ctx.download_id.clone(),
                supports_ranges: ctx.supports_ranges,
                etag: ctx.etag.clone(),
                last_modified: ctx.last_modified.clone(),
                throttler: ctx.throttler.clone(),
                retry_policy: ctx.retry_policy.clone(),
                cancel_token: ctx.cancel_token.clone(),
            },
            seg,
        )
        .await;
        (seg_id, res)
    });
}

fn set_handle_status(handle: &ActiveTaskHandle, next: DownloadStatus, err: Option<String>) {
    if let Ok(mut st) = handle.status.lock() {
        *st = next;
    }
    if let Ok(mut e) = handle.error_message.lock() {
        *e = err;
    }
}

async fn compute_total_flushed(
    segments_lock: &tokio::sync::Mutex<Vec<Arc<LiveSegment>>>,
) -> u64 {
    let guard = segments_lock.lock().await;
    guard
        .iter()
        .map(|s| s.flushed_bytes.load(Ordering::Acquire))
        .sum()
}

pub fn build_initial_segments(
    total_size: Option<u64>,
    supports_ranges: bool,
    max_connections: u32,
    min_segment_size: u64,
) -> Vec<NewSegment> {
    let Some(size) = total_size.filter(|&s| s > 0) else {
        return vec![NewSegment {
            segment_index: 0,
            start_byte: 0,
            end_byte: total_size.filter(|&s| s > 0).map(|s| s - 1),
            downloaded_bytes: 0,
            temp_filename: "seg_0000.part".to_string(),
            status: SegmentStatus::Pending,
        }];
    };

    if !supports_ranges {
        return vec![NewSegment {
            segment_index: 0,
            start_byte: 0,
            end_byte: Some(size - 1),
            downloaded_bytes: 0,
            temp_filename: "seg_0000.part".to_string(),
            status: SegmentStatus::Pending,
        }];
    }

    let min_seg = min_segment_size.max(64 * 1024);
    let max_possible = (size / min_seg).max(1) as u32;
    let count = max_connections.clamp(1, 32).min(max_possible).max(1);

    let base_len = size / count as u64;
    let remainder = size % count as u64;

    let mut segments = Vec::with_capacity(count as usize);
    let mut cursor = 0u64;
    for i in 0..count {
        let extra = u64::from(i < remainder as u32);
        let len = base_len + extra;
        let end = cursor + len - 1;
        segments.push(NewSegment {
            segment_index: i,
            start_byte: cursor,
            end_byte: Some(end),
            downloaded_bytes: 0,
            temp_filename: format!("seg_{i:04}.part"),
            status: SegmentStatus::Pending,
        });
        cursor = end + 1;
    }

    segments
}
