use crate::error::Result;
use crate::models::SegmentStatus;
use crate::storage::sqlite::{NewSegment, SqliteStore};
use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

pub struct LiveSegment {
    pub id: i64,
    pub segment_index: u32,
    pub start_byte: u64,
    /// Inclusive end byte; `u64::MAX` represents an unbounded single-stream download.
    pub end_byte: AtomicU64,
    /// Bytes written to buffered writer (updated per chunk for smooth UI snapshots).
    pub downloaded_bytes: AtomicU64,
    /// Bytes guaranteed flushed to OS/disk prior to SQLite checkpoint.
    pub flushed_bytes: AtomicU64,
    pub speed_bps: AtomicU64,
    pub retry_count: AtomicU32,
    pub status: Mutex<SegmentStatus>,
    pub temp_filename: String,
}

impl LiveSegment {
    pub fn set_status(&self, next: SegmentStatus) {
        if let Ok(mut g) = self.status.lock() {
            *g = next;
        }
    }

    pub fn get_status(&self) -> SegmentStatus {
        self.status
            .lock()
            .map(|g| *g)
            .unwrap_or(SegmentStatus::Paused)
    }
}

/// Attempts a race-free split of the active segment with the largest remaining byte tail.
///
/// Safety invariant:
/// Workers write chunks capped at <= 64 KiB and inspect `end_byte.load(Acquire)` on every write.
/// Splitting requires `remaining >= min_split_size` (default >= 512 KiB) and places `split_point`
/// well ahead of `current_pos`, then re-validates `actual_pos < split_point` after storing
/// `new_victim_end` (reverting if an unlikely thread preemption caused `actual_pos` to pass).
pub async fn try_split_largest_segment(
    store: &SqliteStore,
    download_id: &str,
    segments_lock: &tokio::sync::Mutex<Vec<Arc<LiveSegment>>>,
    max_connections: u32,
    min_split_size: u64,
    next_segment_index: &AtomicU32,
) -> Result<Option<Arc<LiveSegment>>> {
    const SAFETY_MARGIN: u64 = 128 * 1024;
    let effective_min_split = min_split_size.max(SAFETY_MARGIN * 2);

    let mut guard = segments_lock.lock().await;

    let active_count = guard
        .iter()
        .filter(|s| matches!(s.get_status(), SegmentStatus::Active | SegmentStatus::Pending))
        .count() as u32;

    if active_count >= max_connections {
        return Ok(None);
    }

    // Find active segment with largest remaining tail.
    let mut best: Option<(usize, u64, u64, u64)> = None;
    for (idx, seg) in guard.iter().enumerate() {
        if seg.get_status() != SegmentStatus::Active {
            continue;
        }
        let end = seg.end_byte.load(Ordering::Acquire);
        if end == u64::MAX {
            continue;
        }
        let written = seg.downloaded_bytes.load(Ordering::Acquire);
        let cur_pos = seg.start_byte.saturating_add(written);
        let remaining = (end.saturating_add(1)).saturating_sub(cur_pos);
        if remaining >= effective_min_split {
            match best {
                Some((_, best_rem, _, _)) if remaining <= best_rem => {}
                _ => best = Some((idx, remaining, cur_pos, end)),
            }
        }
    }

    let Some((victim_idx, remaining, cur_pos, old_end)) = best else {
        return Ok(None);
    };

    let victim = guard[victim_idx].clone();

    // Align split point to 4 KiB boundary near midpoint of remaining bytes.
    let raw_split = cur_pos + (remaining / 2);
    let aligned_split = ((raw_split + 4095) & !4095)
        .max(cur_pos + SAFETY_MARGIN)
        .min(old_end.saturating_sub(SAFETY_MARGIN / 2));

    if aligned_split <= cur_pos || aligned_split > old_end {
        return Ok(None);
    }

    let new_victim_end = aligned_split - 1;
    victim.end_byte.store(new_victim_end, Ordering::Release);

    // Re-check if victim worker raced past `aligned_split` while uncontended; revert if so.
    let post_pos = victim
        .start_byte
        .saturating_add(victim.downloaded_bytes.load(Ordering::Acquire));
    if post_pos >= aligned_split {
        victim.end_byte.store(old_end, Ordering::Release);
        return Ok(None);
    }

    let seg_index = next_segment_index.fetch_add(1, Ordering::Relaxed);
    let temp_filename = format!("seg_{seg_index:04}.part");

    let persisted = match store
        .split_segment_tx(
            download_id.to_string(),
            victim.id,
            new_victim_end,
            NewSegment {
                segment_index: seg_index,
                start_byte: aligned_split,
                end_byte: Some(old_end),
                downloaded_bytes: 0,
                temp_filename: temp_filename.clone(),
                status: SegmentStatus::Pending,
            },
        )
        .await
    {
        Ok(seg) => seg,
        Err(e) => {
            // Roll back atomic end_byte on DB error.
            victim.end_byte.store(old_end, Ordering::Release);
            return Err(e);
        }
    };

    let live_new = Arc::new(LiveSegment {
        id: persisted.id,
        segment_index: persisted.segment_index,
        start_byte: persisted.start_byte,
        end_byte: AtomicU64::new(old_end),
        downloaded_bytes: AtomicU64::new(0),
        flushed_bytes: AtomicU64::new(0),
        speed_bps: AtomicU64::new(0),
        retry_count: AtomicU32::new(0),
        status: Mutex::new(SegmentStatus::Pending),
        temp_filename,
    });

    guard.push(live_new.clone());
    Ok(Some(live_new))
}
