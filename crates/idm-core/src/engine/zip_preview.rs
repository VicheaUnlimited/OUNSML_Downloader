use crate::engine::merger::resolve_destination_path;
use crate::engine::probe::{build_header_map, probe_url, sanitize_filename};
use crate::error::{CoreError, Result};
use crate::models::{FileCollisionPolicy, ZipEntryPreview};
use reqwest::header::RANGE;
use reqwest::Client;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

const MAX_CD_BYTES: u64 = 16 * 1024 * 1024;
const MAX_SINGLE_ENTRY_UNCOMPRESSED: u64 = 2 * 1024 * 1024 * 1024;

fn le_u16(slice: &[u8], off: usize) -> Option<u16> {
    let b = slice.get(off..off + 2)?;
    Some(u16::from_le_bytes([b[0], b[1]]))
}

fn le_u32(slice: &[u8], off: usize) -> Option<u32> {
    let b = slice.get(off..off + 4)?;
    Some(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
}

fn le_u64(slice: &[u8], off: usize) -> Option<u64> {
    let b = slice.get(off..off + 8)?;
    Some(u64::from_le_bytes([
        b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7],
    ]))
}

async fn fetch_byte_range(
    client: &Client,
    url: &str,
    headers: Option<&HashMap<String, String>>,
    start: u64,
    end: u64,
) -> Result<Vec<u8>> {
    if end < start {
        return Err(CoreError::InvalidInput("Invalid ZIP byte range".into()));
    }
    let mut hmap = build_header_map(headers);
    hmap.insert(
        RANGE,
        format!("bytes={start}-{end}")
            .parse()
            .map_err(|_| CoreError::InvalidInput("Invalid Range header".into()))?,
    );
    let resp = client.get(url).headers(hmap).send().await?;
    let status = resp.status();
    if status.as_u16() == 206 {
        return Ok(resp.bytes().await?.to_vec());
    }
    if status.is_success() {
        let all = resp.bytes().await?;
        let s = start.min(all.len() as u64) as usize;
        let e = (end.saturating_add(1)).min(all.len() as u64) as usize;
        return Ok(all[s..e].to_vec());
    }
    Err(CoreError::InvalidInput(format!(
        "Server refused ZIP range request: HTTP {status}"
    )))
}

/// Parses ZIP Central Directory bytes (`PK\x01\x02`) into preview entries.
pub fn parse_central_directory(cd_bytes: &[u8]) -> Result<Vec<ZipEntryPreview>> {
    let mut entries = Vec::new();
    let mut off = 0usize;
    let mut index = 0u32;

    while off + 46 <= cd_bytes.len() {
        if &cd_bytes[off..off + 4] != b"PK\x01\x02" {
            break;
        }
        let method = le_u16(cd_bytes, off + 10).unwrap_or(0);
        let mut comp_size = le_u32(cd_bytes, off + 20).unwrap_or(0) as u64;
        let mut uncomp_size = le_u32(cd_bytes, off + 24).unwrap_or(0) as u64;
        let name_len = le_u16(cd_bytes, off + 28).unwrap_or(0) as usize;
        let extra_len = le_u16(cd_bytes, off + 30).unwrap_or(0) as usize;
        let comment_len = le_u16(cd_bytes, off + 32).unwrap_or(0) as usize;
        let mut local_off = le_u32(cd_bytes, off + 42).unwrap_or(0) as u64;

        let name_start = off + 46;
        let extra_start = name_start + name_len;
        let next_off = extra_start + extra_len + comment_len;
        if next_off > cd_bytes.len() {
            break;
        }

        let filename = String::from_utf8_lossy(&cd_bytes[name_start..extra_start]).to_string();

        // Handle ZIP64 extended information extra field (0x0001) when 32-bit fields overflow.
        let extra = &cd_bytes[extra_start..extra_start + extra_len];
        let mut epos = 0usize;
        while epos + 4 <= extra.len() {
            let tag = le_u16(extra, epos).unwrap_or(0);
            let sz = le_u16(extra, epos + 2).unwrap_or(0) as usize;
            let body_end = (epos + 4 + sz).min(extra.len());
            if tag == 0x0001 {
                let mut fpos = epos + 4;
                if uncomp_size == 0xFFFF_FFFF && fpos + 8 <= body_end {
                    uncomp_size = le_u64(extra, fpos).unwrap_or(uncomp_size);
                    fpos += 8;
                }
                if comp_size == 0xFFFF_FFFF && fpos + 8 <= body_end {
                    comp_size = le_u64(extra, fpos).unwrap_or(comp_size);
                    fpos += 8;
                }
                if local_off == 0xFFFF_FFFF && fpos + 8 <= body_end {
                    local_off = le_u64(extra, fpos).unwrap_or(local_off);
                }
                break;
            }
            epos = body_end;
        }

        let is_dir = filename.ends_with('/') || filename.ends_with('\\');
        entries.push(ZipEntryPreview {
            index,
            filename,
            compressed_size: comp_size,
            uncompressed_size: uncomp_size,
            compression_method: method,
            local_header_offset: local_off,
            is_dir,
        });
        index += 1;
        off = next_off;
    }

    Ok(entries)
}

