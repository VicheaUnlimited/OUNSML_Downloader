use crate::engine::probe::build_header_map;
use crate::engine::retry::RetryPolicy;
use crate::engine::splitter::LiveSegment;
use crate::engine::throttle::HierarchicalThrottler;
use crate::error::{classify_http_status, parse_retry_after, CoreError, Result};
use crate::models::SegmentStatus;
use reqwest::header::{ETAG, IF_RANGE, LAST_MODIFIED, RANGE};
use reqwest::Client;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Instant;
use tokio::fs::OpenOptions;
use tokio::io::{AsyncSeekExt, AsyncWriteExt, BufWriter, SeekFrom};
use tokio_util::sync::CancellationToken;

pub struct WorkerContext {
    pub client: Client,
    pub fallback_client: Option<Client>,
    pub url: String,
    pub mirrors: Vec<String>,
    pub headers: Option<HashMap<String, String>>,
    pub temp_dir: PathBuf,
    pub download_id: String,
    pub supports_ranges: bool,
    pub etag: Option<String>,
    pub last_modified: Option<String>,
    pub throttler: HierarchicalThrottler,
    pub retry_policy: RetryPolicy,
    pub cancel_token: CancellationToken,
}

/// Streams a single segment to `<temp_dir>/<download_id>/<seg.temp_filename>` with range
/// resume, hierarchical throttling, dynamic `end_byte` clamping, and exponential backoff.
pub async fn run_segment_worker(ctx: WorkerContext, seg: Arc<LiveSegment>) -> Result<()> {
    let task_temp_dir = ctx.temp_dir.join(&ctx.download_id);
    tokio::fs::create_dir_all(&task_temp_dir).await?;
    let part_path = task_temp_dir.join(&seg.temp_filename);

    let initial_written = seg.downloaded_bytes.load(Ordering::Acquire);
    let initial_end = seg.end_byte.load(Ordering::Acquire);
    if initial_end != u64::MAX && seg.start_byte.saturating_add(initial_written) > initial_end {
        seg.flushed_bytes.store(initial_written, Ordering::Release);
        seg.speed_bps.store(0, Ordering::Release);
        seg.set_status(SegmentStatus::Completed);
        return Ok(());
    }

    seg.set_status(SegmentStatus::Active);

    let file = OpenOptions::new()
        .create(true)
        .write(true)
        .read(true)
        .open(&part_path)
        .await?;
    let actual_disk_len = file.metadata().await?.len();
    let resume_offset = actual_disk_len.min(initial_written);
    if actual_disk_len != resume_offset {
        file.set_len(resume_offset).await?;
    }
    seg.downloaded_bytes.store(resume_offset, Ordering::Release);
    seg.flushed_bytes.store(resume_offset, Ordering::Release);

    let mut file = file;
    file.seek(SeekFrom::Start(resume_offset)).await?;
    let mut writer = BufWriter::with_capacity(512 * 1024, file);

    let mut candidate_urls = Vec::with_capacity(1 + ctx.mirrors.len());
    candidate_urls.push(ctx.url.clone());
    for m in &ctx.mirrors {
        let trimmed = m.trim();
        if !trimmed.is_empty() && !candidate_urls.iter().any(|existing| existing == trimmed) {
            candidate_urls.push(trimmed.to_string());
        }
    }
    let mut url_idx = 0usize;
    let mut mirror_failovers = 0usize;
    let mut attempt = 0u32;
    let mut use_fallback_client = false;

    loop {
        if ctx.cancel_token.is_cancelled() {
            let _ = flush_and_record(&mut writer, &seg).await;
            seg.speed_bps.store(0, Ordering::Release);
            seg.set_status(SegmentStatus::Paused);
            return Err(CoreError::Cancelled);
        }

        let current_written = seg.downloaded_bytes.load(Ordering::Acquire);
        let allowed_end = seg.end_byte.load(Ordering::Acquire);
        let req_start = seg.start_byte.saturating_add(current_written);

        if allowed_end != u64::MAX && req_start > allowed_end {
            flush_and_record(&mut writer, &seg).await?;
            seg.speed_bps.store(0, Ordering::Release);
            seg.set_status(SegmentStatus::Completed);
            return Ok(());
        }

        let active_client = if use_fallback_client {
            ctx.fallback_client.as_ref().unwrap_or(&ctx.client)
        } else {
            &ctx.client
        };
        let active_url = &candidate_urls[url_idx];
        let res = stream_attempt(&ctx, active_client, active_url, &seg, &mut writer, req_start).await;
        match res {
            Ok(()) => {
                flush_and_record(&mut writer, &seg).await?;
                seg.speed_bps.store(0, Ordering::Release);
                seg.set_status(SegmentStatus::Completed);
                return Ok(());
            }
            Err(CoreError::Cancelled) => {
                let _ = flush_and_record(&mut writer, &seg).await;
                seg.speed_bps.store(0, Ordering::Release);
                seg.set_status(SegmentStatus::Paused);
                return Err(CoreError::Cancelled);
            }
            Err(err) => {
                let _ = flush_and_record(&mut writer, &seg).await;
                seg.speed_bps.store(0, Ordering::Release);

                if !use_fallback_client
                    && ctx.fallback_client.is_some()
                    && matches!(
                        err,
                        CoreError::Http(_)
                            | CoreError::HttpStatus {
                                status: 400 | 426 | 505,
                                ..
                            }
                    )
                {
                    use_fallback_client = true;
                    seg.retry_count.fetch_add(1, Ordering::Relaxed);
                    tracing::info!(
                        download_id = %ctx.download_id,
                        segment = seg.segment_index,
                        "Switching segment worker to HTTP/2 fallback client"
                    );
                    continue;
                }

                let can_failover_mirror = candidate_urls.len() > 1
                    && mirror_failovers + 1 < candidate_urls.len()
                    && !matches!(
                        err,
                        CoreError::HttpStatus { status: 401 | 407, .. }
                            | CoreError::ValidatorMismatch(_)
                    );

                if can_failover_mirror {
                    mirror_failovers += 1;
                    url_idx = (url_idx + 1) % candidate_urls.len();
                    seg.retry_count.fetch_add(1, Ordering::Relaxed);
                    tracing::warn!(
                        download_id = %ctx.download_id,
                        segment = seg.segment_index,
                        next_url = %candidate_urls[url_idx],
                        error = %err,
                        "Failing over segment to mirror URL"
                    );
                    continue;
                }

                if candidate_urls.len() > 1 {
                    url_idx = (url_idx + 1) % candidate_urls.len();
                }

                if err.is_retryable() && attempt < ctx.retry_policy.max_retries {
                    let delay = ctx.retry_policy.next_delay(attempt, err.retry_after());
                    attempt += 1;
                    seg.retry_count.fetch_add(1, Ordering::Relaxed);
                    tracing::warn!(
                        download_id = %ctx.download_id,
                        segment = seg.segment_index,
                        attempt,
                        delay_ms = delay.as_millis() as u64,
                        error = %err,
                        "Retrying segment after backoff"
                    );
                    tokio::select! {
                        _ = ctx.cancel_token.cancelled() => {
                            seg.set_status(SegmentStatus::Paused);
                            return Err(CoreError::Cancelled);
                        }
                        _ = tokio::time::sleep(delay) => {}
                    }
                    continue;
                }

                seg.set_status(SegmentStatus::Failed);
                return Err(err);
            }
        }
    }
}

