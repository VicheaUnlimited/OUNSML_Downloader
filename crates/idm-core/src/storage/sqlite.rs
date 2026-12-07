use crate::error::{CoreError, Result};
use crate::models::{
    AppSettings, Category, ChecksumAlgo, DownloadStatus, DownloadTask, GrabberProject, PostAction,
    QueueConfig, Segment, SegmentStatus, SiteLogin,
};
use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use std::collections::{HashMap, HashSet};
use std::fs::OpenOptions;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use url::Url;
use uuid::Uuid;

const MIGRATION_0001: &str = include_str!("../../migrations/0001_init.sql");
const MIGRATION_0002: &str = include_str!("../../migrations/0002_v3_features.sql");

const DOWNLOAD_SELECT_COLS: &str = "id, url, final_url, filename, dest_dir, temp_dir, category, mime_type,
    total_size, downloaded_bytes, supports_ranges, etag, last_modified,
    headers_json, incognito, expected_checksum_algo, expected_checksum_hex,
    actual_checksum_hex, status, error_message, max_connections, speed_limit_bps,
    retry_count, queue_id, created_at, last_try_at, completed_at,
    mirrors_json, description, queue_order, on_complete_open_file, on_complete_open_folder, av_status, video_format, custom_category";

#[derive(Debug, Clone)]
pub struct NewSegment {
    pub segment_index: u32,
    pub start_byte: u64,
    pub end_byte: Option<u64>,
    pub downloaded_bytes: u64,
    pub temp_filename: String,
    pub status: SegmentStatus,
}

#[derive(Clone)]
pub struct SqliteStore {
    conn: Arc<Mutex<Connection>>,
}

