use crate::engine::checksum::{verify_hex_match, StreamHasher};
use crate::error::{CoreError, Result};
use crate::models::{ChecksumAlgo, FileCollisionPolicy, Segment};
use std::fs::{self, File};
use std::io::{BufReader, BufWriter, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

pub struct MergeOutput {
    pub final_filename: String,
    pub final_path: PathBuf,
    pub total_bytes: u64,
    pub computed_checksum_hex: String,
}

/// Validates segment contiguity, merges `.part` chunks into a staging file while streaming
/// hash calculation, verifies expected MD5/SHA-256 if provided, atomically renames to the
/// final destination, and removes the temporary chunk folder.
pub async fn merge_and_verify_segments(
    download_id: String,
    filename: String,
    dest_dir: PathBuf,
    temp_dir: PathBuf,
    total_size: Option<u64>,
    mut segments: Vec<Segment>,
    checksum_algo: Option<ChecksumAlgo>,
    expected_checksum_hex: Option<String>,
    collision_policy: FileCollisionPolicy,
    merged_bytes_progress: Arc<AtomicU64>,
) -> Result<MergeOutput> {
    tokio::task::spawn_blocking(move || {
        if segments.is_empty() {
            return Err(CoreError::Contiguity("No segments to merge".into()));
        }

        segments.sort_by_key(|s| s.start_byte);

        // Verify contiguous byte ranges and on-disk chunk lengths.
        let task_temp_dir = temp_dir.join(&download_id);
        let mut expected_cursor = 0u64;
        for seg in &segments {
            if seg.start_byte != expected_cursor {
                return Err(CoreError::Contiguity(format!(
                    "Segment {} starts at {}, expected {}",
                    seg.segment_index, seg.start_byte, expected_cursor
                )));
            }
            let part_path = task_temp_dir.join(&seg.temp_filename);
            let meta = fs::metadata(&part_path).map_err(|e| {
                CoreError::Contiguity(format!(
                    "Missing temporary segment file {}: {e}",
                    part_path.display()
                ))
            })?;

            let expected_len = match seg.end_byte {
                Some(end) => {
                    if end < seg.start_byte {
                        return Err(CoreError::Contiguity(format!(
                            "Invalid segment {} range {}..{}",
                            seg.segment_index, seg.start_byte, end
                        )));
                    }
                    end - seg.start_byte + 1
                }
                None => seg.downloaded_bytes,
            };

            if meta.len() != expected_len {
                return Err(CoreError::Contiguity(format!(
                    "Segment {} file length {} != expected {}",
                    seg.segment_index,
                    meta.len(),
                    expected_len
                )));
            }
            expected_cursor = expected_cursor.saturating_add(expected_len);
        }

        if let Some(known_total) = total_size {
            if expected_cursor != known_total {
                return Err(CoreError::Contiguity(format!(
                    "Merged length {expected_cursor} != expected total size {known_total}"
                )));
            }
        }

        fs::create_dir_all(&dest_dir)?;

        let short_id: String = download_id.chars().take(8).collect();
        let staging_path = dest_dir.join(format!(".{filename}.{short_id}.assembling"));
        let algo = checksum_algo.unwrap_or(ChecksumAlgo::Sha256);
        let mut hasher = StreamHasher::new(algo);

        {
            let out_file = File::create(&staging_path)?;
            let mut writer = BufWriter::with_capacity(1024 * 1024, out_file);
            let mut buf = vec![0u8; 1024 * 1024];

            for seg in &segments {
                let part_path = task_temp_dir.join(&seg.temp_filename);
                let in_file = File::open(&part_path)?;
                let mut reader = BufReader::with_capacity(1024 * 1024, in_file);

                loop {
                    let read_n = reader.read(&mut buf)?;
                    if read_n == 0 {
                        break;
                    }
                    writer.write_all(&buf[..read_n])?;
                    hasher.update(&buf[..read_n]);
                    merged_bytes_progress.fetch_add(read_n as u64, Ordering::Relaxed);
                }
            }

            writer.flush()?;
            let inner = writer
                .into_inner()
                .map_err(|e| CoreError::Io(e.into_error()))?;
            inner.sync_all()?;
        }

        let actual_hex = hasher.finalize_hex();
        if let Some(expected_hex) = expected_checksum_hex.as_deref().filter(|s| !s.trim().is_empty())
        {
            if !verify_hex_match(expected_hex, &actual_hex) {
                let quarantined = dest_dir.join(format!("{filename}.{short_id}.corrupted"));
                let _ = fs::rename(&staging_path, &quarantined);
                return Err(CoreError::ChecksumMismatch {
                    algo: algo.as_str().to_string(),
                    expected: expected_hex.trim().to_ascii_lowercase(),
                    actual: actual_hex,
                });
            }
        }

        let (final_filename, final_path) =
            resolve_destination_path(&dest_dir, &filename, collision_policy);

        if collision_policy == FileCollisionPolicy::Overwrite && final_path.exists() {
            let _ = fs::remove_file(&final_path);
        }
        fs::rename(&staging_path, &final_path)?;

        // Clean up temporary segment directory only after final atomic rename succeeds.
        let _ = fs::remove_dir_all(&task_temp_dir);

        Ok(MergeOutput {
            final_filename,
            final_path,
            total_bytes: expected_cursor,
            computed_checksum_hex: actual_hex,
        })
    })
    .await
    .map_err(|e| CoreError::Internal(format!("Merge task join error: {e}")))?
}

pub fn resolve_destination_path(
    dest_dir: &Path,
    filename: &str,
    policy: FileCollisionPolicy,
) -> (String, PathBuf) {
    let direct = dest_dir.join(filename);
    if policy == FileCollisionPolicy::Overwrite || !direct.exists() {
        return (filename.to_string(), direct);
    }

    let path_obj = Path::new(filename);
    let stem = path_obj
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(filename);
    let ext = path_obj.extension().and_then(|e| e.to_str());

    for idx in 1..10_000 {
        let candidate_name = match ext {
            Some(e) => format!("{stem} ({idx}).{e}"),
            None => format!("{stem} ({idx})"),
        };
        let candidate_path = dest_dir.join(&candidate_name);
        if !candidate_path.exists() {
            return (candidate_name, candidate_path);
        }
    }

    let fallback = format!("{filename}.{}", chrono::Utc::now().timestamp());
    (fallback.clone(), dest_dir.join(fallback))
}
