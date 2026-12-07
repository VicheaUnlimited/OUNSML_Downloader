use crate::state::AppState;
use crate::window_manager;
use idm_core::AddDownloadRequest;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct CliCommand {
    pub url: Option<String>,
    pub dest_dir: Option<String>,
    pub filename: Option<String>,
    pub silent: bool,
    pub queue_only: bool,
    pub queue_id: Option<String>,
    pub start_queue: Option<String>,
    pub minimized: bool,
}

impl CliCommand {
    /// Parses both GNU-style flags (`--add-url`, `--dest`, `--filename`, `--silent`, `--queue`, `--start-queue`)
    /// and classic IDMan.exe slash flags (`/d`, `/p`, `/f`, `/n`, `/a`, `/s`).
    pub fn parse(args: &[String]) -> Self {
        let mut cmd = Self::default();
        let mut i = 1; // skip executable path
        while i < args.len() {
            let arg = args[i].as_str();
            let lower = arg.to_ascii_lowercase();
            match lower.as_str() {
                "--add-url" | "/d" => {
                    if let Some(val) = args.get(i + 1) {
                        cmd.url = Some(val.clone());
                        i += 1;
                    }
                }
                "--dest" | "/p" => {
                    if let Some(val) = args.get(i + 1) {
                        cmd.dest_dir = Some(val.clone());
                        i += 1;
                    }
                }
                "--filename" | "/f" => {
                    if let Some(val) = args.get(i + 1) {
                        cmd.filename = Some(val.clone());
                        i += 1;
                    }
                }
                "--silent" | "/n" => {
                    cmd.silent = true;
                }
                "--queue" => {
                    cmd.queue_only = true;
                    if let Some(next) = args.get(i + 1) {
                        if !next.starts_with('-') && !next.starts_with('/') {
                            cmd.queue_id = Some(next.clone());
                            i += 1;
                        }
                    }
                }
                "/a" => {
                    cmd.queue_only = true;
                }
                "--start-queue" | "/s" => {
                    if let Some(next) = args.get(i + 1) {
                        if !next.starts_with('-') && !next.starts_with('/') {
                            cmd.start_queue = Some(next.clone());
                            i += 1;
                        } else {
                            cmd.start_queue = Some("default".to_string());
                        }
                    } else {
                        cmd.start_queue = Some("default".to_string());
                    }
                }
                "--minimized" => {
                    cmd.minimized = true;
                }
                _ => {}
            }
            i += 1;
        }
        cmd
    }

    pub fn has_action(&self) -> bool {
        self.url.is_some() || self.start_queue.is_some()
    }
}

pub fn spawn_cli_command(app: AppHandle, state: Arc<AppState>, cmd: CliCommand) {
    tauri::async_runtime::spawn(async move {
        if let Some(url) = cmd.url {
            let req = AddDownloadRequest {
                url,
                filename: cmd.filename.filter(|s| !s.trim().is_empty()),
                dest_dir: cmd.dest_dir.filter(|s| !s.trim().is_empty()),
                category: None,
                headers: None,
                incognito: false,
                max_connections: None,
                speed_limit_bps: None,
                expected_checksum_algo: None,
                expected_checksum_hex: None,
                queue_id: Some(cmd.queue_id.unwrap_or_else(|| "default".to_string())),
                start_immediately: !cmd.queue_only,
                mirrors: Vec::new(),
                description: None,
                on_complete_open_file: false,
                on_complete_open_folder: false,
                video_format: None,
                custom_category: None,
            };

            let settings = state.manager.get_settings().await;
            let should_prompt =
                !cmd.silent && !cmd.queue_only && settings.confirm_before_download;

            if should_prompt {
                let confirm_id = state.insert_pending_confirm(req);
                window_manager::open_confirm_window(&app, &confirm_id);
            } else {
                match state.manager.add_download(req).await {
                    Ok(task) => {
                        if !cmd.silent
                            && !cmd.queue_only
                            && state.show_progress_on_start.load(Ordering::SeqCst)
                        {
                            window_manager::open_progress_window(
                                &app,
                                &task.id,
                                Some(&task.filename),
                            );
                        }
                        let _ = app.emit("browser-download-added", &task);
                    }
                    Err(e) => {
                        tracing::warn!(error = %e, "CLI add_download failed");
                    }
                }
            }
        }

        if let Some(qid) = cmd.start_queue {
            if let Err(e) = state.scheduler.start_queue_now(&qid).await {
                tracing::warn!(queue_id = %qid, error = %e, "CLI start_queue failed");
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_gnu_cli_flags() {
        let args: Vec<String> = vec![
            "idm-clone.exe",
            "--add-url",
            "https://example.com/file.zip",
            "--dest",
            "D:\\Downloads",
            "--filename",
            "custom.zip",
            "--silent",
            "--queue",
            "night",
        ]
        .into_iter()
        .map(String::from)
        .collect();
        let parsed = CliCommand::parse(&args);
        assert_eq!(parsed.url.as_deref(), Some("https://example.com/file.zip"));
        assert_eq!(parsed.dest_dir.as_deref(), Some("D:\\Downloads"));
        assert_eq!(parsed.filename.as_deref(), Some("custom.zip"));
        assert!(parsed.silent);
        assert!(parsed.queue_only);
        assert_eq!(parsed.queue_id.as_deref(), Some("night"));
        assert!(parsed.has_action());
    }

    #[test]
    fn parses_classic_idman_slash_flags() {
        let args: Vec<String> = vec![
            "IDMan.exe",
            "/d",
            "https://example.com/app.exe",
            "/p",
            "C:\\Temp",
            "/f",
            "setup.exe",
            "/n",
            "/a",
            "/s",
        ]
        .into_iter()
        .map(String::from)
        .collect();
        let parsed = CliCommand::parse(&args);
        assert_eq!(parsed.url.as_deref(), Some("https://example.com/app.exe"));
        assert_eq!(parsed.dest_dir.as_deref(), Some("C:\\Temp"));
        assert_eq!(parsed.filename.as_deref(), Some("setup.exe"));
        assert!(parsed.silent);
        assert!(parsed.queue_only);
        assert_eq!(parsed.start_queue.as_deref(), Some("default"));
    }
}