async fn stream_attempt(
    ctx: &WorkerContext,
    client: &Client,
    target_url: &str,
    seg: &Arc<LiveSegment>,
    writer: &mut BufWriter<tokio::fs::File>,
    req_start: u64,
) -> Result<()> {
    let mut header_map = build_header_map(ctx.headers.as_ref());
    let allowed_end = seg.end_byte.load(Ordering::Acquire);

    if ctx.supports_ranges {
        let range_header = if allowed_end == u64::MAX {
            format!("bytes={req_start}-")
        } else {
            format!("bytes={req_start}-{allowed_end}")
        };
        header_map.insert(
            RANGE,
            range_header
                .parse()
                .map_err(|_| CoreError::InvalidInput("Invalid Range header".into()))?,
        );

        if req_start > 0 {
            if let Some(validator) = ctx.etag.as_deref().or(ctx.last_modified.as_deref()) {
                if let Ok(val) = validator.parse() {
                    header_map.insert(IF_RANGE, val);
                }
            }
        }
    }

    let mut resp = tokio::select! {
        _ = ctx.cancel_token.cancelled() => return Err(CoreError::Cancelled),
        r = client.get(target_url).headers(header_map).send() => r?,
    };

    let status = resp.status();
    if !status.is_success() && status.as_u16() != 206 {
        let retry_after = resp
            .headers()
            .get(reqwest::header::RETRY_AFTER)
            .and_then(|v| v.to_str().ok())
            .and_then(parse_retry_after);
        return Err(CoreError::HttpStatus {
            status: status.as_u16(),
            message: status.canonical_reason().unwrap_or("HTTP error").to_string(),
            retry_after,
            classification: classify_http_status(status),
        });
    }

    // Validate resume invariants when expecting 206 Partial Content.
    if ctx.supports_ranges && req_start > 0 && status.as_u16() == 200 {
        return Err(CoreError::ValidatorMismatch(
            "Server returned HTTP 200 instead of 206 Partial Content on resume".into(),
        ));
    }

    if req_start > 0 {
        if let Some(expected_etag) = &ctx.etag {
            if let Some(resp_etag) = resp.headers().get(ETAG).and_then(|v| v.to_str().ok()) {
                if resp_etag.trim() != expected_etag.trim() {
                    return Err(CoreError::ValidatorMismatch(format!(
                        "ETag changed: expected {expected_etag}, got {resp_etag}"
                    )));
                }
            }
        }
        if let Some(expected_lm) = &ctx.last_modified {
            if let Some(resp_lm) = resp
                .headers()
                .get(LAST_MODIFIED)
                .and_then(|v| v.to_str().ok())
            {
                if resp_lm.trim() != expected_lm.trim() {
                    return Err(CoreError::ValidatorMismatch(format!(
                        "Last-Modified changed: expected {expected_lm}, got {resp_lm}"
                    )));
                }
            }
        }
    }

    let mut bytes_since_flush = 0u64;
    let mut last_flush = Instant::now();
    let mut speed_window_bytes = 0u64;
    let mut speed_window_start = Instant::now();

    loop {
        let maybe_chunk = tokio::select! {
            _ = ctx.cancel_token.cancelled() => return Err(CoreError::Cancelled),
            c = resp.chunk() => c?,
        };

        let Some(chunk) = maybe_chunk else {
            // Stream ended naturally. Verify whether dynamic target was reached if bounded.
            let current_end = seg.end_byte.load(Ordering::Acquire);
            if current_end != u64::MAX {
                let current_pos = seg
                    .start_byte
                    .saturating_add(seg.downloaded_bytes.load(Ordering::Acquire));
                if current_pos <= current_end {
                    return Err(CoreError::Io(std::io::Error::new(
                        std::io::ErrorKind::UnexpectedEof,
                        format!(
                            "Premature EOF at byte {current_pos}, expected through {current_end}"
                        ),
                    )));
                }
            }
            return Ok(());
        };

        let mut offset = 0usize;
        while offset < chunk.len() {
            if ctx.cancel_token.is_cancelled() {
                return Err(CoreError::Cancelled);
            }

            // Clamp to dynamic `end_byte` on every slice so splits never overlap.
            let current_end = seg.end_byte.load(Ordering::Acquire);
            let current_pos = seg
                .start_byte
                .saturating_add(seg.downloaded_bytes.load(Ordering::Acquire));

            let max_remaining = if current_end == u64::MAX {
                usize::MAX
            } else {
                let rem = (current_end.saturating_add(1)).saturating_sub(current_pos);
                if rem == 0 {
                    return Ok(());
                }
                rem.min(usize::MAX as u64) as usize
            };

            let slice_cap = ctx.throttler.effective_chunk_size().min(max_remaining);
            let end_idx = (offset + slice_cap).min(chunk.len());
            let slice = &chunk[offset..end_idx];

            if !ctx.throttler.is_unthrottled() {
                ctx.throttler.acquire(slice.len()).await;
            }

            writer.write_all(slice).await?;
            let added = slice.len() as u64;
            seg.downloaded_bytes.fetch_add(added, Ordering::Release);
            bytes_since_flush += added;
            speed_window_bytes += added;
            offset = end_idx;

            // Flush before advancing `flushed_bytes` checkpoint (2 MiB / 1s balances disk throughput and resume precision).
            if bytes_since_flush >= 2 * 1024 * 1024 || last_flush.elapsed().as_millis() >= 1_000 {
                flush_and_record(writer, seg).await?;
                bytes_since_flush = 0;
                last_flush = Instant::now();
            }

            let speed_elapsed = speed_window_start.elapsed().as_secs_f64();
            if speed_elapsed >= 0.35 {
                let inst_bps = (speed_window_bytes as f64 / speed_elapsed) as u64;
                let prev = seg.speed_bps.load(Ordering::Relaxed);
                let ewma = if prev == 0 {
                    inst_bps
                } else {
                    ((prev as f64 * 0.65) + (inst_bps as f64 * 0.35)) as u64
                };
                seg.speed_bps.store(ewma, Ordering::Relaxed);
                speed_window_bytes = 0;
                speed_window_start = Instant::now();
            }
        }

        // Check right after writing if dynamic split truncated our range right at `current_end`.
        let current_end = seg.end_byte.load(Ordering::Acquire);
        if current_end != u64::MAX {
            let current_pos = seg
                .start_byte
                .saturating_add(seg.downloaded_bytes.load(Ordering::Acquire));
            if current_pos > current_end {
                return Ok(());
            }
        }
    }
}

async fn flush_and_record(
    writer: &mut BufWriter<tokio::fs::File>,
    seg: &Arc<LiveSegment>,
) -> Result<()> {
    writer.flush().await?;
    let written = seg.downloaded_bytes.load(Ordering::Acquire);
    seg.flushed_bytes.store(written, Ordering::Release);
    Ok(())
}