/// Locates the ZIP End of Central Directory (including ZIP64 EOCD fallback) within the file tail
/// and returns `(cd_offset, cd_size)`.
pub fn parse_eocd_tail(tail: &[u8], tail_start_offset: u64) -> Result<(u64, u64)> {
    if tail.len() < 22 {
        return Err(CoreError::InvalidInput("Response too small to be a ZIP archive".into()));
    }

    let mut pos = tail.len() - 22;
    loop {
        if &tail[pos..pos + 4] == b"PK\x05\x06" {
            let comment_len = le_u16(tail, pos + 20).unwrap_or(0) as usize;
            if pos + 22 + comment_len <= tail.len() {
                let cd_size_32 = le_u32(tail, pos + 12).unwrap_or(0);
                let cd_off_32 = le_u32(tail, pos + 16).unwrap_or(0);

                // Check for ZIP64 End of Central Directory Locator right before EOCD (20 bytes).
                if (cd_off_32 == 0xFFFF_FFFF || cd_size_32 == 0xFFFF_FFFF) && pos >= 20 {
                    let loc = pos - 20;
                    if &tail[loc..loc + 4] == b"PK\x06\x07" {
                        let eocd64_abs = le_u64(tail, loc + 8).unwrap_or(0);
                        if eocd64_abs >= tail_start_offset {
                            let rel = (eocd64_abs - tail_start_offset) as usize;
                            if rel + 56 <= tail.len() && &tail[rel..rel + 4] == b"PK\x06\x06" {
                                let cd_size_64 = le_u64(tail, rel + 40).unwrap_or(0);
                                let cd_off_64 = le_u64(tail, rel + 48).unwrap_or(0);
                                return Ok((cd_off_64, cd_size_64));
                            }
                        }
                    }
                }

                return Ok((cd_off_32 as u64, cd_size_32 as u64));
            }
        }
        if pos == 0 {
            break;
        }
        pos -= 1;
    }

    Err(CoreError::InvalidInput(
        "ZIP End of Central Directory signature not found".into(),
    ))
}

