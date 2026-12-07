use crate::state::AppState;
use crate::window_manager;
use idm_core::ipc::protocol::{
    build_extension_sync_config, NativeDownloadRequest, NativeDownloadResponse,
};
use std::io;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const MAX_FRAME_BYTES: usize = 4 * 1024 * 1024;

pub fn spawn_ipc_server(app: AppHandle, state: Arc<AppState>) {
    tauri::async_runtime::spawn(async move {
        if let Err(e) = run_ipc_listener(app, state).await {
            tracing::error!(error = %e, "Native messaging IPC listener stopped");
        }
    });
}

#[cfg(target_os = "windows")]
fn windows_pipe_name() -> String {
    let user = std::env::var("USERNAME").unwrap_or_else(|_| "user".into());
    let sanitized: String = user
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
        .collect();
    format!(r"\\.\pipe\idm-clone-ipc-{sanitized}")
}

#[cfg(not(target_os = "windows"))]
fn unix_socket_path() -> std::path::PathBuf {
    let base = dirs::runtime_dir().unwrap_or_else(std::env::temp_dir);
    let user = std::env::var("USER").unwrap_or_else(|_| "user".into());
    base.join(format!("idm-clone-{user}.sock"))
}

#[cfg(target_os = "windows")]
async fn run_ipc_listener(app: AppHandle, state: Arc<AppState>) -> io::Result<()> {
    use tokio::net::windows::named_pipe::ServerOptions;

    let pipe_name = windows_pipe_name();
    let mut server = {
        let mut created = None;
        for attempt in 0..10 {
            match ServerOptions::new()
                .first_pipe_instance(true)
                .create(&pipe_name)
            {
                Ok(s) => {
                    created = Some(s);
                    break;
                }
                Err(e) => {
                    tracing::warn!(
                        attempt,
                        pipe = %pipe_name,
                        error = %e,
                        "Named pipe busy; retrying IPC listener bind"
                    );
                    tokio::time::sleep(std::time::Duration::from_millis(500)).await;
                }
            }
        }
        match created {
            Some(s) => s,
            None => ServerOptions::new().create(&pipe_name)?,
        }
    };

    tracing::info!(pipe = %pipe_name, "Listening on Windows Named Pipe for browser handoffs");

    loop {
        server.connect().await?;
        let connected = server;
        server = ServerOptions::new().create(&pipe_name)?;

        let app_clone = app.clone();
        let state_clone = state.clone();
        tokio::spawn(async move {
            if let Err(e) = handle_ipc_stream(connected, app_clone, state_clone).await {
                tracing::warn!(error = %e, "IPC client stream error");
            }
        });
    }
}

#[cfg(not(target_os = "windows"))]
async fn run_ipc_listener(app: AppHandle, state: Arc<AppState>) -> io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    use tokio::net::UnixListener;

    let sock_path = unix_socket_path();
    if let Some(parent) = sock_path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    if sock_path.exists() {
        let _ = std::fs::remove_file(&sock_path);
    }

    let listener = UnixListener::bind(&sock_path)?;
    std::fs::set_permissions(&sock_path, std::fs::Permissions::from_mode(0o600))?;
    tracing::info!(path = %sock_path.display(), "Listening on Unix Domain Socket for browser handoffs");

    loop {
        let (stream, _) = listener.accept().await?;
        let app_clone = app.clone();
        let state_clone = state.clone();
        tokio::spawn(async move {
            if let Err(e) = handle_ipc_stream(stream, app_clone, state_clone).await {
                tracing::warn!(error = %e, "IPC client stream error");
            }
        });
    }
}

