use idm_native_host::installer;

use idm_core::ipc::protocol::{read_extension_sync_file, NativeDownloadRequest, NativeDownloadResponse};
use std::io::{self, Read, Write};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const MAX_FRAME_BYTES: usize = 4 * 1024 * 1024;

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.iter().any(|a| a == "--install") {
        let exe = std::env::current_exe().unwrap_or_else(|_| PathBuf::from("idm-native-host"));
        let chrome_ids: Vec<String> = args
            .windows(2)
            .filter(|w| w[0] == "--chrome-id")
            .map(|w| w[1].clone())
            .collect();
        let ff_ids: Vec<String> = args
            .windows(2)
            .filter(|w| w[0] == "--firefox-id")
            .map(|w| w[1].clone())
            .collect();

        match installer::install_native_messaging_hosts(&exe, &chrome_ids, &ff_ids) {
            Ok(targets) => {
                for t in targets {
                    println!("Installed Native Messaging host for: {t}");
                }
                std::process::exit(0);
            }
            Err(e) => {
                eprintln!("Failed to install Native Messaging hosts: {e}");
                std::process::exit(1);
            }
        }
    }

    if let Err(e) = run_stdio_bridge().await {
        eprintln!("idm-native-host error: {e}");
        std::process::exit(1);
    }
}

async fn run_stdio_bridge() -> io::Result<()> {
    let mut stdin = io::stdin().lock();
    let mut stdout = io::stdout().lock();

    while let Some(raw_msg) = read_framed_sync(&mut stdin)? {
        let req: NativeDownloadRequest = match serde_json::from_slice(&raw_msg) {
            Ok(r) => r,
            Err(e) => {
                let err_resp = NativeDownloadResponse {
                    version: 1,
                    request_id: String::new(),
                    accepted: false,
                    download_id: None,
                    status_message: format!("Invalid JSON payload: {e}"),
                    sync_config: None,
                    ..Default::default()
                };
                write_framed_sync(&mut stdout, &serde_json::to_vec(&err_resp)?)?;
                continue;
            }
        };

        let request_id = req.request_id.clone();
        if req.action.as_deref() == Some("sync_settings") {
            let resp = NativeDownloadResponse {
                version: 1,
                request_id,
                accepted: true,
                download_id: None,
                status_message: "Synced settings from desktop".into(),
                sync_config: read_extension_sync_file(),
                ..Default::default()
            };
            write_framed_sync(&mut stdout, &serde_json::to_vec(&resp)?)?;
            continue;
        }

        let resp = match forward_to_desktop_app(&raw_msg).await {
            Ok(raw_resp) => {
                let mut parsed = serde_json::from_slice::<NativeDownloadResponse>(&raw_resp)
                    .unwrap_or(NativeDownloadResponse {
                        version: 1,
                        request_id,
                        accepted: true,
                        download_id: None,
                        status_message: "Forwarded".into(),
                        sync_config: None,
                        ..Default::default()
                    });
                if parsed.sync_config.is_none() {
                    parsed.sync_config = read_extension_sync_file();
                }
                parsed
            }
            Err(e) => NativeDownloadResponse {
                version: 1,
                request_id,
                accepted: false,
                download_id: None,
                status_message: format!("Desktop app unreachable: {e}"),
                sync_config: read_extension_sync_file(),
                ..Default::default()
            },
        };

        write_framed_sync(&mut stdout, &serde_json::to_vec(&resp)?)?;
    }

    Ok(())
}

pub fn read_framed_sync<R: Read>(reader: &mut R) -> io::Result<Option<Vec<u8>>> {
    let mut len_buf = [0u8; 4];
    match reader.read_exact(&mut len_buf) {
        Ok(()) => {}
        Err(e) if e.kind() == io::ErrorKind::UnexpectedEof => return Ok(None),
        Err(e) => return Err(e),
    }

    let msg_len = u32::from_le_bytes(len_buf) as usize;
    if msg_len == 0 || msg_len > MAX_FRAME_BYTES {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            format!("Invalid frame length: {msg_len}"),
        ));
    }

    let mut buf = vec![0u8; msg_len];
    reader.read_exact(&mut buf)?;
    Ok(Some(buf))
}

pub fn write_framed_sync<W: Write>(writer: &mut W, payload: &[u8]) -> io::Result<()> {
    if payload.len() > MAX_FRAME_BYTES {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "Response exceeds maximum frame length",
        ));
    }
    let len_bytes = (payload.len() as u32).to_le_bytes();
    writer.write_all(&len_bytes)?;
    writer.write_all(payload)?;
    writer.flush()
}

