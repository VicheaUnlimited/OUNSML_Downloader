CREATE TABLE IF NOT EXISTS queues (
    id              TEXT PRIMARY KEY,
    name            TEXT NOT NULL,
    max_concurrent  INTEGER NOT NULL DEFAULT 3,
    start_time      TEXT,
    stop_time       TEXT,
    days_mask       INTEGER NOT NULL DEFAULT 127,
    post_action     TEXT NOT NULL DEFAULT 'none',
    post_command    TEXT,
    enabled         INTEGER NOT NULL DEFAULT 1
);

INSERT OR IGNORE INTO queues (id, name, max_concurrent, start_time, stop_time, days_mask, post_action, enabled)
VALUES ('default', 'Main Download Queue', 3, NULL, NULL, 127, 'none', 1);

CREATE TABLE IF NOT EXISTS downloads (
    id                      TEXT PRIMARY KEY,
    url                     TEXT NOT NULL,
    final_url               TEXT,
    filename                TEXT NOT NULL,
    dest_dir                TEXT NOT NULL,
    temp_dir                TEXT NOT NULL,
    category                TEXT NOT NULL,
    mime_type               TEXT,
    total_size              INTEGER,
    downloaded_bytes        INTEGER NOT NULL DEFAULT 0,
    supports_ranges         INTEGER NOT NULL DEFAULT 0,
    etag                    TEXT,
    last_modified           TEXT,
    headers_json            TEXT,
    incognito               INTEGER NOT NULL DEFAULT 0,
    expected_checksum_algo  TEXT,
    expected_checksum_hex   TEXT,
    actual_checksum_hex     TEXT,
    status                  TEXT NOT NULL,
    error_message           TEXT,
    max_connections         INTEGER NOT NULL DEFAULT 8,
    speed_limit_bps         INTEGER,
    retry_count             INTEGER NOT NULL DEFAULT 0,
    queue_id                TEXT REFERENCES queues(id) ON DELETE SET NULL,
    created_at              INTEGER NOT NULL,
    last_try_at             INTEGER NOT NULL,
    completed_at            INTEGER
);

CREATE TABLE IF NOT EXISTS segments (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    download_id      TEXT NOT NULL REFERENCES downloads(id) ON DELETE CASCADE,
    segment_index    INTEGER NOT NULL,
    start_byte       INTEGER NOT NULL,
    end_byte         INTEGER NOT NULL,
    downloaded_bytes INTEGER NOT NULL DEFAULT 0,
    temp_filename    TEXT NOT NULL,
    status           TEXT NOT NULL,
    updated_at       INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_segments_download ON segments(download_id, start_byte);
CREATE INDEX IF NOT EXISTS idx_downloads_status  ON downloads(status);

CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