impl SqliteStore {
    pub fn open(db_path: impl AsRef<Path>) -> Result<Self> {
        if let Some(parent) = db_path.as_ref().parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent)?;
            }
        }
        let conn = Connection::open(db_path)?;
        Self::init_connection(conn)
    }

    pub fn open_in_memory() -> Result<Self> {
        let conn = Connection::open_in_memory()?;
        Self::init_connection(conn)
    }

    fn init_connection(conn: Connection) -> Result<Self> {
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             PRAGMA foreign_keys = ON;
             PRAGMA busy_timeout = 5000;",
        )?;
        conn.execute_batch(MIGRATION_0001)?;
        conn.execute_batch(MIGRATION_0002)?;
        ensure_v3_download_columns(&conn)?;
        Ok(Self {
            conn: Arc::new(Mutex::new(conn)),
        })
    }

    async fn run_blocking<F, T>(&self, f: F) -> Result<T>
    where
        F: FnOnce(&mut Connection) -> Result<T> + Send + 'static,
        T: Send + 'static,
    {
        let conn = self.conn.clone();
        tokio::task::spawn_blocking(move || {
            let mut guard = conn
                .lock()
                .map_err(|_| CoreError::Internal("SQLite mutex poisoned".into()))?;
            f(&mut guard)
        })
        .await
        .map_err(|e| CoreError::Internal(format!("DB task join error: {e}")))?
    }

    pub async fn insert_download(&self, task: DownloadTask) -> Result<()> {
        self.run_blocking(move |conn| {
            let headers_json = task
                .headers
                .as_ref()
                .filter(|_| !task.incognito)
                .map(serde_json::to_string)
                .transpose()?;
            let mirrors_json = serde_json::to_string(&task.mirrors)?;
            let queue_order = if task.queue_order != 0 {
                task.queue_order
            } else {
                conn.query_row(
                    "SELECT COALESCE(MIN(queue_order), 1) - 1 FROM downloads",
                    [],
                    |r| r.get::<_, i64>(0),
                )
                .unwrap_or(0)
            };
            conn.execute(
                "INSERT INTO downloads (
                    id, url, final_url, filename, dest_dir, temp_dir, category, mime_type,
                    total_size, downloaded_bytes, supports_ranges, etag, last_modified,
                    headers_json, incognito, expected_checksum_algo, expected_checksum_hex,
                    actual_checksum_hex, status, error_message, max_connections, speed_limit_bps,
                    retry_count, queue_id, created_at, last_try_at, completed_at,
                    mirrors_json, description, queue_order, on_complete_open_file, on_complete_open_folder, av_status, video_format, custom_category
                ) VALUES (
                    ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8,
                    ?9, ?10, ?11, ?12, ?13,
                    ?14, ?15, ?16, ?17,
                    ?18, ?19, ?20, ?21, ?22,
                    ?23, ?24, ?25, ?26, ?27,
                    ?28, ?29, ?30, ?31, ?32, ?33, ?34, ?35
                )",
                params![
                    task.id,
                    task.url,
                    task.final_url,
                    task.filename,
                    task.dest_dir,
                    task.temp_dir,
                    task.category.as_str(),
                    task.mime_type,
                    task.total_size.map(|v| v as i64),
                    task.downloaded_bytes as i64,
                    i32::from(task.supports_ranges),
                    task.etag,
                    task.last_modified,
                    headers_json,
                    i32::from(task.incognito),
                    task.expected_checksum_algo.map(|a| a.as_str().to_string()),
                    task.expected_checksum_hex,
                    task.actual_checksum_hex,
                    task.status.as_str(),
                    task.error_message,
                    task.max_connections as i64,
                    task.speed_limit_bps.map(|v| v as i64),
                    task.retry_count as i64,
                    task.queue_id,
                    task.created_at,
                    task.last_try_at,
                    task.completed_at,
                    mirrors_json,
                    task.description,
                    queue_order,
                    i32::from(task.on_complete_open_file),
                    i32::from(task.on_complete_open_folder),
                    task.av_status,
                    task.video_format,
                    task.custom_category,
                ],
            )?;
            Ok(())
        })
        .await
    }

    pub async fn update_download_after_probe(
        &self,
        id: String,
        final_url: String,
        filename: String,
        category: Category,
        dest_dir: Option<String>,
        mime_type: Option<String>,
        total_size: Option<u64>,
        supports_ranges: bool,
        etag: Option<String>,
        last_modified: Option<String>,
    ) -> Result<()> {
        let now = Utc::now().timestamp();
        self.run_blocking(move |conn| {
            conn.execute(
                "UPDATE downloads SET
                    final_url = ?2,
                    filename = ?3,
                    category = ?4,
                    dest_dir = COALESCE(?5, dest_dir),
                    mime_type = ?6,
                    total_size = ?7,
                    supports_ranges = ?8,
                    etag = ?9,
                    last_modified = ?10,
                    last_try_at = ?11
                 WHERE id = ?1",
                params![
                    id,
                    final_url,
                    filename,
                    category.as_str(),
                    dest_dir,
                    mime_type,
                    total_size.map(|v| v as i64),
                    i32::from(supports_ranges),
                    etag,
                    last_modified,
                    now,
                ],
            )?;
            Ok(())
        })
        .await
    }

    pub async fn update_download_status(
        &self,
        id: String,
        status: DownloadStatus,
        error_message: Option<String>,
    ) -> Result<()> {
        let now = Utc::now().timestamp();
        self.run_blocking(move |conn| {
            conn.execute(
                "UPDATE downloads SET status = ?2, error_message = ?3, last_try_at = ?4 WHERE id = ?1",
                params![id, status.as_str(), error_message, now],
            )?;
            Ok(())
        })
        .await
    }

    pub async fn mark_download_completed(
        &self,
        id: String,
        final_filename: String,
        total_bytes: u64,
        actual_checksum_hex: Option<String>,
    ) -> Result<()> {
        let now = Utc::now().timestamp();
        self.run_blocking(move |conn| {
            // Scrub persisted cookies/authorization headers once download finishes.
            conn.execute(
                "UPDATE downloads SET
                    filename = ?2,
                    total_size = ?3,
                    downloaded_bytes = ?3,
                    actual_checksum_hex = ?4,
                    status = 'completed',
                    error_message = NULL,
                    headers_json = NULL,
                    completed_at = ?5,
                    last_try_at = ?5
                 WHERE id = ?1",
                params![id, final_filename, total_bytes as i64, actual_checksum_hex, now],
            )?;
            Ok(())
        })
        .await
    }

    pub async fn update_download_av_status(&self, id: String, av_status: Option<String>) -> Result<()> {
        self.run_blocking(move |conn| {
            conn.execute(
                "UPDATE downloads SET av_status = ?2 WHERE id = ?1",
                params![id, av_status],
            )?;
            Ok(())
        })
        .await
    }

    pub async fn update_download_completion_options(
        &self,
        id: String,
        open_file: bool,
        open_folder: bool,
        description: Option<String>,
        mirrors: Option<Vec<String>>,
    ) -> Result<()> {
        self.run_blocking(move |conn| {
            let mirrors_json = mirrors.as_ref().map(serde_json::to_string).transpose()?;
            conn.execute(
                "UPDATE downloads SET
                    on_complete_open_file = ?2,
                    on_complete_open_folder = ?3,
                    description = COALESCE(?4, description),
                    mirrors_json = COALESCE(?5, mirrors_json)
                 WHERE id = ?1",
                params![
                    id,
                    i32::from(open_file),
                    i32::from(open_folder),
                    description,
                    mirrors_json,
                ],
            )?;
            Ok(())
        })
        .await
    }

    pub async fn update_download_headers(
        &self,
        id: String,
        headers: HashMap<String, String>,
    ) -> Result<()> {
        self.run_blocking(move |conn| {
            let headers_json = serde_json::to_string(&headers)?;
            conn.execute(
                "UPDATE downloads SET headers_json = ?2 WHERE id = ?1",
                params![id, headers_json],
            )?;
            Ok(())
        })
        .await
    }

    pub async fn reset_download_for_redownload(&self, id: String) -> Result<()> {
        let now = Utc::now().timestamp();
        self.run_blocking(move |conn| {
            let tx = conn.transaction()?;
            tx.execute("DELETE FROM segments WHERE download_id = ?1", params![id])?;
            tx.execute(
                "UPDATE downloads SET
                    final_url = NULL,
                    downloaded_bytes = 0,
                    actual_checksum_hex = NULL,
                    status = 'queued',
                    error_message = NULL,
                    retry_count = 0,
                    av_status = NULL,
                    completed_at = NULL,
                    last_try_at = ?2
                 WHERE id = ?1",
                params![id, now],
            )?;
            tx.commit()?;
            Ok(())
        })
        .await
    }

    pub async fn move_download_queue_order(&self, id: String, delta: i32) -> Result<()> {
        if delta == 0 {
            return Ok(());
        }
        self.run_blocking(move |conn| {
            let tx = conn.transaction()?;
            let ordered_ids: Vec<(String, i64)> = {
                let mut stmt = tx.prepare(
                    "SELECT id, queue_order FROM downloads ORDER BY queue_order ASC, created_at DESC",
                )?;
                let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))?;
                let mut vec = Vec::new();
                for r in rows {
                    vec.push(r?);
                }
                vec
            };

            let Some(cur_idx) = ordered_ids.iter().position(|(item_id, _)| item_id == &id) else {
                return Ok(());
            };
            let target_idx = if delta < 0 {
                cur_idx.saturating_sub(delta.unsigned_abs() as usize)
            } else {
                (cur_idx + delta as usize).min(ordered_ids.len().saturating_sub(1))
            };
            if target_idx == cur_idx {
                return Ok(());
            }

            let mut reordered: Vec<String> = ordered_ids.into_iter().map(|(i, _)| i).collect();
            let item = reordered.remove(cur_idx);
            reordered.insert(target_idx, item);

            let base = -(reordered.len() as i64);
            let mut upd = tx.prepare_cached("UPDATE downloads SET queue_order = ?2 WHERE id = ?1")?;
            for (idx, item_id) in reordered.into_iter().enumerate() {
                upd.execute(params![item_id, base + idx as i64])?;
            }
            drop(upd);
            tx.commit()?;
            Ok(())
        })
        .await
    }

    pub async fn refresh_download_address(
        &self,
        id: String,
        new_url: String,
        new_headers: Option<HashMap<String, String>>,
    ) -> Result<()> {
        let now = Utc::now().timestamp();
        self.run_blocking(move |conn| {
            let headers_json = new_headers.as_ref().map(serde_json::to_string).transpose()?;
            conn.execute(
                "UPDATE downloads SET
                    url = ?2,
                    final_url = NULL,
                    headers_json = COALESCE(?3, headers_json),
                    error_message = NULL,
                    last_try_at = ?4
                 WHERE id = ?1",
                params![id, new_url, headers_json, now],
            )?;
            Ok(())
        })
        .await
    }

    pub async fn update_download_speed_limit(
        &self,
        id: String,
        speed_limit_bps: Option<u64>,
    ) -> Result<()> {
        self.run_blocking(move |conn| {
            conn.execute(
                "UPDATE downloads SET speed_limit_bps = ?2 WHERE id = ?1",
                params![id, speed_limit_bps.map(|v| v as i64)],
            )?;
            Ok(())
        })
        .await
    }

    pub async fn increment_retry_count(&self, id: String, retry_count: u32) -> Result<()> {
        self.run_blocking(move |conn| {
            conn.execute(
                "UPDATE downloads SET retry_count = ?2 WHERE id = ?1",
                params![id, retry_count as i64],
            )?;
            Ok(())
        })
        .await
    }

    pub async fn replace_segments(
        &self,
        download_id: String,
        segments: Vec<NewSegment>,
    ) -> Result<Vec<Segment>> {
        let now = Utc::now().timestamp();
        self.run_blocking(move |conn| {
            let tx = conn.transaction()?;
            tx.execute(
                "DELETE FROM segments WHERE download_id = ?1",
                params![download_id],
            )?;
            let mut out = Vec::with_capacity(segments.len());
            for seg in segments {
                let end_val: i64 = seg.end_byte.map(|v| v as i64).unwrap_or(-1);
                tx.execute(
                    "INSERT INTO segments (
                        download_id, segment_index, start_byte, end_byte,
                        downloaded_bytes, temp_filename, status, updated_at
                    ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                    params![
                        download_id,
                        seg.segment_index as i64,
                        seg.start_byte as i64,
                        end_val,
                        seg.downloaded_bytes as i64,
                        seg.temp_filename,
                        seg.status.as_str(),
                        now,
                    ],
                )?;
                let id = tx.last_insert_rowid();
                out.push(Segment {
                    id,
                    download_id: download_id.clone(),
                    segment_index: seg.segment_index,
                    start_byte: seg.start_byte,
                    end_byte: seg.end_byte,
                    downloaded_bytes: seg.downloaded_bytes,
                    temp_filename: seg.temp_filename,
                    status: seg.status,
                    updated_at: now,
                });
            }
            tx.commit()?;
            Ok(out)
        })
        .await
    }

    pub async fn split_segment_tx(
        &self,
        download_id: String,
        victim_segment_id: i64,
        new_victim_end: u64,
        new_seg: NewSegment,
    ) -> Result<Segment> {
        let now = Utc::now().timestamp();
        self.run_blocking(move |conn| {
            let tx = conn.transaction()?;
            tx.execute(
                "UPDATE segments SET end_byte = ?2, updated_at = ?3 WHERE id = ?1",
                params![victim_segment_id, new_victim_end as i64, now],
            )?;
            let end_val: i64 = new_seg.end_byte.map(|v| v as i64).unwrap_or(-1);
            tx.execute(
                "INSERT INTO segments (
                    download_id, segment_index, start_byte, end_byte,
                    downloaded_bytes, temp_filename, status, updated_at
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![
                    download_id,
                    new_seg.segment_index as i64,
                    new_seg.start_byte as i64,
                    end_val,
                    new_seg.downloaded_bytes as i64,
                    new_seg.temp_filename,
                    new_seg.status.as_str(),
                    now,
                ],
            )?;
            let id = tx.last_insert_rowid();
            tx.commit()?;
            Ok(Segment {
                id,
                download_id,
                segment_index: new_seg.segment_index,
                start_byte: new_seg.start_byte,
                end_byte: new_seg.end_byte,
                downloaded_bytes: new_seg.downloaded_bytes,
                temp_filename: new_seg.temp_filename,
                status: new_seg.status,
                updated_at: now,
            })
        })
        .await
    }

    pub async fn batch_update_segments(
        &self,
        download_id: String,
        total_downloaded: u64,
        updates: Vec<(i64, u64, SegmentStatus)>,
    ) -> Result<()> {
        let now = Utc::now().timestamp();
        self.run_blocking(move |conn| {
            let tx = conn.transaction()?;
            tx.execute(
                "UPDATE downloads SET downloaded_bytes = ?2, last_try_at = ?3 WHERE id = ?1",
                params![download_id, total_downloaded as i64, now],
            )?;
            {
                let mut stmt = tx.prepare_cached(
                    "UPDATE segments SET downloaded_bytes = ?2, status = ?3, updated_at = ?4 WHERE id = ?1",
                )?;
                for (seg_id, bytes, status) in updates {
                    stmt.execute(params![seg_id, bytes as i64, status.as_str(), now])?;
                }
            }
            tx.commit()?;
            Ok(())
        })
        .await
    }

    pub async fn get_download(&self, id: String) -> Result<Option<DownloadTask>> {
        self.run_blocking(move |conn| {
            let sql = format!("SELECT {DOWNLOAD_SELECT_COLS} FROM downloads WHERE id = ?1");
            let mut stmt = conn.prepare(&sql)?;
            stmt.query_row(params![id], row_to_download)
                .optional()
                .map_err(CoreError::from)
        })
        .await
    }

    pub async fn list_downloads(&self) -> Result<Vec<DownloadTask>> {
        self.run_blocking(|conn| {
            let sql = format!(
                "SELECT {DOWNLOAD_SELECT_COLS} FROM downloads ORDER BY queue_order ASC, created_at DESC"
            );
            let mut stmt = conn.prepare(&sql)?;
            let rows = stmt.query_map([], row_to_download)?;
            let mut list = Vec::new();
            for row in rows {
                list.push(row?);
            }
            Ok(list)
        })
        .await
    }

    pub async fn list_segments(&self, download_id: String) -> Result<Vec<Segment>> {
        self.run_blocking(move |conn| list_segments_sync(conn, &download_id))
            .await
    }

    pub async fn delete_downloads(&self, ids: Vec<String>) -> Result<()> {
        if ids.is_empty() {
            return Ok(());
        }
        self.run_blocking(move |conn| {
            let tx = conn.transaction()?;
            {
                let mut stmt = tx.prepare_cached("DELETE FROM downloads WHERE id = ?1")?;
                for id in ids {
                    stmt.execute(params![id])?;
                }
            }
            tx.commit()?;
            Ok(())
        })
        .await
    }

    /// Reconciles active/interrupted downloads after an unexpected process termination or restart.
    /// Truncates un-committed trailing bytes on chunk files to match flushed SQLite checkpoints.
    pub async fn reconcile_on_startup(&self, auto_resume: bool) -> Result<Vec<String>> {
        self.run_blocking(move |conn| {
            let now = Utc::now().timestamp();
            let mut auto_resume_ids = Vec::new();

            // Scrub incognito credentials on startup as well.
            conn.execute(
                "UPDATE downloads SET headers_json = NULL WHERE incognito = 1",
                [],
            )?;

            let mut stmt = conn.prepare(
                "SELECT id, temp_dir, status, supports_ranges
                 FROM downloads
                 WHERE status IN ('probing', 'downloading', 'merging', 'verifying')",
            )?;
            let interrupted: Vec<(String, String, String, bool)> = stmt
                .query_map([], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, i32>(3)? != 0,
                    ))
                })?
                .collect::<std::result::Result<Vec<_>, _>>()?;
            drop(stmt);

            for (dl_id, temp_dir, prev_status, supports_ranges) in interrupted {
                let segments = list_segments_sync(conn, &dl_id)?;
                let tx = conn.transaction()?;
                let mut total_verified = 0u64;

                for seg in segments {
                    let seg_path = PathBuf::from(&temp_dir).join(&dl_id).join(&seg.temp_filename);
                    let disk_len = std::fs::metadata(&seg_path).map(|m| m.len()).unwrap_or(0);
                    let seg_max_len = seg
                        .end_byte
                        .map(|end| end - seg.start_byte + 1)
                        .unwrap_or(u64::MAX);

                    let verified_bytes = if !supports_ranges {
                        // Single unsized/non-range streams restart cleanly from 0 unless already completed.
                        if seg.status == SegmentStatus::Completed && disk_len == seg.downloaded_bytes
                        {
                            disk_len
                        } else {
                            if seg_path.exists() {
                                let _ = OpenOptions::new()
                                    .write(true)
                                    .open(&seg_path)
                                    .and_then(|f| f.set_len(0));
                            }
                            0
                        }
                    } else {
                        let clamped = disk_len.min(seg.downloaded_bytes).min(seg_max_len);
                        if disk_len > clamped && seg_path.exists() {
                            let _ = OpenOptions::new()
                                .write(true)
                                .open(&seg_path)
                                .and_then(|f| f.set_len(clamped));
                        }
                        clamped
                    };

                    let next_seg_status = if seg.status == SegmentStatus::Completed
                        && seg.end_byte.is_some()
                        && verified_bytes == seg_max_len
                    {
                        SegmentStatus::Completed
                    } else {
                        SegmentStatus::Paused
                    };

                    total_verified += verified_bytes;
                    tx.execute(
                        "UPDATE segments SET downloaded_bytes = ?2, status = ?3, updated_at = ?4 WHERE id = ?1",
                        params![seg.id, verified_bytes as i64, next_seg_status.as_str(), now],
                    )?;
                }

                let (next_status, note) = if auto_resume
                    && (prev_status == "downloading" || prev_status == "probing")
                {
                    auto_resume_ids.push(dl_id.clone());
                    (DownloadStatus::Queued, None)
                } else {
                    (
                        DownloadStatus::Paused,
                        Some("Interrupted by shutdown — ready to resume".to_string()),
                    )
                };

                tx.execute(
                    "UPDATE downloads SET downloaded_bytes = ?2, status = ?3, error_message = ?4, last_try_at = ?5 WHERE id = ?1",
                    params![dl_id, total_verified as i64, next_status.as_str(), note, now],
                )?;
                tx.commit()?;
            }

            Ok(auto_resume_ids)
        })
        .await
    }

    pub async fn list_queues(&self) -> Result<Vec<QueueConfig>> {
        self.run_blocking(|conn| {
            let mut stmt = conn.prepare(
                "SELECT id, name, max_concurrent, start_time, stop_time, days_mask, post_action, post_command, enabled, one_time_start_at, stop_at_end
                 FROM queues ORDER BY CASE WHEN id = 'default' THEN 0 ELSE 1 END, name ASC",
            )?;
            let rows = stmt.query_map([], row_to_queue)?;
            let mut out = Vec::new();
            for r in rows {
                out.push(r?);
            }
            Ok(out)
        })
        .await
    }

    pub async fn upsert_queue(&self, queue: QueueConfig) -> Result<()> {
        self.run_blocking(move |conn| {
            conn.execute(
                "INSERT INTO queues (id, name, max_concurrent, start_time, stop_time, days_mask, post_action, post_command, enabled, one_time_start_at, stop_at_end)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
                 ON CONFLICT(id) DO UPDATE SET
                    name = excluded.name,
                    max_concurrent = excluded.max_concurrent,
                    start_time = excluded.start_time,
                    stop_time = excluded.stop_time,
                    days_mask = excluded.days_mask,
                    post_action = excluded.post_action,
                    post_command = excluded.post_command,
                    enabled = excluded.enabled,
                    one_time_start_at = excluded.one_time_start_at,
                    stop_at_end = excluded.stop_at_end",
                params![
                    queue.id,
                    queue.name,
                    queue.max_concurrent.max(1) as i64,
                    queue.start_time,
                    queue.stop_time,
                    queue.days_mask as i64,
                    queue.post_action.as_str(),
                    queue.post_command,
                    i32::from(queue.enabled),
                    queue.one_time_start_at,
                    i32::from(queue.stop_at_end),
                ],
            )?;
            Ok(())
        })
        .await
    }

    pub async fn delete_queue(&self, queue_id: String) -> Result<()> {
        if queue_id == "default" {
            return Err(CoreError::InvalidInput(
                "Cannot delete the default Main Download Queue".into(),
            ));
        }
        self.run_blocking(move |conn| {
            let tx = conn.transaction()?;
            tx.execute(
                "UPDATE downloads SET queue_id = 'default' WHERE queue_id = ?1",
                params![queue_id],
            )?;
            tx.execute("DELETE FROM queues WHERE id = ?1", params![queue_id])?;
            tx.commit()?;
            Ok(())
        })
        .await
    }

    pub async fn delete_completed_downloads(&self) -> Result<Vec<String>> {
        self.run_blocking(|conn| {
            let tx = conn.transaction()?;
            let ids: Vec<String> = {
                let mut stmt = tx.prepare("SELECT id FROM downloads WHERE status = 'completed'")?;
                let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
                let mut v = Vec::new();
                for r in rows {
                    v.push(r?);
                }
                v
            };
            if !ids.is_empty() {
                tx.execute("DELETE FROM downloads WHERE status = 'completed'", [])?;
            }
            tx.commit()?;
            Ok(ids)
        })
        .await
    }

    pub async fn move_download_to_queue(&self, id: String, queue_id: String) -> Result<()> {
        let now = Utc::now().timestamp();
        self.run_blocking(move |conn| {
            conn.execute(
                "UPDATE downloads SET queue_id = ?2, last_try_at = ?3 WHERE id = ?1",
                params![id, queue_id, now],
            )?;
            Ok(())
        })
        .await
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn update_download_properties(
        &self,
        id: String,
        url: String,
        filename: String,
        dest_dir: String,
        category: Category,
        custom_category: Option<String>,
        max_connections: u32,
        description: Option<String>,
        mirrors: Vec<String>,
    ) -> Result<()> {
        let now = Utc::now().timestamp();
        self.run_blocking(move |conn| {
            let mirrors_json = serde_json::to_string(&mirrors)?;
            conn.execute(
                "UPDATE downloads SET
                    url = ?2,
                    final_url = NULL,
                    filename = ?3,
                    dest_dir = ?4,
                    category = ?5,
                    custom_category = ?6,
                    max_connections = ?7,
                    description = ?8,
                    mirrors_json = ?9,
                    last_try_at = ?10
                 WHERE id = ?1",
                params![
                    id,
                    url,
                    filename,
                    dest_dir,
                    category.as_str(),
                    custom_category,
                    max_connections as i64,
                    description,
                    mirrors_json,
                    now,
                ],
            )?;
            Ok(())
        })
        .await
    }

    pub async fn find_existing_by_url(&self, raw_url: String) -> Result<Option<DownloadTask>> {
        let query = format!(
            "SELECT {DOWNLOAD_SELECT_COLS} FROM downloads
             WHERE url = ?1 OR final_url = ?1
             ORDER BY created_at DESC LIMIT 1"
        );
        self.run_blocking(move |conn| {
            conn.query_row(&query, params![raw_url], row_to_download)
                .optional()
                .map_err(Into::into)
        })
        .await
    }

    pub async fn list_grabber_projects(&self) -> Result<Vec<GrabberProject>> {
        self.run_blocking(|conn| {
            let mut stmt = conn.prepare(
                "SELECT id, name, root_url, max_depth, same_domain_only, preset, custom_extensions, preserve_folder_structure, updated_at
                 FROM grabber_projects ORDER BY updated_at DESC",
            )?;
            let rows = stmt.query_map([], |r| {
                Ok(GrabberProject {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    root_url: r.get(2)?,
                    max_depth: r.get::<_, i64>(3)? as u8,
                    same_domain_only: r.get::<_, i32>(4)? != 0,
                    preset: r.get(5)?,
                    custom_extensions: r.get(6)?,
                    preserve_folder_structure: r.get::<_, i32>(7)? != 0,
                    updated_at: r.get(8)?,
                })
            })?;
            let mut list = Vec::new();
            for r in rows {
                list.push(r?);
            }
            Ok(list)
        })
        .await
    }

    pub async fn upsert_grabber_project(&self, mut proj: GrabberProject) -> Result<GrabberProject> {
        if proj.id.trim().is_empty() {
            proj.id = Uuid::new_v4().to_string();
        }
        proj.updated_at = Utc::now().timestamp();
        let saved = proj.clone();
        self.run_blocking(move |conn| {
            conn.execute(
                "INSERT INTO grabber_projects (
                    id, name, root_url, max_depth, same_domain_only, preset,
                    custom_extensions, preserve_folder_structure, updated_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
                 ON CONFLICT(id) DO UPDATE SET
                    name = excluded.name,
                    root_url = excluded.root_url,
                    max_depth = excluded.max_depth,
                    same_domain_only = excluded.same_domain_only,
                    preset = excluded.preset,
                    custom_extensions = excluded.custom_extensions,
                    preserve_folder_structure = excluded.preserve_folder_structure,
                    updated_at = excluded.updated_at",
                params![
                    saved.id,
                    saved.name,
                    saved.root_url,
                    saved.max_depth as i64,
                    i32::from(saved.same_domain_only),
                    saved.preset,
                    saved.custom_extensions,
                    i32::from(saved.preserve_folder_structure),
                    saved.updated_at,
                ],
            )?;
            Ok(saved)
        })
        .await
    }

    pub async fn delete_grabber_project(&self, id: String) -> Result<()> {
        self.run_blocking(move |conn| {
            conn.execute("DELETE FROM grabber_projects WHERE id = ?1", params![id])?;
            Ok(())
        })
        .await
    }

    pub async fn get_settings(&self) -> Result<AppSettings> {
        self.run_blocking(|conn| {
            let val: Option<String> = conn
                .query_row(
                    "SELECT value FROM settings WHERE key = 'app_settings'",
                    [],
                    |r| r.get(0),
                )
                .optional()?;
            match val {
                Some(json) => Ok(serde_json::from_str(&json)?),
                None => Ok(AppSettings::default()),
            }
        })
        .await
    }

    pub async fn save_settings(&self, settings: AppSettings) -> Result<()> {
        self.run_blocking(move |conn| {
            let json = serde_json::to_string(&settings)?;
            conn.execute(
                "INSERT INTO settings (key, value) VALUES ('app_settings', ?1)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                params![json],
            )?;
            Ok(())
        })
        .await
    }

    pub async fn list_site_logins(&self) -> Result<Vec<SiteLogin>> {
        self.run_blocking(|conn| {
            let mut stmt = conn.prepare(
                "SELECT id, host, username, password, path_prefix, created_at
                 FROM site_logins ORDER BY host ASC, created_at DESC",
            )?;
            let rows = stmt.query_map([], |r| {
                Ok(SiteLogin {
                    id: r.get(0)?,
                    host: r.get(1)?,
                    username: r.get(2)?,
                    password: r.get(3)?,
                    path_prefix: r.get(4)?,
                    created_at: r.get(5)?,
                })
            })?;
            let mut out = Vec::new();
            for r in rows {
                out.push(r?);
            }
            Ok(out)
        })
        .await
    }

    pub async fn upsert_site_login(&self, mut login: SiteLogin) -> Result<SiteLogin> {
        if login.id.trim().is_empty() {
            login.id = Uuid::new_v4().to_string();
        }
        login.host = login.host.trim().to_ascii_lowercase();
        login.path_prefix = login
            .path_prefix
            .as_ref()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        if login.created_at == 0 {
            login.created_at = Utc::now().timestamp();
        }

        let stored = login.clone();
        self.run_blocking(move |conn| {
            conn.execute(
                "INSERT INTO site_logins (id, host, username, password, path_prefix, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                 ON CONFLICT(id) DO UPDATE SET
                    host = excluded.host,
                    username = excluded.username,
                    password = excluded.password,
                    path_prefix = excluded.path_prefix",
                params![
                    stored.id,
                    stored.host,
                    stored.username,
                    stored.password,
                    stored.path_prefix,
                    stored.created_at,
                ],
            )?;
            Ok(stored)
        })
        .await
    }

    pub async fn delete_site_login(&self, id: String) -> Result<()> {
        self.run_blocking(move |conn| {
            conn.execute("DELETE FROM site_logins WHERE id = ?1", params![id])?;
            Ok(())
        })
        .await
    }

    pub async fn find_site_login_for_url(&self, raw_url: &str) -> Result<Option<SiteLogin>> {
        let Ok(parsed) = Url::parse(raw_url) else {
            return Ok(None);
        };
        let Some(host) = parsed.host_str().map(str::to_ascii_lowercase) else {
            return Ok(None);
        };
        let host_with_port = parsed
            .port()
            .map(|p| format!("{host}:{p}"))
            .unwrap_or_else(|| host.clone());
        let url_path = parsed.path().to_string();

        self.run_blocking(move |conn| {
            let mut stmt = conn.prepare(
                "SELECT id, host, username, password, path_prefix, created_at
                 FROM site_logins WHERE lower(host) = ?1 OR lower(host) = ?2",
            )?;
            let rows = stmt.query_map(params![host, host_with_port], |r| {
                Ok(SiteLogin {
                    id: r.get(0)?,
                    host: r.get(1)?,
                    username: r.get(2)?,
                    password: r.get(3)?,
                    path_prefix: r.get(4)?,
                    created_at: r.get(5)?,
                })
            })?;
            let mut best: Option<SiteLogin> = None;
            let mut best_len: isize = -1;
            for r in rows {
                let candidate = r?;
                let prefix_len = match candidate.path_prefix.as_deref() {
                    Some(prefix) if !prefix.is_empty() => {
                        if url_path.starts_with(prefix) {
                            prefix.len() as isize
                        } else {
                            continue;
                        }
                    }
                    _ => 0,
                };
                if prefix_len > best_len {
                    best_len = prefix_len;
                    best = Some(candidate);
                }
            }
            Ok(best)
        })
        .await
    }
}