async fn forward_to_desktop_app(payload: &[u8]) -> io::Result<Vec<u8>> {
    match try_ipc_roundtrip(payload).await {
        Ok(resp) => Ok(resp),
        Err(_) => {
            spawn_desktop_app_detached()?;
            let deadline = Instant::now() + Duration::from_secs(6);
            let mut backoff_ms = 100u64;
            loop {
                tokio::time::sleep(Duration::from_millis(backoff_ms)).await;
                if let Ok(resp) = try_ipc_roundtrip(payload).await {
                    return Ok(resp);
                }
                if Instant::now() >= deadline {
                    return Err(io::Error::new(
                        io::ErrorKind::TimedOut,
                        "Timed out waiting for IDM Clone desktop app IPC listener",
                    ));
                }
                backoff_ms = (backoff_ms * 2).min(600);
            }
        }
    }
}

fn spawn_desktop_app_detached() -> io::Result<()> {
    let current = std::env::current_exe()?;
    let parent = current.parent().ok_or_else(|| {
        io::Error::new(io::ErrorKind::NotFound, "Missing executable parent directory")
    })?;

    #[cfg(target_os = "windows")]
    let candidates = [parent.join("idm-clone.exe"), parent.join("app.exe")];
    #[cfg(not(target_os = "windows"))]
    let candidates = [parent.join("idm-clone"), parent.join("app")];

    let target = candidates
        .into_iter()
        .find(|p| p.exists())
        .ok_or_else(|| {
            io::Error::new(
                io::ErrorKind::NotFound,
                "IDM Clone executable not found beside idm-native-host",
            )
        })?;

    let mut cmd = Command::new(target);
    cmd.arg("--minimized")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const DETACHED_PROCESS: u32 = 0x0000_0008;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(DETACHED_PROCESS | CREATE_NO_WINDOW);
    }

    cmd.spawn()?;
    Ok(())
}

#[cfg(target_os = "windows")]
pub fn windows_pipe_name() -> String {
    let user = std::env::var("USERNAME").unwrap_or_else(|_| "user".into());
    let sanitized: String = user
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
        .collect();
    format!(r"\\.\pipe\idm-clone-ipc-{sanitized}")
}

#[cfg(not(target_os = "windows"))]
pub fn unix_socket_path() -> PathBuf {
    let base = dirs::runtime_dir().unwrap_or_else(std::env::temp_dir);
    let user = std::env::var("USER").unwrap_or_else(|_| "user".into());
    base.join(format!("idm-clone-{user}.sock"))
}

#[cfg(target_os = "windows")]
async fn try_ipc_roundtrip(payload: &[u8]) -> io::Result<Vec<u8>> {
    use tokio::net::windows::named_pipe::ClientOptions;

    let pipe_name = windows_pipe_name();
    let mut client = ClientOptions::new().open(&pipe_name)?;
    send_and_recv_async(&mut client, payload).await
}

#[cfg(not(target_os = "windows"))]
async fn try_ipc_roundtrip(payload: &[u8]) -> io::Result<Vec<u8>> {
    use tokio::net::UnixStream;

    let sock_path = unix_socket_path();
    let mut stream = UnixStream::connect(&sock_path).await?;
    send_and_recv_async(&mut stream, payload).await
}

async fn send_and_recv_async<S>(stream: &mut S, payload: &[u8]) -> io::Result<Vec<u8>>
where
    S: AsyncReadExt + AsyncWriteExt + Unpin,
{
    let len_bytes = (payload.len() as u32).to_le_bytes();
    stream.write_all(&len_bytes).await?;
    stream.write_all(payload).await?;
    stream.flush().await?;

    let mut resp_len_buf = [0u8; 4];
    stream.read_exact(&mut resp_len_buf).await?;
    let resp_len = u32::from_le_bytes(resp_len_buf) as usize;
    if resp_len == 0 || resp_len > MAX_FRAME_BYTES {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "Invalid IPC response frame length",
        ));
    }
    let mut resp_buf = vec![0u8; resp_len];
    stream.read_exact(&mut resp_buf).await?;
    Ok(resp_buf)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;
    use std::path::Path;

    #[test]
    fn test_stdio_4byte_le_framing_roundtrip() {
        let original = br#"{"version":1,"requestId":"abc","url":"https://example.com/a.zip"}"#;
        let mut wire = Vec::new();
        write_framed_sync(&mut wire, original).unwrap();
        assert_eq!(
            u32::from_le_bytes([wire[0], wire[1], wire[2], wire[3]]) as usize,
            original.len()
        );

        let mut cursor = Cursor::new(wire);
        let decoded = read_framed_sync(&mut cursor).unwrap().unwrap();
        assert_eq!(decoded, original);
        assert!(read_framed_sync(&mut cursor).unwrap().is_none());
    }

    #[test]
    fn test_manifest_preview_contains_allowed_origins_and_extensions() {
        let (chrome, ff) = installer::render_manifest_preview(
            Path::new("C:\\bin\\idm-native-host.exe"),
            "abcdef123456",
            "idm-clone@example.org",
        );
        assert!(chrome.contains("chrome-extension://abcdef123456/"));
        assert!(ff.contains("idm-clone@example.org"));
    }
}
