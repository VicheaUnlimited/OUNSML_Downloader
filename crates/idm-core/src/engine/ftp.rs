use crate::engine::throttle::HierarchicalThrottler;
use crate::error::{CoreError, Result};
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncSeekExt, AsyncWriteExt, BufReader, BufWriter, SeekFrom};
use tokio::net::TcpStream;
use tokio_util::sync::CancellationToken;
use url::Url;

/// Downloads a file from an `ftp://` URL using RFC 959 PASV + REST resume + binary `RETR`.
pub async fn download_ftp_file(
    raw_url: &str,
    fallback_creds: Option<(String, String)>,
    dest_path: &Path,
    throttler: HierarchicalThrottler,
    downloaded_counter: Arc<AtomicU64>,
    cancel: CancellationToken,
) -> Result<u64> {
    let parsed = Url::parse(raw_url)
        .map_err(|e| CoreError::InvalidInput(format!("Invalid FTP URL: {e}")))?;
    if parsed.scheme() != "ftp" {
        return Err(CoreError::InvalidInput("Expected ftp:// URL".into()));
    }

    let host = parsed
        .host_str()
        .ok_or_else(|| CoreError::InvalidInput("Missing FTP host".into()))?
        .to_string();
    let port = parsed.port().unwrap_or(21);
    let remote_path = parsed.path().to_string();

    let (username, password) = if !parsed.username().is_empty() {
        (
            parsed.username().to_string(),
            parsed.password().unwrap_or("anonymous@idm").to_string(),
        )
    } else if let Some((u, p)) = fallback_creds {
        (u, p)
    } else {
        ("anonymous".to_string(), "anonymous@idm".to_string())
    };

    let ctrl_stream = TcpStream::connect((host.as_str(), port)).await?;
    let (ctrl_r, mut ctrl_w) = ctrl_stream.into_split();
    let mut reader = BufReader::new(ctrl_r);

    expect_code(&mut reader, &[220]).await?;
    send_cmd(&mut ctrl_w, &format!("USER {username}")).await?;
    let code = read_ftp_reply(&mut reader).await?;
    if code == 331 {
        send_cmd(&mut ctrl_w, &format!("PASS {password}")).await?;
        expect_code(&mut reader, &[230]).await?;
    } else if code != 230 {
        return Err(CoreError::HttpStatus {
            status: 401,
            message: format!("FTP login rejected with code {code}"),
            retry_after: None,
            classification: crate::error::ErrorClassification::AuthOrMissing,
        });
    }

    send_cmd(&mut ctrl_w, "TYPE I").await?;
    expect_code(&mut reader, &[200]).await?;

    // Determine remote file size when server supports SIZE.
    send_cmd(&mut ctrl_w, &format!("SIZE {remote_path}")).await?;
    let (_size_code, size_line) = read_ftp_reply_line(&mut reader).await?;
    let _remote_size = size_line
        .split_whitespace()
        .nth(1)
        .and_then(|s| s.parse::<u64>().ok());

    send_cmd(&mut ctrl_w, "PASV").await?;
    let (pasv_code, pasv_line) = read_ftp_reply_line(&mut reader).await?;
    if pasv_code != 227 {
        return Err(CoreError::Internal(format!(
            "FTP server did not accept PASV: {pasv_line}"
        )));
    }
    let (data_host, data_port) = parse_pasv_addr(&pasv_line)?;

    if let Some(parent) = dest_path.parent() {
        tokio::fs::create_dir_all(parent).await?;
    }
    let part_path = dest_path.with_extension(format!(
        "{}.ftppart",
        dest_path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("bin")
    ));

    let mut file = tokio::fs::OpenOptions::new()
        .create(true)
        .write(true)
        .read(true)
        .open(&part_path)
        .await?;
    let existing_len = file.metadata().await?.len();
    if existing_len > 0 {
        send_cmd(&mut ctrl_w, &format!("REST {existing_len}")).await?;
        let (rest_code, _) = read_ftp_reply_line(&mut reader).await?;
        if rest_code != 350 {
            file.set_len(0).await?;
            file.seek(SeekFrom::Start(0)).await?;
            downloaded_counter.store(0, Ordering::Release);
        } else {
            file.seek(SeekFrom::Start(existing_len)).await?;
            downloaded_counter.store(existing_len, Ordering::Release);
        }
    }

    let mut data_stream = TcpStream::connect((data_host.as_str(), data_port)).await?;
    let _ = data_stream.set_nodelay(true);
    send_cmd(&mut ctrl_w, &format!("RETR {remote_path}")).await?;
    expect_code(&mut reader, &[125, 150]).await?;

    let mut writer = BufWriter::with_capacity(512 * 1024, file);
    let mut buf = vec![0u8; 512 * 1024];

    loop {
        let n = tokio::select! {
            _ = cancel.cancelled() => {
                writer.flush().await?;
                return Err(CoreError::Cancelled);
            }
            res = data_stream.read(&mut buf) => res?,
        };
        if n == 0 {
            break;
        }
        throttler.acquire(n).await;
        writer.write_all(&buf[..n]).await?;
        downloaded_counter.fetch_add(n as u64, Ordering::Relaxed);
    }

    writer.flush().await?;
    drop(writer);
    drop(data_stream);

    let _ = expect_code(&mut reader, &[226, 250]).await;
    let _ = send_cmd(&mut ctrl_w, "QUIT").await;

    let final_len = tokio::fs::metadata(&part_path).await?.len();
    if dest_path.exists() {
        let _ = tokio::fs::remove_file(dest_path).await;
    }
    tokio::fs::rename(&part_path, dest_path).await?;
    Ok(final_len)
}