async fn handle_ipc_stream<S>(
    mut stream: S,
    app: AppHandle,
    state: Arc<AppState>,
) -> io::Result<()>
where
    S: AsyncReadExt + AsyncWriteExt + Unpin,
{
    let mut len_buf = [0u8; 4];
    stream.read_exact(&mut len_buf).await?;
    let msg_len = u32::from_le_bytes(len_buf) as usize;
    if msg_len == 0 || msg_len > MAX_FRAME_BYTES {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "Invalid IPC frame length",
        ));
    }

    let mut payload = vec![0u8; msg_len];
    stream.read_exact(&mut payload).await?;

    let req: NativeDownloadRequest = match serde_json::from_slice(&payload) {
        Ok(r) => r,
        Err(e) => {
            let err_resp = NativeDownloadResponse {
                version: 1,
                request_id: String::new(),
                accepted: false,
                download_id: None,
                status_message: format!("Malformed download request: {e}"),
                sync_config: None,
                ..Default::default()
            };
            write_framed(&mut stream, &serde_json::to_vec(&err_resp)?).await?;
            return Ok(());
        }
    };

    let request_id = req.request_id.clone();

    if req.action.as_deref() == Some("exclude_domain") {
        if let Some(domain) = req.excluded_domain_add.as_deref() {
            let _ = state.manager.append_excluded_domain(domain).await;
        }
        let settings = state.manager.get_settings().await;
        let _ = app.emit("settings-updated", &settings);
        let resp = NativeDownloadResponse {
            version: 1,
            request_id,
            accepted: true,
            download_id: None,
            status_message: "Excluded domain synced".into(),
            sync_config: Some(build_extension_sync_config(&settings)),
            ..Default::default()
        };
        write_framed(&mut stream, &serde_json::to_vec(&resp)?).await?;
        return Ok(());
    }

    if req.action.as_deref() == Some("sync_settings") {
        let settings = state.manager.get_settings().await;
        let resp = NativeDownloadResponse {
            version: 1,
            request_id,
            accepted: true,
            download_id: None,
            status_message: "Synced desktop settings".into(),
            sync_config: Some(build_extension_sync_config(&settings)),
            ..Default::default()
        };
        write_framed(&mut stream, &serde_json::to_vec(&resp)?).await?;
        return Ok(());
    }

    if req.action.as_deref() == Some("download_batch") {
        let settings = state.manager.get_settings().await;
        if let Some(win) = app.get_webview_window("main") {
            let _ = win.show();
            let _ = win.unminimize();
            let _ = win.set_focus();
        }
        let _ = app.emit("browser-open-batch-urls", &req.batch_urls);
        let batch_resp = NativeDownloadResponse {
            version: 1,
            request_id,
            accepted: true,
            download_id: None,
            status_message: format!("Opening {} links in Batch Download", req.batch_urls.len()),
            sync_config: Some(build_extension_sync_config(&settings)),
            ..Default::default()
        };
        write_framed(&mut stream, &serde_json::to_vec(&batch_resp)?).await?;
        return Ok(());
    }

    if req.action.as_deref() == Some("grabber") {
        let settings = state.manager.get_settings().await;
        if let Some(win) = app.get_webview_window("main") {
            let _ = win.show();
            let _ = win.unminimize();
            let _ = win.set_focus();
        }
        let _ = app.emit("browser-open-grabber", &req.url);
        let grab_resp = NativeDownloadResponse {
            version: 1,
            request_id,
            accepted: true,
            download_id: None,
            status_message: "Opening Site Grabber in OUNSML_Downloader".into(),
            sync_config: Some(build_extension_sync_config(&settings)),
            ..Default::default()
        };
        write_framed(&mut stream, &serde_json::to_vec(&grab_resp)?).await?;
        return Ok(());
    }

    if req.action.as_deref() == Some("probe_video") {
        let settings = state.manager.get_settings().await;
        let sync_cfg = Some(build_extension_sync_config(&settings));
        let resp = match req.resolve_url_and_headers() {
            Ok((target_url, merged_headers)) => match state
                .manager
                .probe_preview(&target_url, merged_headers.as_ref(), req.filename.as_deref())
                .await
            {
                Ok(preview) => NativeDownloadResponse {
                    version: 1,
                    request_id,
                    accepted: true,
                    status_message: "Video formats probed".into(),
                    sync_config: sync_cfg,
                    probe_variants: preview.hls_variants,
                    probe_title: Some(preview.filename),
                    video_tools_ready: Some(preview.video_tools_ready),
                    ..Default::default()
                },
                Err(e) => NativeDownloadResponse {
                    version: 1,
                    request_id,
                    accepted: false,
                    status_message: format!("Video probe failed: {e}"),
                    sync_config: sync_cfg,
                    ..Default::default()
                },
            },
            Err(e) => NativeDownloadResponse {
                version: 1,
                request_id,
                accepted: false,
                status_message: format!("Invalid video URL: {e}"),
                sync_config: sync_cfg,
                ..Default::default()
            },
        };
        write_framed(&mut stream, &serde_json::to_vec(&resp)?).await?;
        return Ok(());
    }

    let settings = state.manager.get_settings().await;
    let should_prompt = settings.confirm_before_download && req.start_immediately;
    let sync_cfg = Some(build_extension_sync_config(&settings));

    let resp = match req.into_add_request() {
        Ok(add_req) if should_prompt => {
            let confirm_id = state.insert_pending_confirm(add_req);
            window_manager::open_confirm_window(&app, &confirm_id);
            NativeDownloadResponse {
                version: 1,
                request_id,
                accepted: true,
                download_id: None,
                status_message: "Prompting user in standalone IDM dialog".into(),
                sync_config: sync_cfg,
                ..Default::default()
            }
        }
        Ok(add_req) => match state.manager.add_download(add_req).await {
            Ok(task) => {
                if state.show_progress_on_start.load(Ordering::SeqCst) {
                    window_manager::open_progress_window(&app, &task.id, Some(&task.filename));
                }
                let _ = app.emit("browser-download-added", &task);
                NativeDownloadResponse {
                    version: 1,
                    request_id,
                    accepted: true,
                    download_id: Some(task.id),
                    status_message: "Download accepted by OUNSML_Downloader".into(),
                    sync_config: sync_cfg,
                    ..Default::default()
                }
            }
            Err(e) => NativeDownloadResponse {
                version: 1,
                request_id,
                accepted: false,
                download_id: None,
                status_message: format!("Failed to add download: {e}"),
                sync_config: sync_cfg,
                ..Default::default()
            },
        },
        Err(e) => NativeDownloadResponse {
            version: 1,
            request_id,
            accepted: false,
            download_id: None,
            status_message: format!("Rejected download request: {e}"),
            sync_config: sync_cfg,
            ..Default::default()
        },
    };

    write_framed(&mut stream, &serde_json::to_vec(&resp)?).await?;
    Ok(())
}

async fn write_framed<S>(stream: &mut S, bytes: &[u8]) -> io::Result<()>
where
    S: AsyncWriteExt + Unpin,
{
    let len_bytes = (bytes.len() as u32).to_le_bytes();
    stream.write_all(&len_bytes).await?;
    stream.write_all(bytes).await?;
    stream.flush().await
}