/// Fetches only the ZIP directory metadata over HTTP Range to list files inside a remote `.zip`.
pub async fn preview_remote_zip(
    client: &Client,
    url: &str,
    headers: Option<&HashMap<String, String>>,
) -> Result<Vec<ZipEntryPreview>> {
    let probe = probe_url(client, url, headers, None).await?;
    let total_size = probe.total_size.ok_or_else(|| {
        CoreError::InvalidInput("Cannot preview ZIP: remote server did not report Content-Length".into())
    })?;
    if !probe.supports_ranges {
        return Err(CoreError::InvalidInput(
            "Cannot preview ZIP: server does not support HTTP Range requests".into(),
        ));
    }
    if total_size < 22 {
        return Err(CoreError::InvalidInput("Remote file is too small to be a ZIP archive".into()));
    }

    let tail_start = total_size.saturating_sub(65_558);
    let tail = fetch_byte_range(client, &probe.final_url, headers, tail_start, total_size - 1).await?;
    let (cd_offset, cd_size) = parse_eocd_tail(&tail, tail_start)?;

    if cd_size == 0 || cd_size > MAX_CD_BYTES || cd_offset.saturating_add(cd_size) > total_size {
        return Err(CoreError::InvalidInput("Invalid or oversized ZIP central directory".into()));
    }

    let cd_bytes = if cd_offset >= tail_start {
        let rel = (cd_offset - tail_start) as usize;
        let end = rel + cd_size as usize;
        if end <= tail.len() {
            tail[rel..end].to_vec()
        } else {
            fetch_byte_range(client, &probe.final_url, headers, cd_offset, cd_offset + cd_size - 1).await?
        }
    } else {
        fetch_byte_range(client, &probe.final_url, headers, cd_offset, cd_offset + cd_size - 1).await?
    };

    parse_central_directory(&cd_bytes)
}

/// Downloads and decompresses a single file entry from a remote `.zip` using HTTP Range.
pub async fn download_zip_entry(
    client: &Client,
    url: &str,
    headers: Option<&HashMap<String, String>>,
    entry: &ZipEntryPreview,
    dest_dir: &Path,
    collision_policy: FileCollisionPolicy,
) -> Result<(String, PathBuf, u64)> {
    if entry.is_dir {
        return Err(CoreError::InvalidInput("Cannot download a directory entry".into()));
    }
    if entry.uncompressed_size > MAX_SINGLE_ENTRY_UNCOMPRESSED {
        return Err(CoreError::InvalidInput("ZIP entry exceeds 2 GiB single-entry extraction limit".into()));
    }
    if entry.compression_method != 0 && entry.compression_method != 8 {
        return Err(CoreError::InvalidInput(format!(
            "Unsupported ZIP compression method {} (supported: Stored=0, Deflate=8)",
            entry.compression_method
        )));
    }

    let hdr_bytes = fetch_byte_range(
        client,
        url,
        headers,
        entry.local_header_offset,
        entry.local_header_offset.saturating_add(29),
    )
    .await?;

    if hdr_bytes.len() < 30 || &hdr_bytes[0..4] != b"PK\x03\x04" {
        return Err(CoreError::InvalidInput("Invalid ZIP local file header signature".into()));
    }

    let name_len = le_u16(&hdr_bytes, 26).unwrap_or(0) as u64;
    let extra_len = le_u16(&hdr_bytes, 28).unwrap_or(0) as u64;
    let payload_start = entry.local_header_offset + 30 + name_len + extra_len;

    let compressed = if entry.compressed_size == 0 {
        Vec::new()
    } else {
        fetch_byte_range(
            client,
            url,
            headers,
            payload_start,
            payload_start + entry.compressed_size - 1,
        )
        .await?
    };

    let leaf_name = entry
        .filename
        .rsplit(['/', '\\'])
        .find(|s| !s.is_empty())
        .unwrap_or("extracted_file.bin");
    let clean_name = sanitize_filename(leaf_name);
    let dest_dir_owned = dest_dir.to_path_buf();
    let method = entry.compression_method;

    tokio::task::spawn_blocking(move || -> Result<(String, PathBuf, u64)> {
        std::fs::create_dir_all(&dest_dir_owned)?;
        let (final_name, final_path) =
            resolve_destination_path(&dest_dir_owned, &clean_name, collision_policy);
        let mut out_file = std::fs::File::create(&final_path)?;

        let written = if method == 0 {
            use std::io::Write;
            out_file.write_all(&compressed)?;
            compressed.len() as u64
        } else {
            let mut decoder = flate2::read::DeflateDecoder::new(&compressed[..]);
            let mut decoded = Vec::new();
            decoder.read_to_end(&mut decoded)?;
            use std::io::Write;
            out_file.write_all(&decoded)?;
            decoded.len() as u64
        };
        out_file.flush()?;
        Ok((final_name, final_path, written))
    })
    .await
    .map_err(|e| CoreError::Internal(e.to_string()))?
}