async fn send_cmd<W: AsyncWriteExt + Unpin>(w: &mut W, cmd: &str) -> Result<()> {
    w.write_all(format!("{cmd}\r\n").as_bytes()).await?;
    w.flush().await?;
    Ok(())
}

async fn read_ftp_reply<R: AsyncBufReadExt + Unpin>(r: &mut R) -> Result<u16> {
    let (code, _) = read_ftp_reply_line(r).await?;
    Ok(code)
}

async fn read_ftp_reply_line<R: AsyncBufReadExt + Unpin>(r: &mut R) -> Result<(u16, String)> {
    let mut line = String::new();
    loop {
        line.clear();
        let n = r.read_line(&mut line).await?;
        if n == 0 {
            return Err(CoreError::Internal("FTP control connection closed unexpectedly".into()));
        }
        let trimmed = line.trim_end_matches(['\r', '\n']).to_string();
        if trimmed.len() >= 3 {
            if let Ok(code) = trimmed[..3].parse::<u16>() {
                if trimmed.as_bytes().get(3) != Some(&b'-') {
                    return Ok((code, trimmed));
                }
            }
        }
    }
}

async fn expect_code<R: AsyncBufReadExt + Unpin>(r: &mut R, allowed: &[u16]) -> Result<u16> {
    let (code, line) = read_ftp_reply_line(r).await?;
    if allowed.contains(&code) {
        Ok(code)
    } else {
        Err(CoreError::Internal(format!(
            "Unexpected FTP reply {code}: {line}"
        )))
    }
}

pub fn parse_pasv_addr(line: &str) -> Result<(String, u16)> {
    let start = line
        .find('(')
        .ok_or_else(|| CoreError::Internal("Invalid PASV response".into()))?;
    let end = line[start + 1..]
        .find(')')
        .ok_or_else(|| CoreError::Internal("Invalid PASV response".into()))?;
    let nums: Vec<u16> = line[start + 1..start + 1 + end]
        .split(',')
        .filter_map(|s| s.trim().parse::<u16>().ok())
        .collect();
    if nums.len() != 6 {
        return Err(CoreError::Internal("Malformed PASV tuple".into()));
    }
    let ip = format!("{}.{}.{}.{}", nums[0], nums[1], nums[2], nums[3]);
    let port = (nums[4] << 8) | nums[5];
    Ok((ip, port))
}
