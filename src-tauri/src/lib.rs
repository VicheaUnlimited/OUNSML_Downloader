mod cli;
mod commands;
mod events;
mod ipc_server;
mod state;
mod tray;
mod window_manager;

use idm_core::{DownloadManager, Scheduler, SqliteStore};
use state::AppState;
use std::sync::{Arc, Mutex};
use tauri::{Manager, WindowEvent};
use tracing_subscriber::EnvFilter;

fn auto_register_native_host_if_needed(state: &Arc<AppState>, rt: &tokio::runtime::Runtime) {
    let Ok(current_exe) = std::env::current_exe() else {
        return;
    };
    let Some(exe_dir) = current_exe.parent() else {
        return;
    };

    #[cfg(target_os = "windows")]
    let host_name = "idm-native-host.exe";
    #[cfg(not(target_os = "windows"))]
    let host_name = "idm-native-host";

    let host_path = exe_dir.join(host_name);
    if !host_path.exists() {
        if let Ok(mut g) = state.browser_host_status.lock() {
            *g = "Host binary missing".to_string();
        }
        return;
    }

    let status = if idm_native_host::installer::needs_native_host_install(&host_path) {
        let settings = rt.block_on(state.manager.get_settings());
        match idm_native_host::installer::install_native_messaging_hosts(
            &host_path,
            &settings.chromium_extension_ids,
            &settings.firefox_extension_ids,
        ) {
            Ok(_) => "Connected (Auto-registered)".to_string(),
            Err(e) => format!("Registration error: {e}"),
        }
    } else {
        "Connected".to_string()
    };

    if let Ok(mut g) = state.browser_host_status.lock() {
        *g = status;
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let _ = tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")),
        )
        .try_init();

    let data_dir = dirs::data_local_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("IDM_Clone");
    let db_path = data_dir.join("idm_clone.db");

    let store = SqliteStore::open(&db_path).expect("Failed to open IDM Clone SQLite database");

    let rt = tokio::runtime::Runtime::new().expect("Failed to create Tokio runtime");
    let (manager, scheduler, initial_settings) = rt.block_on(async {
        let mgr = DownloadManager::new(store)
            .await
            .expect("Failed to initialize DownloadManager");
        let sched = Scheduler::new(mgr.clone());
        let settings = mgr.get_settings().await;
        (mgr, sched, settings)
    });

    let app_state = Arc::new(AppState {
        manager: manager.clone(),
        scheduler: scheduler.clone(),
        browser_host_status: Mutex::new("Checking...".to_string()),
        is_quitting: std::sync::atomic::AtomicBool::new(false),
        minimize_to_tray: std::sync::atomic::AtomicBool::new(
            initial_settings.minimize_to_tray_on_close,
        ),
        show_progress_on_start: std::sync::atomic::AtomicBool::new(
            initial_settings.show_progress_dialog_on_start,
        ),
        show_complete_dialog: std::sync::atomic::AtomicBool::new(
            initial_settings.show_complete_dialog,
        ),
        pending_confirms: Mutex::new(std::collections::HashMap::new()),
        confirm_seq: std::sync::atomic::AtomicU64::new(1),
    });

    auto_register_native_host_if_needed(&app_state, &rt);

    let startup_args: Vec<String> = std::env::args().collect();
    let startup_cli = cli::CliCommand::parse(&startup_args);
    let minimized_launch = startup_cli.minimized || startup_cli.silent;
    let show_drop_target_on_start = initial_settings.show_drop_target;

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            let cmd = cli::CliCommand::parse(&args);
            let suppress_main = cmd.minimized || cmd.silent;
            if cmd.has_action() {
                let st = app.state::<Arc<AppState>>().inner().clone();
                cli::spawn_cli_command(app.clone(), st, cmd);
            }
            if !suppress_main {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.show();
                    let _ = win.unminimize();
                    let _ = win.set_focus();
                }
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(app_state.clone())
        .on_window_event(|window, event| {
            if window.label() == "main" {
                match event {
                    WindowEvent::CloseRequested { api, .. } => {
                        let st = window.state::<Arc<AppState>>();
                        if !st.is_quitting.load(std::sync::atomic::Ordering::SeqCst)
                            && st.minimize_to_tray.load(std::sync::atomic::Ordering::SeqCst)
                        {
                            api.prevent_close();
                            let _ = window.hide();
                        }
                    }
                    WindowEvent::Destroyed => {
                        if let Some(dt) = window.app_handle().get_webview_window("drop_target") {
                            let _ = dt.close();
                        }
                    }
                    _ => {}
                }
            } else if let Some(req_id) = window.label().strip_prefix("confirm_") {
                if let WindowEvent::Destroyed = event {
                    let st = window.state::<Arc<AppState>>();
                    let req_key = req_id.to_string();
                    if let Ok(mut map) = st.pending_confirms.lock() {
                        map.remove(&req_key);
                    };
                }
            }
        })
        .setup(move |app| {
            let handle = app.handle().clone();
            events::spawn_event_bridge(handle.clone(), app_state.clone());
            ipc_server::spawn_ipc_server(handle.clone(), app_state.clone());
            let _ = tray::setup_tray(&handle, app_state.clone());

            if !minimized_launch {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.show();
                    let _ = win.set_focus();
                }
            }
            if show_drop_target_on_start {
                let h = handle.clone();
                tauri::async_runtime::spawn(async move {
                    let _ = commands::toggle_drop_target(h, true).await;
                });
            }
            if startup_cli.has_action() {
                cli::spawn_cli_command(handle.clone(), app_state.clone(), startup_cli);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::list_downloads,
            commands::get_download_detail,
            commands::add_download,
            commands::start_download,
            commands::pause_download,
            commands::stop_all_downloads,
            commands::delete_downloads,
            commands::refresh_download_address,
            commands::set_download_speed_limit,
            commands::set_global_speed_limit,
            commands::get_settings,
            commands::update_settings,
            commands::list_queues,
            commands::upsert_queue,
            commands::delete_queue,
            commands::start_queue_now,
            commands::stop_queue_now,
            commands::delete_completed_downloads,
            commands::move_download_to_queue,
            commands::update_download_properties,
            commands::check_duplicate_or_exists,
            commands::batch_check_urls,
            commands::preview_remote_zip,
            commands::download_zip_entry,
            commands::list_grabber_projects,
            commands::upsert_grabber_project,
            commands::delete_grabber_project,
            commands::open_downloaded_file,
            commands::open_containing_folder,
            commands::install_update_installer,
            commands::install_browser_integration,
            commands::get_browser_host_status,
            commands::check_for_updates,
            commands::toggle_drop_target,
            commands::submit_dropped_url,
            commands::probe_url_preview,
            commands::scan_site_links,
            commands::add_batch_downloads,
            commands::execute_post_action_exit,
            commands::toggle_speed_limiter,
            commands::list_site_logins,
            commands::upsert_site_login,
            commands::delete_site_login,
            commands::submit_site_login_and_resume,
            commands::redownload_task,
            commands::move_queue_item,
            commands::update_download_completion_options,
            commands::export_ef2,
            commands::import_ef2,
            commands::get_video_tools_status,
            commands::install_video_tools,
            commands::execute_power_action,
            commands::get_pending_confirm,
            commands::discard_pending_confirm,
            commands::open_progress_window,
            commands::open_confirm_window_for_request,
            commands::submit_torrent_file,
            commands::show_main_window,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(move |_app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                scheduler.shutdown();
                manager.shutdown();
                rt.block_on(async {
                    let _ = manager.stop_all().await;
                });
            }
        });
}