fn list_segments_sync(conn: &Connection, download_id: &str) -> Result<Vec<Segment>> {
    let mut stmt = conn.prepare(
        "SELECT id, download_id, segment_index, start_byte, end_byte, downloaded_bytes, temp_filename, status, updated_at
         FROM segments WHERE download_id = ?1 ORDER BY start_byte ASC",
    )?;
    let rows = stmt.query_map(params![download_id], |r| {
        let end_raw: i64 = r.get(4)?;
        Ok(Segment {
            id: r.get(0)?,
            download_id: r.get(1)?,
            segment_index: r.get::<_, i64>(2)? as u32,
            start_byte: r.get::<_, i64>(3)? as u64,
            end_byte: if end_raw < 0 {
                None
            } else {
                Some(end_raw as u64)
            },
            downloaded_bytes: r.get::<_, i64>(5)? as u64,
            temp_filename: r.get(6)?,
            status: SegmentStatus::from_db(&r.get::<_, String>(7)?),
            updated_at: r.get(8)?,
        })
    })?;
    let mut list = Vec::new();
    for r in rows {
        list.push(r?);
    }
    Ok(list)
}

fn ensure_v3_download_columns(conn: &Connection) -> Result<()> {
    let existing: HashSet<String> = {
        let mut stmt = conn.prepare("PRAGMA table_info(downloads)")?;
        let rows = stmt.query_map([], |r| r.get::<_, String>(1))?;
        let mut set = HashSet::new();
        for name in rows {
            set.insert(name?);
        }
        set
    };

    let columns = [
        ("mirrors_json", "TEXT NOT NULL DEFAULT '[]'"),
        ("description", "TEXT"),
        ("queue_order", "INTEGER NOT NULL DEFAULT 0"),
        ("on_complete_open_file", "INTEGER NOT NULL DEFAULT 0"),
        ("on_complete_open_folder", "INTEGER NOT NULL DEFAULT 0"),
        ("av_status", "TEXT"),
        ("video_format", "TEXT"),
        ("custom_category", "TEXT"),
    ];

    for (col_name, col_def) in columns {
        if !existing.contains(col_name) {
            conn.execute(
                &format!("ALTER TABLE downloads ADD COLUMN {col_name} {col_def}"),
                [],
            )?;
        }
    }

    let queue_existing: HashSet<String> = {
        let mut stmt = conn.prepare("PRAGMA table_info(queues)")?;
        let rows = stmt.query_map([], |r| r.get::<_, String>(1))?;
        let mut set = HashSet::new();
        for name in rows {
            set.insert(name?);
        }
        set
    };
    for (col_name, col_def) in [
        ("one_time_start_at", "INTEGER"),
        ("stop_at_end", "INTEGER NOT NULL DEFAULT 0"),
    ] {
        if !queue_existing.contains(col_name) {
            conn.execute(
                &format!("ALTER TABLE queues ADD COLUMN {col_name} {col_def}"),
                [],
            )?;
        }
    }

    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS grabber_projects (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            root_url TEXT NOT NULL,
            max_depth INTEGER NOT NULL,
            same_domain_only INTEGER NOT NULL,
            preset TEXT NOT NULL,
            custom_extensions TEXT NOT NULL,
            preserve_folder_structure INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );",
    )?;

    conn.execute(
        "UPDATE downloads SET queue_order = -rowid WHERE queue_order = 0",
        [],
    )?;
    Ok(())
}

