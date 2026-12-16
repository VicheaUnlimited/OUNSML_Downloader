use crate::state::AppState;
use crate::window_manager;
use idm_core::{DownloadStatus, EngineEvent, PostAction};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use tauri::window::{ProgressBarState, ProgressBarStatus};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_opener::OpenerExt;

fn apply_window_progress(
    app: &AppHandle,
    label: &str,
    status: ProgressBarStatus,
    progress: Option<u64>,
) {
    if let Some(win) = app.get_webview_window(label) {
        let _ = win.set_progress_bar(ProgressBarState {
            status: Some(status),
            progress,
        });
    }
}

fn compute_aggregate_taskbar_state(
    tracked: &HashMap<String, (u64, Option<u64>, DownloadStatus)>,
) -> (u8, ProgressBarStatus, Option<u64>) {
    let mut sum_downloaded: u64 = 0;
    let mut sum_total: u64 = 0;
    let mut active_count: usize = 0;
    let mut known_total_count: usize = 0;

    for (dl, total, status) in tracked.values() {
        if status.is_active() {
            active_count += 1;
            sum_downloaded = sum_downloaded.saturating_add(*dl);
            if let Some(t) = total.filter(|&v| v > 0) {
                sum_total = sum_total.saturating_add(t);
                known_total_count += 1;
            }
        }
    }

    if active_count == 0 {
        return (0, ProgressBarStatus::None, None);
    }
    if known_total_count > 0 && sum_total > 0 {
        let pct = sum_downloaded.saturating_mul(100) / sum_total;
        (1, ProgressBarStatus::Normal, Some(pct.min(100)))
    } else {
        (2, ProgressBarStatus::Indeterminate, None)
    }
}

