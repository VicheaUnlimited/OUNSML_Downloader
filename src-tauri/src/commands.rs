use crate::state::AppState;
use crate::window_manager;
use idm_core::{
    AddDownloadRequest, AppSettings, BatchCheckItem, Category, DownloadDetail, DownloadTask,
    DuplicateCheckResult, GrabbedLink, GrabberProject, PostAction, ProbePreview, QueueConfig,
    SiteLogin, UpdateCheckResult, VideoToolsStatus, ZipEntryPreview,
};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;

#[tauri::command]
pub async fn list_downloads(state: State<'_, Arc<AppState>>) -> Result<Vec<DownloadTask>, String> {
    state.manager.list_downloads().await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_download_detail(
    state: State<'_, Arc<AppState>>,
    id: String,
) -> Result<DownloadDetail, String> {
    state
        .manager
        .get_download_detail(&id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn add_download(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    request: AddDownloadRequest,
) -> Result<DownloadTask, String> {
    let should_open_progress =
        request.start_immediately && state.show_progress_on_start.load(Ordering::SeqCst);
    let task = state
        .manager
        .add_download(request)
        .await
        .map_err(|e| e.to_string())?;
    if should_open_progress {
        window_manager::open_progress_window(&app, &task.id, Some(&task.filename));
    }
    Ok(task)
}

#[tauri::command]
pub async fn start_download(
    state: State<'_, Arc<AppState>>,
    id: String,
) -> Result<(), String> {
    state
        .manager
        .start_download(&id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn pause_download(
    state: State<'_, Arc<AppState>>,
    id: String,
) -> Result<(), String> {
    state
        .manager
        .pause_download(&id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn stop_all_downloads(state: State<'_, Arc<AppState>>) -> Result<(), String> {
    state.manager.stop_all().await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn delete_downloads(
    state: State<'_, Arc<AppState>>,
    ids: Vec<String>,
    delete_files_on_disk: bool,
) -> Result<(), String> {
    state
        .manager
        .delete_downloads(ids, delete_files_on_disk)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn refresh_download_address(
    state: State<'_, Arc<AppState>>,
    id: String,
    new_url: String,
    new_headers: Option<HashMap<String, String>>,
) -> Result<(), String> {
    state
        .manager
        .refresh_download_address(&id, new_url, new_headers)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn set_download_speed_limit(
    state: State<'_, Arc<AppState>>,
    id: String,
    limit_bps: Option<u64>,
) -> Result<(), String> {
    state
        .manager
        .set_download_speed_limit(&id, limit_bps)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn set_global_speed_limit(
    state: State<'_, Arc<AppState>>,
    limit_bps: Option<u64>,
) -> Result<(), String> {
    state
        .manager
        .set_global_speed_limit(limit_bps)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_settings(state: State<'_, Arc<AppState>>) -> Result<AppSettings, String> {
    Ok(state.manager.get_settings().await)
}

#[tauri::command]
pub async fn update_settings(
    state: State<'_, Arc<AppState>>,
    settings: AppSettings,
) -> Result<(), String> {
    state
        .minimize_to_tray
        .store(settings.minimize_to_tray_on_close, Ordering::SeqCst);
    state
        .show_progress_on_start
        .store(settings.show_progress_dialog_on_start, Ordering::SeqCst);
    state
        .show_complete_dialog
        .store(settings.show_complete_dialog, Ordering::SeqCst);
    let startup_enabled = settings.launch_on_startup;
    state
        .manager
        .update_settings(settings)
        .await
        .map_err(|e| e.to_string())?;
    apply_launch_on_startup(startup_enabled);
    Ok(())
}

fn apply_launch_on_startup(enabled: bool) {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        if enabled {
            if let Ok(exe) = std::env::current_exe() {
                let value = format!("\"{}\" --minimized", exe.display());
                let mut cmd = std::process::Command::new("reg");
                cmd.args([
                    "add",
                    r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run",
                    "/v",
                    "IDMClone",
                    "/t",
                    "REG_SZ",
                    "/d",
                    &value,
                    "/f",
                ])
                .creation_flags(0x0800_0000);
                let _ = cmd.output();
            }
        } else {
            let mut cmd = std::process::Command::new("reg");
            cmd.args([
                "delete",
                r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run",
                "/v",
                "IDMClone",
                "/f",
            ])
            .creation_flags(0x0800_0000);
            let _ = cmd.output();
        }
    }
    #[cfg(target_os = "linux")]
    {
        if let Some(cfg_dir) = dirs::config_dir() {
            let entry = cfg_dir.join("autostart").join("idm-clone.desktop");
            if enabled {
                if let Ok(exe) = std::env::current_exe() {
                    let _ = std::fs::create_dir_all(entry.parent().unwrap());
                    let body = format!(
                        "[Desktop Entry]\nType=Application\nName=OUNSML_Downloader\nExec=\"{}\" --minimized\nX-GNOME-Autostart-enabled=true\n",
                        exe.display()
                    );
                    let _ = std::fs::write(&entry, body);
                }
            } else {
                let _ = std::fs::remove_file(&entry);
            }
        }
    }
}

#[tauri::command]
pub async fn list_queues(state: State<'_, Arc<AppState>>) -> Result<Vec<QueueConfig>, String> {
    state
        .scheduler
        .list_queues()
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn upsert_queue(
    state: State<'_, Arc<AppState>>,
    queue: QueueConfig,
) -> Result<(), String> {
    state
        .scheduler
        .upsert_queue(queue)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn start_queue_now(
    state: State<'_, Arc<AppState>>,
    queue_id: String,
) -> Result<(), String> {
    state
        .scheduler
        .start_queue_now(&queue_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn delete_queue(
    state: State<'_, Arc<AppState>>,
    queue_id: String,
) -> Result<(), String> {
    state
        .scheduler
        .delete_queue(&queue_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn stop_queue_now(
    state: State<'_, Arc<AppState>>,
    queue_id: String,
) -> Result<(), String> {
    state
        .scheduler
        .stop_queue_now(&queue_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn delete_completed_downloads(
    state: State<'_, Arc<AppState>>,
) -> Result<Vec<String>, String> {
    state
        .manager
        .delete_completed_downloads()
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn move_download_to_queue(
    state: State<'_, Arc<AppState>>,
    id: String,
    queue_id: String,
) -> Result<(), String> {
    state
        .manager
        .move_download_to_queue(&id, &queue_id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn update_download_properties(
    state: State<'_, Arc<AppState>>,
    id: String,
    url: String,
    filename: String,
    dest_dir: String,
    category: Category,
    custom_category: Option<String>,
    max_connections: u32,
    description: Option<String>,
    mirrors: Vec<String>,
) -> Result<DownloadTask, String> {
    state
        .manager
        .update_download_properties(
            &id,
            url,
            filename,
            dest_dir,
            category,
            custom_category,
            max_connections,
            description,
            mirrors,
        )
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn check_duplicate_or_exists(
    state: State<'_, Arc<AppState>>,
    url: String,
    filename: Option<String>,
    dest_dir: Option<String>,
    category: Option<Category>,
    custom_category: Option<String>,
) -> Result<DuplicateCheckResult, String> {
    state
        .manager
        .check_duplicate_or_exists(
            &url,
            filename.as_deref(),
            dest_dir.as_deref(),
            category,
            custom_category.as_deref(),
        )
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn batch_check_urls(
    state: State<'_, Arc<AppState>>,
    urls: Vec<String>,
) -> Result<Vec<BatchCheckItem>, String> {
    Ok(state.manager.batch_check_urls(urls).await)
}

#[tauri::command]
pub async fn preview_remote_zip(
    state: State<'_, Arc<AppState>>,
    url: String,
    headers: Option<HashMap<String, String>>,
) -> Result<Vec<ZipEntryPreview>, String> {
    state
        .manager
        .preview_remote_zip(&url, headers.as_ref())
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn download_zip_entry(
    state: State<'_, Arc<AppState>>,
    url: String,
    headers: Option<HashMap<String, String>>,
    entry: ZipEntryPreview,
    dest_dir: Option<String>,
) -> Result<DownloadTask, String> {
    state
        .manager
        .download_single_zip_entry(&url, headers.as_ref(), entry, dest_dir.as_deref())
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn list_grabber_projects(
    state: State<'_, Arc<AppState>>,
) -> Result<Vec<GrabberProject>, String> {
    state
        .manager
        .list_grabber_projects()
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn upsert_grabber_project(
    state: State<'_, Arc<AppState>>,
    project: GrabberProject,
) -> Result<GrabberProject, String> {
    state
        .manager
        .upsert_grabber_project(project)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn delete_grabber_project(
    state: State<'_, Arc<AppState>>,
    id: String,
) -> Result<(), String> {
    state
        .manager
        .delete_grabber_project(&id)
        .await
        .map_err(|e| e.to_string())
}

#[cfg(target_os = "windows")]
fn spawn_windows_installer(path: &std::path::Path, delay_secs: u8) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    use std::process::{Command, Stdio};

    const DETACHED_PROCESS: u32 = 0x0000_0008;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    let ps_cmd = if delay_secs > 0 {
        format!(
            "Start-Sleep -Seconds {delay_secs}; Start-Process -FilePath $env:OUNSML_INSTALLER_PATH"
        )
    } else {
        "Start-Process -FilePath $env:OUNSML_INSTALLER_PATH".to_string()
    };

    Command::new("powershell.exe")
        .args(["-NoProfile", "-WindowStyle", "Hidden", "-Command", &ps_cmd])
        .env("OUNSML_INSTALLER_PATH", path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(DETACHED_PROCESS | CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| format!("Failed to launch installer: {e}"))?;
    Ok(())
}

#[tauri::command]
pub async fn open_downloaded_file(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    id: String,
) -> Result<(), String> {
    let detail = state
        .manager
        .get_download_detail(&id)
        .await
        .map_err(|e| e.to_string())?;
    let path = PathBuf::from(&detail.task.dest_dir).join(&detail.task.filename);
    if !path.exists() {
        return Err(format!("File does not exist at {}", path.display()));
    }
    #[cfg(target_os = "windows")]
    {
        let is_exec = path
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| e.eq_ignore_ascii_case("exe") || e.eq_ignore_ascii_case("msi"));
        if is_exec {
            return spawn_windows_installer(&path, 0);
        }
    }
    app.opener()
        .open_path(path.to_string_lossy().to_string(), None::<&str>)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn install_update_installer(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    id: String,
) -> Result<(), String> {
    let detail = state
        .manager
        .get_download_detail(&id)
        .await
        .map_err(|e| e.to_string())?;
    let path = PathBuf::from(&detail.task.dest_dir).join(&detail.task.filename);
    if !path.exists() {
        return Err(format!("Update installer not found at {}", path.display()));
    }
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if ext != "exe" && ext != "msi" {
        return Err(format!(
            "Downloaded file '{}' is not a Windows installer (.exe / .msi)",
            detail.task.filename
        ));
    }

    state.is_quitting.store(true, Ordering::SeqCst);
    let _ = state.manager.stop_all().await;

    #[cfg(target_os = "windows")]
    spawn_windows_installer(&path, 2)?;

    #[cfg(not(target_os = "windows"))]
    app.opener()
        .open_path(path.to_string_lossy().to_string(), None::<&str>)
        .map_err(|e| e.to_string())?;

    let app_exit = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(300)).await;
        app_exit.exit(0);
    });
    Ok(())
}

#[tauri::command]
pub async fn open_containing_folder(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    id: String,
) -> Result<(), String> {
    let detail = state
        .manager
        .get_download_detail(&id)
        .await
        .map_err(|e| e.to_string())?;
    let file_path = PathBuf::from(&detail.task.dest_dir).join(&detail.task.filename);
    if file_path.exists() {
        app.opener()
            .reveal_item_in_dir(file_path)
            .map_err(|e| e.to_string())
    } else {
        app.opener()
            .open_path(detail.task.dest_dir, None::<&str>)
            .map_err(|e| e.to_string())
    }
}

#[tauri::command]
pub async fn install_browser_integration(
    state: State<'_, Arc<AppState>>,
    chromium_ids: Vec<String>,
    firefox_ids: Vec<String>,
) -> Result<Vec<String>, String> {
    let current_exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let exe_dir = current_exe
        .parent()
        .ok_or_else(|| "Missing executable directory".to_string())?;

    #[cfg(target_os = "windows")]
    let host_name = "idm-native-host.exe";
    #[cfg(not(target_os = "windows"))]
    let host_name = "idm-native-host";

    let host_path = exe_dir.join(host_name);
    if !host_path.exists() {
        return Err(format!(
            "Native host binary not found at {}. Build workspace (`cargo build --workspace`) first.",
            host_path.display()
        ));
    }

    let targets = idm_native_host::installer::install_native_messaging_hosts(
        &host_path,
        &chromium_ids,
        &firefox_ids,
    )
    .map_err(|e| e.to_string())?;

    let mut settings = state.manager.get_settings().await;
    if !chromium_ids.is_empty() {
        settings.chromium_extension_ids = chromium_ids;
    }
    if !firefox_ids.is_empty() {
        settings.firefox_extension_ids = firefox_ids;
    }
    let _ = state.manager.update_settings(settings).await;

    if let Ok(mut guard) = state.browser_host_status.lock() {
        *guard = "Connected".to_string();
    }

    Ok(targets)
}

#[tauri::command]
pub async fn get_browser_host_status(state: State<'_, Arc<AppState>>) -> Result<String, String> {
    Ok(state
        .browser_host_status
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| "Unknown".to_string()))
}

#[tauri::command]
pub async fn check_for_updates(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    manifest_url: Option<String>,
) -> Result<UpdateCheckResult, String> {
    let version = app.package_info().version.to_string();
    Ok(state
        .manager
        .check_for_updates(&version, manifest_url.as_deref())
        .await)
}

#[tauri::command]
pub async fn toggle_drop_target(app: AppHandle, show: bool) -> Result<(), String> {
    if show {
        if let Some(existing) = app.get_webview_window("drop_target") {
            let _ = existing.show();
            let _ = existing.set_focus();
            return Ok(());
        }
        WebviewWindowBuilder::new(
            &app,
            "drop_target",
            WebviewUrl::App("index.html?mode=drop-target".into()),
        )
        .title("IDM Drop Target")
        .inner_size(116.0, 116.0)
        .decorations(false)
        .always_on_top(true)
        .resizable(false)
        .skip_taskbar(true)
        .build()
        .map_err(|e| e.to_string())?;
    } else if let Some(existing) = app.get_webview_window("drop_target") {
        let _ = existing.hide();
    }
    Ok(())
}

#[tauri::command]
pub async fn submit_dropped_url(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    url: String,
) -> Result<(), String> {
    let trimmed = url.trim().to_string();
    let lower = trimmed.to_ascii_lowercase();
    let is_local_torrent = lower.starts_with("file://") && lower.ends_with(".torrent");
    if !lower.starts_with("http://")
        && !lower.starts_with("https://")
        && !lower.starts_with("ftp://")
        && !lower.starts_with("magnet:")
        && !is_local_torrent
    {
        return Err("Only http://, https://, ftp://, magnet:, or .torrent files are supported".into());
    }
    let settings = state.manager.get_settings().await;
    let req = AddDownloadRequest {
        url: trimmed,
        filename: None,
        dest_dir: None,
        category: None,
        headers: None,
        incognito: false,
        max_connections: Some(settings.default_connections),
        speed_limit_bps: None,
        expected_checksum_algo: None,
        expected_checksum_hex: None,
        queue_id: Some("default".into()),
        start_immediately: true,
        ..Default::default()
    };

    let confirm_id = state.insert_pending_confirm(req);
    window_manager::open_confirm_window(&app, &confirm_id);
    Ok(())
}

#[tauri::command]
pub async fn submit_torrent_file(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    path: String,
) -> Result<(), String> {
    let p = PathBuf::from(path.trim());
    if !p.is_file()
        || p.extension()
            .and_then(|e| e.to_str())
            .map(|e| !e.eq_ignore_ascii_case("torrent"))
            .unwrap_or(true)
    {
        return Err("Please select a valid .torrent file".into());
    }
    let file_url = url::Url::from_file_path(&p)
        .map_err(|_| "Failed to convert .torrent file path to URL".to_string())?
        .to_string();
    submit_dropped_url(app, state, file_url).await
}

#[tauri::command]
pub async fn probe_url_preview(
    state: State<'_, Arc<AppState>>,
    url: String,
    headers: Option<HashMap<String, String>>,
    hint_filename: Option<String>,
) -> Result<ProbePreview, String> {
    state
        .manager
        .probe_preview(&url, headers.as_ref(), hint_filename.as_deref())
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn scan_site_links(
    state: State<'_, Arc<AppState>>,
    root_url: String,
    max_depth: u8,
    same_domain_only: bool,
    extensions_filter: Vec<String>,
) -> Result<Vec<GrabbedLink>, String> {
    state
        .manager
        .scan_site_links(&root_url, max_depth, same_domain_only, &extensions_filter)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn add_batch_downloads(
    state: State<'_, Arc<AppState>>,
    requests: Vec<AddDownloadRequest>,
) -> Result<Vec<DownloadTask>, String> {
    let mut created = Vec::with_capacity(requests.len());
    for req in requests {
        let task = state
            .manager
            .add_download(req)
            .await
            .map_err(|e| e.to_string())?;
        created.push(task);
    }
    Ok(created)
}

#[tauri::command]
pub async fn execute_post_action_exit(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    state.is_quitting.store(true, Ordering::SeqCst);
    if let Some(dt) = app.get_webview_window("drop_target") {
        let _ = dt.close();
    }
    app.exit(0);
    Ok(())
}

#[tauri::command]
pub async fn toggle_speed_limiter(
    state: State<'_, Arc<AppState>>,
    enabled: bool,
    limit_bps: Option<u64>,
) -> Result<AppSettings, String> {
    state
        .manager
        .toggle_speed_limiter(enabled, limit_bps)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn list_site_logins(state: State<'_, Arc<AppState>>) -> Result<Vec<SiteLogin>, String> {
    state
        .manager
        .list_site_logins()
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn upsert_site_login(
    state: State<'_, Arc<AppState>>,
    login: SiteLogin,
) -> Result<SiteLogin, String> {
    state
        .manager
        .upsert_site_login(login)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn delete_site_login(
    state: State<'_, Arc<AppState>>,
    id: String,
) -> Result<(), String> {
    state
        .manager
        .delete_site_login(&id)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn submit_site_login_and_resume(
    state: State<'_, Arc<AppState>>,
    download_id: String,
    username: String,
    password: String,
    save_for_site: bool,
) -> Result<(), String> {
    state
        .manager
        .submit_site_login_and_resume(&download_id, username, password, save_for_site)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn redownload_task(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    id: String,
) -> Result<(), String> {
    state
        .manager
        .redownload_task(&id)
        .await
        .map_err(|e| e.to_string())?;
    if state.show_progress_on_start.load(Ordering::SeqCst) {
        window_manager::open_progress_window(&app, &id, None);
    }
    Ok(())
}

#[tauri::command]
pub async fn move_queue_item(
    state: State<'_, Arc<AppState>>,
    id: String,
    delta: i32,
) -> Result<(), String> {
    state
        .manager
        .move_queue_item(&id, delta)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn update_download_completion_options(
    state: State<'_, Arc<AppState>>,
    id: String,
    open_file: bool,
    open_folder: bool,
    description: Option<String>,
    mirrors: Option<Vec<String>>,
) -> Result<(), String> {
    state
        .manager
        .update_download_completion_options(&id, open_file, open_folder, description, mirrors)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn export_ef2(
    state: State<'_, Arc<AppState>>,
    ids: Option<Vec<String>>,
) -> Result<String, String> {
    state
        .manager
        .export_ef2(ids)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn import_ef2(
    state: State<'_, Arc<AppState>>,
    content: String,
    queue_id: Option<String>,
    start_immediately: bool,
) -> Result<Vec<DownloadTask>, String> {
    state
        .manager
        .import_ef2(&content, queue_id, start_immediately)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_video_tools_status(
    state: State<'_, Arc<AppState>>,
) -> Result<VideoToolsStatus, String> {
    Ok(state.manager.get_video_tools_status().await)
}

#[tauri::command]
pub async fn install_video_tools(
    state: State<'_, Arc<AppState>>,
) -> Result<VideoToolsStatus, String> {
    state
        .manager
        .install_video_tools()
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn execute_power_action(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    action: PostAction,
) -> Result<(), String> {
    match action {
        PostAction::Exit => {
            state.is_quitting.store(true, Ordering::SeqCst);
            if let Some(dt) = app.get_webview_window("drop_target") {
                let _ = dt.close();
            }
            app.exit(0);
        }
        PostAction::Sleep => {
            #[cfg(target_os = "windows")]
            {
                use std::os::windows::process::CommandExt;
                let mut cmd = std::process::Command::new("rundll32.exe");
                cmd.args(["powrprof.dll,SetSuspendState", "0,1,0"])
                    .creation_flags(0x0800_0000);
                cmd.spawn().map_err(|e| e.to_string())?;
            }
            #[cfg(target_os = "linux")]
            {
                std::process::Command::new("systemctl")
                    .arg("suspend")
                    .spawn()
                    .map_err(|e| e.to_string())?;
            }
            #[cfg(target_os = "macos")]
            {
                std::process::Command::new("pmset")
                    .arg("sleepnow")
                    .spawn()
                    .map_err(|e| e.to_string())?;
            }
        }
        PostAction::Hibernate => {
            #[cfg(target_os = "windows")]
            {
                use std::os::windows::process::CommandExt;
                let mut cmd = std::process::Command::new("shutdown");
                cmd.args(["/h"]).creation_flags(0x0800_0000);
                cmd.spawn().map_err(|e| e.to_string())?;
            }
            #[cfg(target_os = "linux")]
            {
                std::process::Command::new("systemctl")
                    .arg("hibernate")
                    .spawn()
                    .map_err(|e| e.to_string())?;
            }
            #[cfg(target_os = "macos")]
            {
                std::process::Command::new("pmset")
                    .arg("sleepnow")
                    .spawn()
                    .map_err(|e| e.to_string())?;
            }
        }
        PostAction::Shutdown => {
            #[cfg(target_os = "windows")]
            {
                use std::os::windows::process::CommandExt;
                let mut cmd = std::process::Command::new("shutdown");
                cmd.args(["/s", "/t", "5"]).creation_flags(0x0800_0000);
                cmd.spawn().map_err(|e| e.to_string())?;
            }
            #[cfg(target_os = "linux")]
            {
                std::process::Command::new("systemctl")
                    .arg("poweroff")
                    .spawn()
                    .map_err(|e| e.to_string())?;
            }
            #[cfg(target_os = "macos")]
            {
                std::process::Command::new("osascript")
                    .args(["-e", "tell app \"System Events\" to shut down"])
                    .spawn()
                    .map_err(|e| e.to_string())?;
            }
        }
        _ => {}
    }
    Ok(())
}

#[tauri::command]
pub async fn get_pending_confirm(
    state: State<'_, Arc<AppState>>,
    req_id: String,
) -> Result<Option<AddDownloadRequest>, String> {
    let map = state.pending_confirms.lock().map_err(|e| e.to_string())?;
    Ok(map.get(&req_id).cloned())
}

#[tauri::command]
pub async fn discard_pending_confirm(
    state: State<'_, Arc<AppState>>,
    req_id: String,
) -> Result<(), String> {
    if let Ok(mut map) = state.pending_confirms.lock() {
        map.remove(&req_id);
    }
    Ok(())
}

#[tauri::command]
pub async fn open_progress_window(
    app: AppHandle,
    id: String,
    title_hint: Option<String>,
) -> Result<(), String> {
    window_manager::open_progress_window(&app, &id, title_hint.as_deref());
    Ok(())
}

#[tauri::command]
pub async fn open_confirm_window_for_request(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    request: AddDownloadRequest,
) -> Result<String, String> {
    let confirm_id = state.insert_pending_confirm(request);
    window_manager::open_confirm_window(&app, &confirm_id);
    Ok(confirm_id)
}

#[tauri::command]
pub async fn show_main_window(app: AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
    Ok(())
}