fn row_to_download(r: &rusqlite::Row<'_>) -> rusqlite::Result<DownloadTask> {
    let headers_raw: Option<String> = r.get(13)?;
    let headers = headers_raw.and_then(|s| serde_json::from_str(&s).ok());
    let algo_raw: Option<String> = r.get(15)?;
    let mirrors_raw: Option<String> = r.get(27)?;
    let mirrors = mirrors_raw
        .and_then(|s| serde_json::from_str::<Vec<String>>(&s).ok())
        .unwrap_or_default();
    Ok(DownloadTask {
        id: r.get(0)?,
        url: r.get(1)?,
        final_url: r.get(2)?,
        filename: r.get(3)?,
        dest_dir: r.get(4)?,
        temp_dir: r.get(5)?,
        category: Category::from_db(&r.get::<_, String>(6)?),
        mime_type: r.get(7)?,
        total_size: r.get::<_, Option<i64>>(8)?.map(|v| v as u64),
        downloaded_bytes: r.get::<_, i64>(9)? as u64,
        supports_ranges: r.get::<_, i32>(10)? != 0,
        etag: r.get(11)?,
        last_modified: r.get(12)?,
        headers,
        incognito: r.get::<_, i32>(14)? != 0,
        expected_checksum_algo: algo_raw.as_deref().and_then(ChecksumAlgo::from_db),
        expected_checksum_hex: r.get(16)?,
        actual_checksum_hex: r.get(17)?,
        status: DownloadStatus::from_db(&r.get::<_, String>(18)?),
        error_message: r.get(19)?,
        max_connections: r.get::<_, i64>(20)? as u32,
        speed_limit_bps: r.get::<_, Option<i64>>(21)?.map(|v| v as u64),
        retry_count: r.get::<_, i64>(22)? as u32,
        queue_id: r.get(23)?,
        created_at: r.get(24)?,
        last_try_at: r.get(25)?,
        completed_at: r.get(26)?,
        mirrors,
        description: r.get(28)?,
        queue_order: r.get::<_, Option<i64>>(29)?.unwrap_or(0),
        on_complete_open_file: r.get::<_, Option<i32>>(30)?.unwrap_or(0) != 0,
        on_complete_open_folder: r.get::<_, Option<i32>>(31)?.unwrap_or(0) != 0,
        av_status: r.get(32)?,
        video_format: r.get(33)?,
        custom_category: r.get(34)?,
    })
}

fn row_to_queue(r: &rusqlite::Row<'_>) -> rusqlite::Result<QueueConfig> {
    Ok(QueueConfig {
        id: r.get(0)?,
        name: r.get(1)?,
        max_concurrent: r.get::<_, i64>(2)? as u32,
        start_time: r.get(3)?,
        stop_time: r.get(4)?,
        days_mask: r.get::<_, i64>(5)? as u8,
        post_action: PostAction::from_db(&r.get::<_, String>(6)?),
        post_command: r.get(7)?,
        enabled: r.get::<_, i32>(8)? != 0,
        one_time_start_at: r.get::<_, Option<i64>>(9)?,
        stop_at_end: r.get::<_, Option<i32>>(10)?.unwrap_or(0) != 0,
    })
}