pub fn spawn_event_bridge(app: AppHandle, state: Arc<AppState>) {
    let mut mgr_rx = state.manager.subscribe();
    let app_mgr = app.clone();
    let state_mgr = state.clone();
    tauri::async_runtime::spawn(async move {
        let mut handled_complete: HashSet<String> = HashSet::new();
        let mut tracked: HashMap<String, (u64, Option<u64>, DownloadStatus)> = HashMap::new();
        let mut last_main_bar: (u8, Option<u64>) = (0, None);

        while let Ok(event) = mgr_rx.recv().await {
            match &event {
                EngineEvent::TaskUpdated { task } => {
                    if task.status.is_active() {
                        tracked.insert(
                            task.id.clone(),
                            (task.downloaded_bytes, task.total_size, task.status),
                        );
                    } else {
                        tracked.remove(&task.id);
                    }

                    let prog_label = window_manager::progress_window_label(&task.id);
                    match task.status {
                        DownloadStatus::Paused => {
                            let pct = task
                                .total_size
                                .filter(|&t| t > 0)
                                .map(|t| (task.downloaded_bytes.saturating_mul(100) / t).min(100));
                            apply_window_progress(
                                &app_mgr,
                                &prog_label,
                                ProgressBarStatus::Paused,
                                pct,
                            );
                        }
                        DownloadStatus::Error => {
                            let pct = task
                                .total_size
                                .filter(|&t| t > 0)
                                .map(|t| (task.downloaded_bytes.saturating_mul(100) / t).min(100));
                            apply_window_progress(
                                &app_mgr,
                                &prog_label,
                                ProgressBarStatus::Error,
                                pct,
                            );
                        }
                        DownloadStatus::Completed | DownloadStatus::Cancelled => {
                            apply_window_progress(
                                &app_mgr,
                                &prog_label,
                                ProgressBarStatus::None,
                                None,
                            );
                        }
                        _ => {}
                    }

                    if task.status != DownloadStatus::Completed {
                        handled_complete.remove(&task.id);
                    } else if handled_complete.insert(task.id.clone()) {
                        window_manager::close_window_if_open(&app_mgr, &prog_label);
                        let file_path = PathBuf::from(&task.dest_dir).join(&task.filename);
                        if task.on_complete_open_folder {
                            if file_path.exists() {
                                let _ = app_mgr.opener().reveal_item_in_dir(&file_path);
                            } else {
                                let _ = app_mgr.opener().open_path(&task.dest_dir, None::<&str>);
                            }
                        }
                        if task.on_complete_open_file && file_path.exists() {
                            #[cfg(target_os = "windows")]
                            {
                                let is_exec = file_path.extension().and_then(|e| e.to_str()).is_some_and(|e| {
                                    e.eq_ignore_ascii_case("exe") || e.eq_ignore_ascii_case("msi")
                                });
                                if is_exec {
                                    use std::os::windows::process::CommandExt;
                                    let mut cmd = std::process::Command::new("powershell.exe");
                                    cmd.args([
                                        "-NoProfile",
                                        "-WindowStyle",
                                        "Hidden",
                                        "-Command",
                                        "Start-Process -FilePath $env:OUNSML_INSTALLER_PATH",
                                    ])
                                    .env("OUNSML_INSTALLER_PATH", &file_path)
                                    .creation_flags(0x0800_0000);
                                    let _ = cmd.spawn();
                                } else {
                                    let _ = app_mgr
                                        .opener()
                                        .open_path(file_path.to_string_lossy().to_string(), None::<&str>);
                                }
                            }
                            #[cfg(not(target_os = "windows"))]
                            let _ = app_mgr
                                .opener()
                                .open_path(file_path.to_string_lossy().to_string(), None::<&str>);
                        }
                        if state_mgr.show_complete_dialog.load(Ordering::SeqCst) {
                            window_manager::open_complete_window(
                                &app_mgr,
                                &task.id,
                                Some(&task.filename),
                            );
                        }
                    }

                    let (key, status, pct) = compute_aggregate_taskbar_state(&tracked);
                    if (key, pct) != last_main_bar {
                        last_main_bar = (key, pct);
                        apply_window_progress(&app_mgr, "main", status, pct);
                    }
                }
                EngineEvent::ProgressBatch { snapshots } => {
                    for snap in snapshots {
                        if snap.status.is_active() {
                            tracked.insert(
                                snap.download_id.clone(),
                                (snap.downloaded_bytes, snap.total_size, snap.status),
                            );
                        } else {
                            tracked.remove(&snap.download_id);
                        }
                        let prog_label = window_manager::progress_window_label(&snap.download_id);
                        if let Some(t) = snap.total_size.filter(|&v| v > 0) {
                            let pct = (snap.downloaded_bytes.saturating_mul(100) / t).min(100);
                            apply_window_progress(
                                &app_mgr,
                                &prog_label,
                                ProgressBarStatus::Normal,
                                Some(pct),
                            );
                        } else {
                            apply_window_progress(
                                &app_mgr,
                                &prog_label,
                                ProgressBarStatus::Indeterminate,
                                None,
                            );
                        }
                    }

                    let (key, status, pct) = compute_aggregate_taskbar_state(&tracked);
                    if (key, pct) != last_main_bar {
                        last_main_bar = (key, pct);
                        apply_window_progress(&app_mgr, "main", status, pct);
                    }
                }
                EngineEvent::TaskRemoved { download_id } => {
                    tracked.remove(download_id);
                    let (key, status, pct) = compute_aggregate_taskbar_state(&tracked);
                    if (key, pct) != last_main_bar {
                        last_main_bar = (key, pct);
                        apply_window_progress(&app_mgr, "main", status, pct);
                    }
                }
                _ => {}
            }
            let _ = app_mgr.emit("engine-event", &event);
        }
    });

    let mut sched_rx = state.scheduler.subscribe();
    let state_sched = state;
    tauri::async_runtime::spawn(async move {
        while let Ok(event) = sched_rx.recv().await {
            if let EngineEvent::QueueCompleted {
                queue_id,
                post_action,
            } = &event
            {
                if *post_action == PostAction::Command {
                    if let Ok(queues) = state_sched.scheduler.list_queues().await {
                        if let Some(q) = queues.into_iter().find(|q| &q.id == queue_id) {
                            if let Some(cmd_str) =
                                q.post_command.as_deref().map(str::trim).filter(|s| !s.is_empty())
                            {
                                run_post_command(cmd_str.to_string());
                            }
                        }
                    }
                }
                let _ = app.emit("engine-event", &event);
            }
        }
    });
}

fn run_post_command(cmd_str: String) {
    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            let mut cmd = std::process::Command::new("cmd");
            cmd.args(["/C", &cmd_str]).creation_flags(0x0800_0000);
            let _ = cmd.spawn();
        }
        #[cfg(not(target_os = "windows"))]
        {
            let _ = std::process::Command::new("sh")
                .args(["-c", &cmd_str])
                .spawn();
        }
    });
}
