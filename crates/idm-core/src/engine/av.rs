use std::path::Path;
use std::process::Command;

/// Executes configured antivirus scanner (default: Windows Defender `MpCmdRun.exe`)
/// against a completed download file.
pub async fn scan_file_with_antivirus(av_command: &str, file_path: &Path) -> String {
    let cmd_str = av_command.trim().to_string();
    if cmd_str.is_empty() {
        return "Skipped (no scanner configured)".to_string();
    }

    let target = file_path.to_path_buf();
    tokio::task::spawn_blocking(move || {
        let exe_path = Path::new(&cmd_str);
        if !exe_path.exists() && cmd_str.contains(['\\', '/']) {
            return "Skipped (scanner binary not found)".to_string();
        }

        let mut cmd = Command::new(&cmd_str);
        if cmd_str.to_ascii_lowercase().contains("mpcmdrun") {
            cmd.args(["-Scan", "-ScanType", "3", "-File"])
                .arg(&target);
        } else {
            cmd.arg(&target);
        }

        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000);
        }

        match cmd.output() {
            Ok(out) if out.status.success() => "Clean".to_string(),
            Ok(out) => format!(
                "Warning (exit {})",
                out.status.code().unwrap_or(-1)
            ),
            Err(e) => format!("Skipped ({e})"),
        }
    })
    .await
    .unwrap_or_else(|_| "Skipped".to_string())
}
