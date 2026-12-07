use axum::body::Body;
use axum::extract::{Path as AxumPath, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::Response;
use axum::routing::get;
use axum::Router;
use chrono::NaiveTime;
use idm_core::engine::manager::DownloadManager;
use idm_core::scheduler::{is_within_schedule_window, Scheduler};
use idm_core::storage::sqlite::SqliteStore;
use idm_core::{
    AddDownloadRequest, ChecksumAlgo, DownloadStatus, PostAction, QueueConfig,
};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs::OpenOptions;
use std::io::Write;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tempfile::TempDir;
use tokio::net::TcpListener;

#[derive(Clone)]
struct MockServerState {
    payload: Arc<Vec<u8>>,
    etag: String,
    supports_ranges: bool,
    throttle_first_range_ms: u64,
    fail_first_attempts: Arc<AtomicUsize>,
    force_status: Arc<std::sync::Mutex<Option<StatusCode>>>,
    range_requests_count: Arc<AtomicUsize>,
    first_request_slow: Arc<AtomicBool>,
}

async fn serve_file(
    State(st): State<MockServerState>,
    AxumPath(_name): AxumPath<String>,
    method: axum::http::Method,
    headers: HeaderMap,
) -> Response {
    if let Some(forced) = *st.force_status.lock().unwrap() {
        return Response::builder()
            .status(forced)
            .body(Body::empty())
            .unwrap();
    }

    let prev_fails = st.fail_first_attempts.load(Ordering::SeqCst);
    if method == axum::http::Method::GET && prev_fails > 0 {
        if st
            .fail_first_attempts
            .compare_exchange(prev_fails, prev_fails - 1, Ordering::SeqCst, Ordering::SeqCst)
            .is_ok()
        {
            return Response::builder()
                .status(StatusCode::SERVICE_UNAVAILABLE)
                .header("Retry-After", "0")
                .body(Body::empty())
                .unwrap();
        }
    }

    let total = st.payload.len() as u64;
    let range_hdr = headers
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);

    if method == axum::http::Method::HEAD {
        return Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_LENGTH, total.to_string())
            .header(
                header::ACCEPT_RANGES,
                if st.supports_ranges { "bytes" } else { "none" },
            )
            .header(header::ETAG, &st.etag)
            .body(Body::empty())
            .unwrap();
    }

    if st.supports_ranges {
        if let Some(r) = range_hdr {
            if let Some(spec) = r.strip_prefix("bytes=") {
                let mut parts = spec.split('-');
                let start: u64 = parts.next().unwrap_or("0").parse().unwrap_or(0);
                let end: u64 = parts
                    .next()
                    .and_then(|s| if s.is_empty() { None } else { s.parse().ok() })
                    .unwrap_or(total - 1)
                    .min(total - 1);

                if start > end || start >= total {
                    return Response::builder()
                        .status(StatusCode::RANGE_NOT_SATISFIABLE)
                        .body(Body::empty())
                        .unwrap();
                }

                st.range_requests_count.fetch_add(1, Ordering::SeqCst);

                let slice = st.payload[start as usize..=end as usize].to_vec();
                let is_slow_first = st.throttle_first_range_ms > 0
                    && start == 0
                    && end > 0
                    && st.first_request_slow.swap(false, Ordering::SeqCst);

                let body = if is_slow_first {
                    let delay_ms = st.throttle_first_range_ms;
                    let stream = async_stream_chunks(slice, 16 * 1024, delay_ms);
                    Body::from_stream(stream)
                } else {
                    Body::from(slice)
                };

                return Response::builder()
                    .status(StatusCode::PARTIAL_CONTENT)
                    .header(header::CONTENT_LENGTH, (end - start + 1).to_string())
                    .header(
                        header::CONTENT_RANGE,
                        format!("bytes {start}-{end}/{total}"),
                    )
                    .header(header::ACCEPT_RANGES, "bytes")
                    .header(header::ETAG, &st.etag)
                    .body(body)
                    .unwrap();
            }
        }
    }

    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_LENGTH, total.to_string())
        .header(
            header::ACCEPT_RANGES,
            if st.supports_ranges { "bytes" } else { "none" },
        )
        .header(header::ETAG, &st.etag)
        .body(Body::from(st.payload.as_ref().clone()))
        .unwrap()
}

fn async_stream_chunks(
    data: Vec<u8>,
    chunk_size: usize,
    delay_per_chunk_ms: u64,
) -> impl futures_util::Stream<Item = std::result::Result<bytes::Bytes, std::io::Error>> {
    let chunks: Vec<Vec<u8>> = data.chunks(chunk_size).map(|c| c.to_vec()).collect();
    futures_util::stream::unfold(0usize, move |idx| {
        let chunks = chunks.clone();
        async move {
            if idx >= chunks.len() {
                return None;
            }
            tokio::time::sleep(Duration::from_millis(delay_per_chunk_ms)).await;
            Some((
                Ok(bytes::Bytes::from(chunks[idx].clone())),
                idx + 1,
            ))
        }
    })
}

async fn start_test_server(state: MockServerState) -> String {
    let app = Router::new()
        .route("/files/:name", get(serve_file).head(serve_file))
        .with_state(state);
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });
    format!("http://{addr}")
}

fn make_payload(size: usize) -> (Arc<Vec<u8>>, String) {
    let mut data = vec![0u8; size];
    for (i, b) in data.iter_mut().enumerate() {
        *b = ((i * 31 + 7) % 251) as u8;
    }
    let hex = hex::encode(Sha256::digest(&data));
    (Arc::new(data), hex)
}

async fn setup_manager(tmp: &TempDir) -> Arc<DownloadManager> {
    let db_path = tmp.path().join("idm_test.db");
    let store = SqliteStore::open(&db_path).unwrap();
    let mgr = DownloadManager::new(store).await.unwrap();
    let mut settings = mgr.get_settings().await;
    settings.default_download_dir = tmp.path().join("downloads").to_string_lossy().to_string();
    settings.temp_dir = tmp.path().join("temp").to_string_lossy().to_string();
    settings.use_category_subfolders = false;
    settings.base_retry_delay_ms = 50;
    settings.max_retry_delay_ms = 200;
    mgr.update_settings(settings).await.unwrap();
    mgr
}

async fn wait_for_status(
    mgr: &DownloadManager,
    id: &str,
    expected: DownloadStatus,
    timeout_secs: u64,
) -> idm_core::DownloadTask {
    let deadline = Instant::now() + Duration::from_secs(timeout_secs);
    loop {
        let detail = mgr.get_download_detail(id).await.unwrap();
        if detail.task.status == expected {
            return detail.task;
        }
        if Instant::now() >= deadline {
            panic!(
                "Timed out waiting for status {:?}; current status={:?}, err={:?}",
                expected, detail.task.status, detail.task.error_message
            );
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

#[tokio::test]
async fn test_segmented_download_and_sha256_verification() {
    let tmp = TempDir::new().unwrap();
    let mgr = setup_manager(&tmp).await;
    let (payload, sha_hex) = make_payload(4 * 1024 * 1024 + 123);

    let base_url = start_test_server(MockServerState {
        payload: payload.clone(),
        etag: "\"v1\"".into(),
        supports_ranges: true,
        throttle_first_range_ms: 0,
        fail_first_attempts: Arc::new(AtomicUsize::new(0)),
        force_status: Arc::new(std::sync::Mutex::new(None)),
        range_requests_count: Arc::new(AtomicUsize::new(0)),
        first_request_slow: Arc::new(AtomicBool::new(false)),
    })
    .await;

    let task = mgr
        .add_download(AddDownloadRequest {
            url: format!("{base_url}/files/archive.zip"),
            filename: Some("archive.zip".into()),
            dest_dir: None,
            category: None,
            headers: None,
            incognito: false,
            max_connections: Some(8),
            speed_limit_bps: None,
            expected_checksum_algo: Some(ChecksumAlgo::Sha256),
            expected_checksum_hex: Some(sha_hex.clone()),
            queue_id: None,
            start_immediately: true,
            ..Default::default()
        })
        .await
        .unwrap();

    let done = wait_for_status(&mgr, &task.id, DownloadStatus::Completed, 15).await;
    assert_eq!(done.actual_checksum_hex.as_deref(), Some(sha_hex.as_str()));

    let out_bytes = std::fs::read(tmp.path().join("downloads").join("archive.zip")).unwrap();
    assert_eq!(out_bytes.as_slice(), payload.as_slice());
    assert!(!tmp.path().join("temp").join(&task.id).exists());
}

#[tokio::test]
async fn test_dynamic_segment_splitting_when_one_segment_is_slow() {
    let tmp = TempDir::new().unwrap();
    let mgr = setup_manager(&tmp).await;
    let (payload, sha_hex) = make_payload(3 * 1024 * 1024);

    let base_url = start_test_server(MockServerState {
        payload: payload.clone(),
        etag: "\"split\"".into(),
        supports_ranges: true,
        throttle_first_range_ms: 25,
        fail_first_attempts: Arc::new(AtomicUsize::new(0)),
        force_status: Arc::new(std::sync::Mutex::new(None)),
        range_requests_count: Arc::new(AtomicUsize::new(0)),
        first_request_slow: Arc::new(AtomicBool::new(true)),
    })
    .await;

    let task = mgr
        .add_download(AddDownloadRequest {
            url: format!("{base_url}/files/video.mp4"),
            filename: Some("video.mp4".into()),
            dest_dir: None,
            category: None,
            headers: None,
            incognito: false,
            max_connections: Some(4),
            speed_limit_bps: None,
            expected_checksum_algo: Some(ChecksumAlgo::Sha256),
            expected_checksum_hex: Some(sha_hex.clone()),
            queue_id: None,
            start_immediately: true,
            ..Default::default()
        })
        .await
        .unwrap();

    let done = wait_for_status(&mgr, &task.id, DownloadStatus::Completed, 20).await;
    assert_eq!(done.actual_checksum_hex.as_deref(), Some(sha_hex.as_str()));

    let detail = mgr.get_download_detail(&task.id).await.unwrap();
    assert!(
        detail.segments.len() > 4,
        "Expected dynamic segment splitting to create > 4 segments, got {}",
        detail.segments.len()
    );
    let out_bytes = std::fs::read(tmp.path().join("downloads").join("video.mp4")).unwrap();
    assert_eq!(out_bytes.as_slice(), payload.as_slice());
}

#[tokio::test]
async fn test_crash_recovery_truncates_uncommitted_chunk_tail_and_resumes() {
    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("crash.db");
    let (payload, sha_hex) = make_payload(2 * 1024 * 1024);

    let base_url = start_test_server(MockServerState {
        payload: payload.clone(),
        etag: "\"crash\"".into(),
        supports_ranges: true,
        throttle_first_range_ms: 15,
        fail_first_attempts: Arc::new(AtomicUsize::new(0)),
        force_status: Arc::new(std::sync::Mutex::new(None)),
        range_requests_count: Arc::new(AtomicUsize::new(0)),
        first_request_slow: Arc::new(AtomicBool::new(true)),
    })
    .await;

    let task_id = {
        let store = SqliteStore::open(&db_path).unwrap();
        let mgr = DownloadManager::new(store).await.unwrap();
        let mut settings = mgr.get_settings().await;
        settings.default_download_dir = tmp.path().join("downloads").to_string_lossy().to_string();
        settings.temp_dir = tmp.path().join("temp").to_string_lossy().to_string();
        settings.use_category_subfolders = false;
        mgr.update_settings(settings).await.unwrap();

        let task = mgr
            .add_download(AddDownloadRequest {
                url: format!("{base_url}/files/crash.bin"),
                filename: Some("crash.bin".into()),
                dest_dir: None,
                category: None,
                headers: None,
                incognito: false,
                max_connections: Some(4),
                speed_limit_bps: None,
                expected_checksum_algo: Some(ChecksumAlgo::Sha256),
                expected_checksum_hex: Some(sha_hex.clone()),
                queue_id: None,
                start_immediately: true,
                ..Default::default()
            })
            .await
            .unwrap();

        tokio::time::sleep(Duration::from_millis(200)).await;
        mgr.pause_download(&task.id).await.unwrap();
        task.id
    };

    // Simulate un-flushed crash garbage appended to seg_0000.part while DB still thinks status was 'downloading'.
    let part_file = tmp.path().join("temp").join(&task_id).join("seg_0000.part");
    if part_file.exists() {
        let mut f = OpenOptions::new().append(true).open(&part_file).unwrap();
        f.write_all(&[0xAA; 4096]).unwrap();
    }
    {
        let store = SqliteStore::open(&db_path).unwrap();
        store
            .update_download_status(task_id.clone(), DownloadStatus::Downloading, None)
            .await
            .unwrap();
    }

    // Reopen DownloadManager -> reconcile_on_startup runs and cleans up trailing bytes.
    let store2 = SqliteStore::open(&db_path).unwrap();
    let mgr2 = DownloadManager::new(store2).await.unwrap();
    let recovered = mgr2.get_download_detail(&task_id).await.unwrap();
    assert_eq!(recovered.task.status, DownloadStatus::Paused);

    mgr2.start_download(&task_id).await.unwrap();
    let done = wait_for_status(&mgr2, &task_id, DownloadStatus::Completed, 15).await;
    assert_eq!(done.actual_checksum_hex.as_deref(), Some(sha_hex.as_str()));

    let out = std::fs::read(tmp.path().join("downloads").join("crash.bin")).unwrap();
    assert_eq!(out.as_slice(), payload.as_slice());
}

#[tokio::test]
async fn test_exponential_backoff_retries_transient_503() {
    let tmp = TempDir::new().unwrap();
    let mgr = setup_manager(&tmp).await;
    let (payload, sha_hex) = make_payload(512 * 1024);

    let base_url = start_test_server(MockServerState {
        payload: payload.clone(),
        etag: "\"retry\"".into(),
        supports_ranges: true,
        throttle_first_range_ms: 0,
        fail_first_attempts: Arc::new(AtomicUsize::new(2)),
        force_status: Arc::new(std::sync::Mutex::new(None)),
        range_requests_count: Arc::new(AtomicUsize::new(0)),
        first_request_slow: Arc::new(AtomicBool::new(false)),
    })
    .await;

    let task = mgr
        .add_download(AddDownloadRequest {
            url: format!("{base_url}/files/retry.tar.gz"),
            filename: Some("retry.tar.gz".into()),
            dest_dir: None,
            category: None,
            headers: None,
            incognito: false,
            max_connections: Some(2),
            speed_limit_bps: None,
            expected_checksum_algo: Some(ChecksumAlgo::Sha256),
            expected_checksum_hex: Some(sha_hex.clone()),
            queue_id: None,
            start_immediately: true,
            ..Default::default()
        })
        .await
        .unwrap();

    let done = wait_for_status(&mgr, &task.id, DownloadStatus::Completed, 15).await;
    assert_eq!(done.actual_checksum_hex.as_deref(), Some(sha_hex.as_str()));
}

#[tokio::test]
async fn test_per_download_bandwidth_throttling() {
    let tmp = TempDir::new().unwrap();
    let mgr = setup_manager(&tmp).await;
    let (payload, sha_hex) = make_payload(600 * 1024);

    let base_url = start_test_server(MockServerState {
        payload: payload.clone(),
        etag: "\"throttle\"".into(),
        supports_ranges: true,
        throttle_first_range_ms: 0,
        fail_first_attempts: Arc::new(AtomicUsize::new(0)),
        force_status: Arc::new(std::sync::Mutex::new(None)),
        range_requests_count: Arc::new(AtomicUsize::new(0)),
        first_request_slow: Arc::new(AtomicBool::new(false)),
    })
    .await;

    // Limit to 300 KB/s on a 600 KB payload -> should take >= ~1.0s (allowing burst buffer).
    let start = Instant::now();
    let task = mgr
        .add_download(AddDownloadRequest {
            url: format!("{base_url}/files/throttled.bin"),
            filename: Some("throttled.bin".into()),
            dest_dir: None,
            category: None,
            headers: None,
            incognito: false,
            max_connections: Some(4),
            speed_limit_bps: Some(300 * 1024),
            expected_checksum_algo: Some(ChecksumAlgo::Sha256),
            expected_checksum_hex: Some(sha_hex),
            queue_id: None,
            start_immediately: true,
            ..Default::default()
        })
        .await
        .unwrap();

    wait_for_status(&mgr, &task.id, DownloadStatus::Completed, 15).await;
    let elapsed = start.elapsed();
    assert!(
        elapsed >= Duration::from_millis(850),
        "Expected throttled transfer >= 850ms, elapsed = {:?}",
        elapsed
    );
}

#[tokio::test]
async fn test_single_stream_fallback_when_ranges_unsupported() {
    let tmp = TempDir::new().unwrap();
    let mgr = setup_manager(&tmp).await;
    let (payload, sha_hex) = make_payload(512 * 1024);

    let base_url = start_test_server(MockServerState {
        payload: payload.clone(),
        etag: "\"noranges\"".into(),
        supports_ranges: false,
        throttle_first_range_ms: 0,
        fail_first_attempts: Arc::new(AtomicUsize::new(0)),
        force_status: Arc::new(std::sync::Mutex::new(None)),
        range_requests_count: Arc::new(AtomicUsize::new(0)),
        first_request_slow: Arc::new(AtomicBool::new(false)),
    })
    .await;

    let task = mgr
        .add_download(AddDownloadRequest {
            url: format!("{base_url}/files/stream.bin"),
            filename: Some("stream.bin".into()),
            dest_dir: None,
            category: None,
            headers: None,
            incognito: false,
            max_connections: Some(8),
            speed_limit_bps: None,
            expected_checksum_algo: Some(ChecksumAlgo::Sha256),
            expected_checksum_hex: Some(sha_hex.clone()),
            queue_id: None,
            start_immediately: true,
            ..Default::default()
        })
        .await
        .unwrap();

    wait_for_status(&mgr, &task.id, DownloadStatus::Completed, 15).await;
    let detail = mgr.get_download_detail(&task.id).await.unwrap();
    assert_eq!(detail.segments.len(), 1);
    assert!(!detail.task.supports_ranges);
}

#[tokio::test]
async fn test_checksum_mismatch_quarantines_and_marks_error() {
    let tmp = TempDir::new().unwrap();
    let mgr = setup_manager(&tmp).await;
    let (payload, _) = make_payload(256 * 1024);

    let base_url = start_test_server(MockServerState {
        payload,
        etag: "\"badsum\"".into(),
        supports_ranges: true,
        throttle_first_range_ms: 0,
        fail_first_attempts: Arc::new(AtomicUsize::new(0)),
        force_status: Arc::new(std::sync::Mutex::new(None)),
        range_requests_count: Arc::new(AtomicUsize::new(0)),
        first_request_slow: Arc::new(AtomicBool::new(false)),
    })
    .await;

    let task = mgr
        .add_download(AddDownloadRequest {
            url: format!("{base_url}/files/corrupt.exe"),
            filename: Some("corrupt.exe".into()),
            dest_dir: None,
            category: None,
            headers: None,
            incognito: false,
            max_connections: Some(4),
            speed_limit_bps: None,
            expected_checksum_algo: Some(ChecksumAlgo::Sha256),
            expected_checksum_hex: Some("0".repeat(64)),
            queue_id: None,
            start_immediately: true,
            ..Default::default()
        })
        .await
        .unwrap();

    let failed = wait_for_status(&mgr, &task.id, DownloadStatus::Error, 15).await;
    assert!(failed
        .error_message
        .unwrap_or_default()
        .contains("Checksum mismatch"));
    assert!(!tmp.path().join("downloads").join("corrupt.exe").exists());
}

#[tokio::test]
async fn test_scheduler_queue_concurrency_and_window_logic() {
    let tmp = TempDir::new().unwrap();
    let mgr = setup_manager(&tmp).await;
    let sched = Scheduler::new(mgr.clone());

    sched
        .upsert_queue(QueueConfig {
            id: "default".into(),
            name: "Main Queue".into(),
            max_concurrent: 2,
            start_time: None,
            stop_time: None,
            days_mask: 127,
            post_action: PostAction::None,
            post_command: None,
            enabled: true,
            one_time_start_at: None,
            stop_at_end: false,
        })
        .await
        .unwrap();

    let (payload, _) = make_payload(256 * 1024);
    let base_url = start_test_server(MockServerState {
        payload,
        etag: "\"q\"".into(),
        supports_ranges: true,
        throttle_first_range_ms: 0,
        fail_first_attempts: Arc::new(AtomicUsize::new(0)),
        force_status: Arc::new(std::sync::Mutex::new(None)),
        range_requests_count: Arc::new(AtomicUsize::new(0)),
        first_request_slow: Arc::new(AtomicBool::new(false)),
    })
    .await;

    let mut ids = Vec::new();
    for i in 0..4 {
        let t = mgr
            .add_download(AddDownloadRequest {
                url: format!("{base_url}/files/q_{i}.zip"),
                filename: Some(format!("q_{i}.zip")),
                dest_dir: None,
                category: None,
                headers: Some(HashMap::new()),
                incognito: false,
                max_connections: Some(2),
                speed_limit_bps: None,
                expected_checksum_algo: None,
                expected_checksum_hex: None,
                queue_id: Some("default".into()),
                start_immediately: false,
                ..Default::default()
            })
            .await
            .unwrap();
        ids.push(t.id);
    }

    sched.reconcile_once().await.unwrap();
    for id in ids {
        wait_for_status(&mgr, &id, DownloadStatus::Completed, 20).await;
    }

    // Overnight window helper test (23:00 -> 06:00).
    let overnight = QueueConfig {
        start_time: Some("23:00".into()),
        stop_time: Some("06:00".into()),
        days_mask: 127,
        ..Default::default()
    };
    assert!(is_within_schedule_window(
        &overnight,
        NaiveTime::from_hms_opt(23, 30, 0).unwrap(),
        1
    ));
    assert!(is_within_schedule_window(
        &overnight,
        NaiveTime::from_hms_opt(4, 15, 0).unwrap(),
        1
    ));
    assert!(!is_within_schedule_window(
        &overnight,
        NaiveTime::from_hms_opt(12, 0, 0).unwrap(),
        1
    ));
}

#[tokio::test]
async fn test_category_subfolder_routing_and_grabber_scan() {
    use idm_core::engine::grabber::extract_html_urls;

    let tmp = TempDir::new().unwrap();
    let db_path = tmp.path().join("cat.db");
    let store = SqliteStore::open(&db_path).unwrap();
    let mgr = DownloadManager::new(store).await.unwrap();
    let mut settings = mgr.get_settings().await;
    settings.default_download_dir = tmp.path().join("downloads").to_string_lossy().to_string();
    settings.temp_dir = tmp.path().join("temp").to_string_lossy().to_string();
    settings.use_category_subfolders = true;
    mgr.update_settings(settings).await.unwrap();

    let (payload, _) = make_payload(128 * 1024);
    let base_url = start_test_server(MockServerState {
        payload: payload.clone(),
        etag: "\"cat\"".into(),
        supports_ranges: true,
        throttle_first_range_ms: 0,
        fail_first_attempts: Arc::new(AtomicUsize::new(0)),
        force_status: Arc::new(std::sync::Mutex::new(None)),
        range_requests_count: Arc::new(AtomicUsize::new(0)),
        first_request_slow: Arc::new(AtomicBool::new(false)),
    })
    .await;

    let task = mgr
        .add_download(AddDownloadRequest {
            url: format!("{base_url}/files/bundle.zip"),
            filename: Some("bundle.zip".into()),
            dest_dir: None,
            category: None,
            headers: None,
            incognito: false,
            max_connections: Some(2),
            speed_limit_bps: None,
            expected_checksum_algo: None,
            expected_checksum_hex: None,
            queue_id: None,
            start_immediately: true,
            ..Default::default()
        })
        .await
        .unwrap();

    wait_for_status(&mgr, &task.id, DownloadStatus::Completed, 15).await;
    assert!(tmp
        .path()
        .join("downloads")
        .join("Compressed")
        .join("bundle.zip")
        .exists());

    let html = r#"<html><body>
        <a href="/releases/app.exe">Download App</a>
        <video src="https://cdn.example.com/demo.mp4"></video>
        <a href="javascript:void(0)">Ignore</a>
    </body></html>"#;
    let links = extract_html_urls(html);
    assert_eq!(links.len(), 2);
    assert_eq!(links[0].0, "/releases/app.exe");
    assert_eq!(links[1].0, "https://cdn.example.com/demo.mp4");
}

#[tokio::test]
async fn test_update_checker_semver_and_manifest_fetch() {
    use idm_core::engine::updater::{is_newer_version, parse_semver_tuple};

    assert_eq!(parse_semver_tuple("v0.2.0-beta.1"), Some((0, 2, 0)));
    assert!(is_newer_version("0.2.0-beta.1", "0.2.0"));
    assert!(is_newer_version("0.2.0", "0.2.1"));
    assert!(!is_newer_version("0.2.0", "0.2.0"));

    let app = Router::new().route(
        "/latest.json",
        get(|| async {
            axum::Json(serde_json::json!({
                "version": "0.3.0",
                "notes": "Added full Khmer UI and Drop Target",
                "url": "https://example.com/IDM_Clone_0.3.0_x64-setup.exe"
            }))
        }),
    );
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });

    let tmp = TempDir::new().unwrap();
    let mgr = setup_manager(&tmp).await;
    let res = mgr
        .check_for_updates("0.2.0", Some(&format!("http://{addr}/latest.json")))
        .await;
    assert!(res.update_available);
    assert_eq!(res.latest_version.as_deref(), Some("0.3.0"));
    assert_eq!(
        res.download_url.as_deref(),
        Some("https://example.com/IDM_Clone_0.3.0_x64-setup.exe")
    );
}

#[tokio::test]
async fn test_ef2_roundtrip_and_txt_parsing() {
    use idm_core::ipc::ef2::parse_ef2_or_txt;

    let sample_ef2 = "\
<
https://cdn.example.com/setup.exe
referer: https://example.com/downloads
User-Agent: CustomAgent/2.0
cookie: sid=xyz
description: Installer build
>
<
ftp://ftp.example.com/pub/data.iso
username: demo
password: secret
>";
    let parsed = parse_ef2_or_txt(sample_ef2);
    assert_eq!(parsed.len(), 2);
    assert_eq!(parsed[0].url, "https://cdn.example.com/setup.exe");
    assert_eq!(
        parsed[0].headers.as_ref().unwrap().get("Referer").map(String::as_str),
        Some("https://example.com/downloads")
    );
    assert_eq!(parsed[0].description.as_deref(), Some("Installer build"));
    assert_eq!(parsed[1].url, "ftp://ftp.example.com/pub/data.iso");
    assert!(parsed[1]
        .headers
        .as_ref()
        .unwrap()
        .get("Authorization")
        .unwrap()
        .starts_with("Basic "));

    let tmp = TempDir::new().unwrap();
    let mgr = setup_manager(&tmp).await;
    let task = mgr
        .add_download(parsed[0].clone())
        .await
        .unwrap();
    let exported = mgr.export_ef2(Some(vec![task.id.clone()])).await.unwrap();
    assert!(exported.contains("https://cdn.example.com/setup.exe"));
    assert!(exported.contains("description: Installer build"));

    let imported = mgr
        .import_ef2("https://example.com/a.zip\n# comment\nhttps://example.com/b.iso", None, false)
        .await
        .unwrap();
    assert_eq!(imported.len(), 2);
}

#[tokio::test]
async fn test_hls_master_parse_and_aes128_stream_download() {
    use cbc::cipher::{block_padding::Pkcs7, BlockEncryptMut, KeyIvInit};
    use idm_core::engine::hls::parse_master_playlist;

    let master = "#EXTM3U\n\
        #EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360\n\
        low/index.m3u8\n\
        #EXT-X-STREAM-INF:BANDWIDTH=3200000,RESOLUTION=1920x1080\n\
        high/index.m3u8\n";
    let variants = parse_master_playlist("https://cdn.example.com/live/master.m3u8", master);
    assert_eq!(variants.len(), 2);
    assert!(variants[0].name.contains("1080p"));
    assert_eq!(variants[0].url, "https://cdn.example.com/live/high/index.m3u8");

    let key = [0x11u8; 16];
    let iv = [0x22u8; 16];
    let iv_hex = format!("0x{}", hex::encode(iv));
    let seg0_plain = b"FAKE_TS_PACKET_00000000000000000001".to_vec();
    let seg1_plain = b"FAKE_TS_PACKET_00000000000000000002".to_vec();

    type Aes128Enc = cbc::Encryptor<aes::Aes128>;
    let encrypt_pkcs7 = |plain: &[u8]| -> Vec<u8> {
        let mut buf = plain.to_vec();
        let msg_len = buf.len();
        buf.resize(msg_len + 16, 0);
        Aes128Enc::new(&key.into(), &iv.into())
            .encrypt_padded_mut::<Pkcs7>(&mut buf, msg_len)
            .unwrap()
            .to_vec()
    };
    let seg0_enc = encrypt_pkcs7(&seg0_plain);
    let seg1_enc = encrypt_pkcs7(&seg1_plain);

    let media_m3u8 = format!(
        "#EXTM3U\n\
        #EXT-X-TARGETDURATION:4\n\
        #EXT-X-KEY:METHOD=AES-128,URI=\"/enc.key\",IV={iv_hex}\n\
        #EXTINF:4.0,\n\
        /seg0.ts\n\
        #EXTINF:4.0,\n\
        /seg1.ts\n\
        #EXT-X-ENDLIST\n"
    );
    let master_body = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720\n/media.m3u8\n";

    let seg0_enc_c = seg0_enc.clone();
    let seg1_enc_c = seg1_enc.clone();
    let app = Router::new()
        .route("/master.m3u8", get(move || async move {
            (
                [(header::CONTENT_TYPE, "application/vnd.apple.mpegurl")],
                master_body,
            )
        }))
        .route("/media.m3u8", get(move || async move { media_m3u8.clone() }))
        .route("/enc.key", get(move || async move { key.to_vec() }))
        .route("/seg0.ts", get(move || async move { seg0_enc_c.clone() }))
        .route("/seg1.ts", get(move || async move { seg1_enc_c.clone() }));

    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });

    let tmp = TempDir::new().unwrap();
    let mgr = setup_manager(&tmp).await;
    // Point ffmpeg to a nonexistent binary to verify reliable `.ts` fallback as well.
    let mut settings = mgr.get_settings().await;
    settings.ffmpeg_path = "__nonexistent_ffmpeg_bin__".into();
    mgr.update_settings(settings).await.unwrap();

    let preview = mgr
        .probe_preview(&format!("http://{addr}/master.m3u8"), None, None)
        .await
        .unwrap();
    assert!(preview.is_hls);
    assert_eq!(preview.hls_variants.len(), 1);
    assert!(preview.hls_variants[0].name.contains("720p"));

    let task = mgr
        .add_download(AddDownloadRequest {
            url: format!("http://{addr}/master.m3u8"),
            filename: Some("clip.mp4".into()),
            start_immediately: true,
            ..Default::default()
        })
        .await
        .unwrap();

    let done = wait_for_status(&mgr, &task.id, DownloadStatus::Completed, 15).await;
    let out_path = std::path::Path::new(&done.dest_dir).join(&done.filename);
    let saved = std::fs::read(&out_path).unwrap();
    let mut expected = seg0_plain;
    expected.extend_from_slice(&seg1_plain);
    assert_eq!(saved, expected);
}

#[tokio::test]
async fn test_ftp_download_and_rest_resume() {
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

    let ftp_payload = Arc::new(b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_FTP_RESUME_OK".to_vec());
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let ctrl_port = listener.local_addr().unwrap().port();
    let payload_srv = ftp_payload.clone();

    tokio::spawn(async move {
        let (ctrl_sock, _) = listener.accept().await.unwrap();
        let (r, mut w) = ctrl_sock.into_split();
        let mut reader = BufReader::new(r);
        w.write_all(b"220 Mock FTP Ready\r\n").await.unwrap();

        let mut data_listener: Option<TcpListener> = None;
        let mut rest_offset: usize = 0;
        let mut line = String::new();
        while reader.read_line(&mut line).await.unwrap_or(0) > 0 {
            let cmd = line.trim();
            if cmd.starts_with("USER ") {
                w.write_all(b"331 Password required\r\n").await.unwrap();
            } else if cmd.starts_with("PASS ") {
                w.write_all(b"230 Logged in\r\n").await.unwrap();
            } else if cmd.starts_with("TYPE ") {
                w.write_all(b"200 Binary mode\r\n").await.unwrap();
            } else if cmd.starts_with("SIZE ") {
                w.write_all(format!("213 {}\r\n", payload_srv.len()).as_bytes())
                    .await
                    .unwrap();
            } else if cmd == "PASV" {
                let dl = TcpListener::bind("127.0.0.1:0").await.unwrap();
                let dport = dl.local_addr().unwrap().port();
                let p1 = dport / 256;
                let p2 = dport % 256;
                data_listener = Some(dl);
                w.write_all(format!("227 Entering Passive Mode (127,0,0,1,{p1},{p2})\r\n").as_bytes())
                    .await
                    .unwrap();
            } else if let Some(off) = cmd.strip_prefix("REST ") {
                rest_offset = off.trim().parse().unwrap_or(0);
                w.write_all(b"350 Restart position accepted\r\n").await.unwrap();
            } else if cmd.starts_with("RETR ") {
                w.write_all(b"150 Opening data connection\r\n").await.unwrap();
                if let Some(dl) = data_listener.take() {
                    let (mut dsock, _) = dl.accept().await.unwrap();
                    dsock.write_all(&payload_srv[rest_offset..]).await.unwrap();
                    dsock.shutdown().await.unwrap();
                }
                w.write_all(b"226 Transfer complete\r\n").await.unwrap();
            } else if cmd == "QUIT" {
                w.write_all(b"221 Goodbye\r\n").await.unwrap();
                break;
            }
            line.clear();
        }
    });

    let tmp = TempDir::new().unwrap();
    let mgr = setup_manager(&tmp).await;
    let mut settings = mgr.get_settings().await;
    settings.use_category_subfolders = false;
    mgr.update_settings(settings).await.unwrap();

    // Pre-seed partial `.ftppart` file to exercise FTP REST resume!
    let dest_dir = tmp.path().join("downloads");
    std::fs::create_dir_all(&dest_dir).unwrap();
    std::fs::write(dest_dir.join("test.bin.ftppart"), &ftp_payload[..10]).unwrap();

    let task = mgr
        .add_download(AddDownloadRequest {
            url: format!("ftp://demo:pass@127.0.0.1:{ctrl_port}/pub/test.bin"),
            filename: Some("test.bin".into()),
            start_immediately: true,
            ..Default::default()
        })
        .await
        .unwrap();

    wait_for_status(&mgr, &task.id, DownloadStatus::Completed, 15).await;
    let saved = std::fs::read(dest_dir.join("test.bin")).unwrap();
    assert_eq!(saved, ftp_payload.as_slice());
}

#[tokio::test]
async fn test_http_401_site_login_prompt_and_mirror_failover() {
    use axum::http::header::AUTHORIZATION;

    let payload = Arc::new(vec![0x5Au8; 128 * 1024]);
    let p_auth = payload.clone();
    let p_mirror = payload.clone();

    let app = Router::new()
        .route(
            "/protected.bin",
            get(move |headers: HeaderMap| {
                let data = p_auth.clone();
                async move {
                    let ok = headers
                        .get(AUTHORIZATION)
                        .and_then(|v| v.to_str().ok())
                        .is_some_and(|v| v == "Basic dXNlcjE6cGFzczE="); // user1:pass1
                    if !ok {
                        return Response::builder()
                            .status(StatusCode::UNAUTHORIZED)
                            .body(Body::empty())
                            .unwrap();
                    }
                    Response::builder()
                        .status(StatusCode::OK)
                        .header(header::CONTENT_LENGTH, data.len().to_string())
                        .body(Body::from(data.as_ref().clone()))
                        .unwrap()
                }
            }),
        )
        .route("/broken-primary.bin", get(|| async { StatusCode::NOT_FOUND }))
        .route(
            "/healthy-mirror.bin",
            get(move || {
                let data = p_mirror.clone();
                async move {
                    Response::builder()
                        .status(StatusCode::OK)
                        .header(header::CONTENT_LENGTH, data.len().to_string())
                        .body(Body::from(data.as_ref().clone()))
                        .unwrap()
                }
            }),
        );

    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });

    let tmp = TempDir::new().unwrap();
    let mgr = setup_manager(&tmp).await;
    let mut settings = mgr.get_settings().await;
    settings.use_category_subfolders = false;
    mgr.update_settings(settings).await.unwrap();

    // 1. Test 401 -> Paused -> AuthRequired event -> submit_site_login_and_resume -> Completed!
    let mut rx = mgr.subscribe();
    let auth_task = mgr
        .add_download(AddDownloadRequest {
            url: format!("http://{addr}/protected.bin"),
            filename: Some("protected.bin".into()),
            max_connections: Some(1),
            start_immediately: true,
            ..Default::default()
        })
        .await
        .unwrap();

    wait_for_status(&mgr, &auth_task.id, DownloadStatus::Paused, 10).await;
    let mut saw_auth_event = false;
    while let Ok(ev) = rx.try_recv() {
        if let idm_core::EngineEvent::AuthRequired { download_id, .. } = ev {
            if download_id == auth_task.id {
                saw_auth_event = true;
            }
        }
    }
    assert!(saw_auth_event, "Expected EngineEvent::AuthRequired for HTTP 401");

    mgr.submit_site_login_and_resume(
        &auth_task.id,
        "user1".into(),
        "pass1".into(),
        true,
    )
    .await
    .unwrap();
    wait_for_status(&mgr, &auth_task.id, DownloadStatus::Completed, 10).await;
    assert_eq!(mgr.list_site_logins().await.unwrap().len(), 1);

    // 2. Test proxy client builder + mirror failover when primary fails mid-transfer!
    let proxy_cfg = idm_core::ProxyConfig {
        mode: idm_core::ProxyMode::Manual,
        protocol: idm_core::ProxyProtocol::Socks5,
        host: "127.0.0.1".into(),
        port: 1080,
        username: Some("u".into()),
        password: Some("p".into()),
        bypass_list: vec!["localhost".into()],
    };
    assert!(idm_core::engine::manager::build_http_client(&proxy_cfg).is_ok());

    // Healthy mirror failover: primary succeeds HEAD (probe) then returns 404 on GET; worker rotates to healthy mirror!
    let p_mirror2 = payload.clone();
    let app2 = Router::new()
        .route(
            "/flaky-primary.bin",
            get(|| async { StatusCode::NOT_FOUND }).head(move || {
                let len = p_mirror2.len();
                async move {
                    Response::builder()
                        .status(StatusCode::OK)
                        .header(header::CONTENT_LENGTH, len.to_string())
                        .header(header::ACCEPT_RANGES, "bytes")
                        .body(Body::empty())
                        .unwrap()
                }
            }),
        )
        .route(
            "/good-mirror.bin",
            get(move |headers: HeaderMap| {
                let data = payload.clone();
                async move {
                    if let Some(r) = headers.get(header::RANGE).and_then(|v| v.to_str().ok()) {
                        if let Some(spec) = r.strip_prefix("bytes=") {
                            let mut parts = spec.split('-');
                            let s: usize = parts.next().unwrap_or("0").parse().unwrap_or(0);
                            let e: usize = parts
                                .next()
                                .and_then(|x| x.parse().ok())
                                .unwrap_or(data.len() - 1)
                                .min(data.len() - 1);
                            return Response::builder()
                                .status(StatusCode::PARTIAL_CONTENT)
                                .header(
                                    header::CONTENT_RANGE,
                                    format!("bytes {s}-{e}/{}", data.len()),
                                )
                                .header(header::CONTENT_LENGTH, (e - s + 1).to_string())
                                .body(Body::from(data[s..=e].to_vec()))
                                .unwrap();
                        }
                    }
                    Response::builder()
                        .status(StatusCode::OK)
                        .header(header::CONTENT_LENGTH, data.len().to_string())
                        .body(Body::from(data.as_ref().clone()))
                        .unwrap()
                }
            }),
        );
    let listener2 = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr2 = listener2.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener2, app2).await.unwrap();
    });

    let mirror_task = mgr
        .add_download(AddDownloadRequest {
            url: format!("http://{addr2}/flaky-primary.bin"),
            mirrors: vec![format!("http://{addr2}/good-mirror.bin")],
            filename: Some("mirrored.bin".into()),
            max_connections: Some(2),
            start_immediately: true,
            ..Default::default()
        })
        .await
        .unwrap();
    wait_for_status(&mgr, &mirror_task.id, DownloadStatus::Completed, 10).await;
    let saved = std::fs::read(tmp.path().join("downloads").join("mirrored.bin")).unwrap();
    assert_eq!(saved.len(), 128 * 1024);

    // 3. Test queue ordering Move Up/Down & redownload reset.
    mgr.move_queue_item(&mirror_task.id, -1).await.unwrap();
    let ordered = mgr.list_downloads().await.unwrap();
    assert_eq!(ordered[0].id, mirror_task.id);
}

#[test]
fn test_video_site_detection_metadata_and_progress_parsing() {
    use idm_core::engine::video_site::{
        build_netscape_cookies_text, is_video_page_url, parse_ytdlp_probe_json,
        parse_ytdlp_progress_line,
    };

    assert!(is_video_page_url("https://www.youtube.com/watch?v=dQw4w9WgXcQ"));
    assert!(is_video_page_url("https://youtu.be/dQw4w9WgXcQ"));
    assert!(is_video_page_url("https://www.youtube.com/shorts/abc123"));
    assert!(!is_video_page_url("https://cdn.example.com/movie.mp4"));
    assert!(!is_video_page_url("https://cdn.example.com/live/master.m3u8"));

    let netscape = build_netscape_cookies_text(
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        "VISITOR_INFO1_LIVE=abc; SID=xyz",
    )
    .unwrap();
    assert!(netscape.contains(".youtube.com\tTRUE\t/\tTRUE"));
    assert!(netscape.contains("VISITOR_INFO1_LIVE\tabc"));

    let sample_json = r#"{
        "title": "Sample: YouTube Video / Test?",
        "formats": [
            { "vcodec": "none", "acodec": "mp4a.40.2", "filesize": 2000000 },
            { "vcodec": "avc1.4d401f", "acodec": "none", "height": 720, "filesize": 18000000 },
            { "vcodec": "avc1.640028", "acodec": "none", "height": 1080, "filesize": 45000000 }
        ]
    }"#;
    let (fname, top_est, variants) = parse_ytdlp_probe_json(sample_json, true).unwrap();
    assert_eq!(fname, "Sample_ YouTube Video _ Test_.mp4");
    assert_eq!(top_est, Some(47_000_000));
    assert!(variants.iter().any(|v| v.name.contains("1080p")));
    assert!(variants.iter().any(|v| v.name.contains("720p")));
    assert!(variants.iter().any(|v| v.name.contains("Audio Only (MP3)")));
    assert!(variants.iter().any(|v| v.name.contains("Audio Only (M4A)")));

    assert_eq!(
        parse_ytdlp_progress_line("IDMPROG:1048576:20971520:NA:2500000.0"),
        Some((1048576, Some(20971520), Some(2500000)))
    );
    assert_eq!(
        parse_ytdlp_progress_line("IDMPROG:512000:NA:4096000:NA"),
        Some((512000, Some(4096000), None))
    );
}

#[tokio::test]
async fn test_torrent_magnet_and_metainfo_parsing_and_probe_preview() {
    use idm_core::engine::torrent::{
        is_torrent_mime_or_filename, is_torrent_target, parse_magnet_summary,
        parse_torrent_bytes_summary,
    };
    use idm_core::models::Category;

    let magnet = "magnet:?xt=urn:btih:cab507494d02ebb1178b38f2e9d7be299c86b862&dn=ubuntu-24.04.iso&xl=5368709120";
    assert!(is_torrent_target(magnet));
    assert!(is_torrent_target("https://example.com/files/archive.torrent?dl=1"));
    assert!(is_torrent_target("file:///C:/Downloads/test.torrent"));
    assert!(!is_torrent_target("https://example.com/setup.exe"));
    assert!(is_torrent_mime_or_filename(Some("application/x-bittorrent"), "get.php"));
    assert!(is_torrent_mime_or_filename(None, "ArchLinux.torrent"));

    let td = TempDir::new().unwrap();
    let store = SqliteStore::open(&td.path().join("db.sqlite")).unwrap();
    let settings = store.get_settings().await.unwrap();

    let mag_summary = parse_magnet_summary(magnet, &settings, None).unwrap();
    assert_eq!(mag_summary.name, "ubuntu-24.04.iso");
    assert_eq!(mag_summary.total_size, Some(5_368_709_120));
    assert_eq!(
        mag_summary.info_hash_hex,
        "cab507494d02ebb1178b38f2e9d7be299c86b862"
    );

    // Construct a minimal valid bencoded single-file `.torrent` metainfo payload.
    let announce = "http://127.0.0.1:9/announce";
    let t_name = "linux-test.iso";
    let header = format!(
        "d8:announce{}:{announce}4:infod6:lengthi1048576e4:name{}:{t_name}12:piece lengthi262144e6:pieces80:",
        announce.len(),
        t_name.len(),
    );
    let mut torrent_bytes = header.into_bytes();
    torrent_bytes.extend_from_slice(&[0xABu8; 80]);
    torrent_bytes.extend_from_slice(b"ee");

    let t_summary = parse_torrent_bytes_summary(&torrent_bytes, &settings, None).unwrap();
    assert_eq!(t_summary.name, "linux-test.iso");
    assert_eq!(t_summary.total_size, Some(1_048_576));
    assert_eq!(t_summary.category, Category::Compressed);

    // Verify DownloadManager::probe_preview handles both magnet: and HTTP .torrent responses cleanly.
    let t_clone = torrent_bytes.clone();
    let router = Router::new().route(
        "/get-torrent",
        get(move || {
            let bytes = t_clone.clone();
            async move {
                (
                    StatusCode::OK,
                    [
                        ("content-type", "application/x-bittorrent"),
                        ("content-disposition", "attachment; filename=\"linux.torrent\""),
                    ],
                    bytes,
                )
            }
        }),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let server_handle = tokio::spawn(async move {
        let _ = axum::serve(listener, router).await;
    });

    let mgr = DownloadManager::new(store).await.unwrap();
    let mag_preview = mgr.probe_preview(magnet, None, None).await.unwrap();
    assert_eq!(mag_preview.filename, "ubuntu-24.04.iso");
    assert_eq!(mag_preview.total_size, Some(5_368_709_120));
    assert_eq!(mag_preview.mime_type.as_deref(), Some("application/x-bittorrent"));

    let http_url = format!("http://{addr}/get-torrent");
    let http_preview = mgr.probe_preview(&http_url, None, None).await.unwrap();
    assert_eq!(http_preview.filename, "linux-test.iso");
    assert_eq!(http_preview.total_size, Some(1_048_576));

    mgr.shutdown();
    server_handle.abort();
}

#[test]
fn test_max_speed_client_and_ytdlp_concurrency_defaults() {
    use idm_core::engine::manager::{build_http1_segment_client, build_http_client};
    use idm_core::engine::throttle::{HierarchicalThrottler, TokenBucket};
    use idm_core::engine::video_site::build_ytdlp_speed_args;
    use idm_core::models::{AppSettings, ProxyConfig};

    let defaults = AppSettings::default();
    assert_eq!(defaults.default_connections, 16);

    assert!(build_http_client(&ProxyConfig::default()).is_ok());
    assert!(build_http1_segment_client(&ProxyConfig::default()).is_ok());

    let global_unlimited = TokenBucket::new(None);
    let dl_unlimited = TokenBucket::new(None);
    let throttler = HierarchicalThrottler::new(global_unlimited.clone(), dl_unlimited.clone());
    assert!(throttler.is_unthrottled());
    assert_eq!(throttler.effective_chunk_size(), 131_072);

    dl_unlimited.set_limit(Some(256 * 1024));
    assert!(!throttler.is_unthrottled());
    assert!(throttler.effective_chunk_size() <= 65_536);

    let yt_args = build_ytdlp_speed_args("https://www.youtube.com/watch?v=dQw4w9WgXcQ", 24);
    assert!(yt_args.windows(2).any(|w| w == ["--concurrent-fragments", "16"]));
    assert!(yt_args.windows(2).any(|w| w == ["--buffer-size", "128K"]));
    assert!(yt_args.windows(2).any(|w| w == ["--socket-timeout", "15"]));
    assert!(yt_args.windows(2).any(|w| w == ["--http-chunk-size", "10M"]));

    let vimeo_args = build_ytdlp_speed_args("https://vimeo.com/12345678", 2);
    assert!(vimeo_args.windows(2).any(|w| w == ["--concurrent-fragments", "4"]));
    assert!(!vimeo_args.iter().any(|a| a == "--http-chunk-size"));
}

#[test]
fn test_torrent_output_plan_creates_subfolder_for_multifile_and_directory_torrents() {
    use idm_core::engine::torrent::plan_torrent_output;
    use std::path::Path;

    let announce = "http://127.0.0.1:9/announce";
    let dest = Path::new("D:\\Downloads");

    // 1. Single-file torrent (BEP-3 `length` present, no `files` list) -> saves file directly in dest_dir.
    let s_name = "ubuntu-24.04.iso";
    let mut single_bytes = format!(
        "d8:announce{}:{announce}4:infod6:lengthi1048576e4:name{}:{s_name}12:piece lengthi262144e6:pieces80:",
        announce.len(),
        s_name.len(),
    )
    .into_bytes();
    single_bytes.extend_from_slice(&[0xABu8; 80]);
    single_bytes.extend_from_slice(b"ee");

    let single_plan = plan_torrent_output(&single_bytes, dest, "fallback").unwrap();
    assert!(!single_plan.is_directory_torrent);
    assert_eq!(single_plan.display_name, "ubuntu-24.04.iso");
    assert_eq!(single_plan.output_folder, dest);
    assert_eq!(single_plan.final_path, dest.join("ubuntu-24.04.iso"));

    // 2. Multi-file directory torrent -> must create <dest_dir>/<torrent_name>/ subfolder.
    let m_name = "Game.Repack.v2";
    let mut multi_bytes = format!(
        "d8:announce{}:{announce}4:infod5:filesld6:lengthi524288e4:pathl9:setup.exeeed6:lengthi524288e4:pathl4:data9:fg-01.bineee4:name{}:{m_name}12:piece lengthi262144e6:pieces80:",
        announce.len(),
        m_name.len(),
    )
    .into_bytes();
    multi_bytes.extend_from_slice(&[0xCDu8; 80]);
    multi_bytes.extend_from_slice(b"ee");

    let multi_plan = plan_torrent_output(&multi_bytes, dest, "fallback").unwrap();
    assert!(multi_plan.is_directory_torrent);
    assert_eq!(multi_plan.display_name, "Game.Repack.v2");
    assert_eq!(multi_plan.output_folder, dest.join("Game.Repack.v2"));
    assert_eq!(multi_plan.final_path, dest.join("Game.Repack.v2"));
    assert_eq!(multi_plan.total_size, Some(1_048_576));

    // 3. Single-entry directory torrent (`files` list with 1 file) -> still creates <dest_dir>/<folder_name>/.
    let d_name = "MovieFolder";
    let mut dir1_bytes = format!(
        "d8:announce{}:{announce}4:infod5:filesld6:lengthi1048576e4:pathl9:movie.mkveee4:name{}:{d_name}12:piece lengthi262144e6:pieces80:",
        announce.len(),
        d_name.len(),
    )
    .into_bytes();
    dir1_bytes.extend_from_slice(&[0xEFu8; 80]);
    dir1_bytes.extend_from_slice(b"ee");

    let dir1_plan = plan_torrent_output(&dir1_bytes, dest, "fallback").unwrap();
    assert!(dir1_plan.is_directory_torrent);
    assert_eq!(dir1_plan.display_name, "MovieFolder");
    assert_eq!(dir1_plan.output_folder, dest.join("MovieFolder"));
}

#[tokio::test]
async fn test_zip_preview_and_single_entry_range_extraction() {
    use flate2::write::DeflateEncoder;
    use flate2::Compression;

    fn build_zip(entries: &[(&str, &[u8], u16)]) -> Vec<u8> {
        let mut archive = Vec::new();
        let mut cd = Vec::new();

        for (name, data, method) in entries {
            let compressed = if *method == 8 {
                let mut enc = DeflateEncoder::new(Vec::new(), Compression::default());
                enc.write_all(data).unwrap();
                enc.finish().unwrap()
            } else {
                data.to_vec()
            };

            let local_off = archive.len() as u32;
            let name_bytes = name.as_bytes();
            let comp_len = compressed.len() as u32;
            let uncomp_len = data.len() as u32;

            // Local file header (30 bytes + name)
            archive.extend_from_slice(b"PK\x03\x04");
            archive.extend_from_slice(&20u16.to_le_bytes()); // version
            archive.extend_from_slice(&0u16.to_le_bytes()); // flags
            archive.extend_from_slice(&method.to_le_bytes());
            archive.extend_from_slice(&0u32.to_le_bytes()); // mod time/date
            archive.extend_from_slice(&0u32.to_le_bytes()); // crc32
            archive.extend_from_slice(&comp_len.to_le_bytes());
            archive.extend_from_slice(&uncomp_len.to_le_bytes());
            archive.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
            archive.extend_from_slice(&0u16.to_le_bytes()); // extra len
            archive.extend_from_slice(name_bytes);
            archive.extend_from_slice(&compressed);

            // Central directory header (46 bytes + name)
            cd.extend_from_slice(b"PK\x01\x02");
            cd.extend_from_slice(&20u16.to_le_bytes());
            cd.extend_from_slice(&20u16.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&method.to_le_bytes());
            cd.extend_from_slice(&0u32.to_le_bytes());
            cd.extend_from_slice(&0u32.to_le_bytes());
            cd.extend_from_slice(&comp_len.to_le_bytes());
            cd.extend_from_slice(&uncomp_len.to_le_bytes());
            cd.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u32.to_le_bytes());
            cd.extend_from_slice(&local_off.to_le_bytes());
            cd.extend_from_slice(name_bytes);
        }

        let cd_off = archive.len() as u32;
        let cd_size = cd.len() as u32;
        archive.extend_from_slice(&cd);

        // End of central directory (22 bytes)
        let count = entries.len() as u16;
        archive.extend_from_slice(b"PK\x05\x06");
        archive.extend_from_slice(&0u16.to_le_bytes());
        archive.extend_from_slice(&0u16.to_le_bytes());
        archive.extend_from_slice(&count.to_le_bytes());
        archive.extend_from_slice(&count.to_le_bytes());
        archive.extend_from_slice(&cd_size.to_le_bytes());
        archive.extend_from_slice(&cd_off.to_le_bytes());
        archive.extend_from_slice(&0u16.to_le_bytes());
        archive
    }

    let txt_payload = b"Hello IDM Clone remote ZIP stored entry!".to_vec();
    let bin_payload: Vec<u8> = (0..16_384).map(|i| ((i * 37) % 251) as u8).collect();
    let zip_bytes = build_zip(&[
        ("docs/readme.txt", &txt_payload, 0),
        ("bin/data.bin", &bin_payload, 8),
    ]);

    let base_url = start_test_server(MockServerState {
        payload: Arc::new(zip_bytes),
        etag: "\"zip-test\"".into(),
        supports_ranges: true,
        throttle_first_range_ms: 0,
        fail_first_attempts: Arc::new(AtomicUsize::new(0)),
        force_status: Arc::new(std::sync::Mutex::new(None)),
        range_requests_count: Arc::new(AtomicUsize::new(0)),
        first_request_slow: Arc::new(AtomicBool::new(false)),
    })
    .await;

    let tmp = TempDir::new().unwrap();
    let store = SqliteStore::open(&tmp.path().join("zip_preview.db")).unwrap();
    let mgr = DownloadManager::new(store).await.unwrap();
    let mut settings = mgr.get_settings().await;
    settings.default_download_dir = tmp.path().join("out").to_string_lossy().to_string();
    settings.use_category_subfolders = false;
    mgr.update_settings(settings.clone()).await.unwrap();

    let zip_url = format!("{base_url}/files/archive.zip");
    let entries = mgr.preview_remote_zip(&zip_url, None).await.unwrap();
    assert_eq!(entries.len(), 2);
    assert_eq!(entries[0].filename, "docs/readme.txt");
    assert_eq!(entries[0].compression_method, 0);
    assert_eq!(entries[1].filename, "bin/data.bin");
    assert_eq!(entries[1].compression_method, 8);
    assert_eq!(entries[1].uncompressed_size, bin_payload.len() as u64);

    let extracted_dir = tmp.path().join("extracted");
    let t1 = mgr
        .download_single_zip_entry(
            &zip_url,
            None,
            entries[0].clone(),
            Some(extracted_dir.to_str().unwrap()),
        )
        .await
        .unwrap();
    assert_eq!(t1.status, DownloadStatus::Completed);
    assert_eq!(
        std::fs::read(extracted_dir.join(&t1.filename)).unwrap(),
        txt_payload
    );

    let t2 = mgr
        .download_single_zip_entry(
            &zip_url,
            None,
            entries[1].clone(),
            Some(extracted_dir.to_str().unwrap()),
        )
        .await
        .unwrap();
    assert_eq!(
        std::fs::read(extracted_dir.join(&t2.filename)).unwrap(),
        bin_payload
    );
}

#[tokio::test]
async fn test_queue_crud_delete_completed_properties_and_grabber_projects() {
    use idm_core::{Category, CustomCategory, GrabberProject};

    let tmp = TempDir::new().unwrap();
    let store = SqliteStore::open(&tmp.path().join("parity.db")).unwrap();
    let mgr = DownloadManager::new(store).await.unwrap();
    let sched = Scheduler::new(mgr.clone());

    // Keep background auto-scheduling paused while testing metadata CRUD with mock URLs.
    sched
        .upsert_queue(QueueConfig {
            id: "default".into(),
            name: "Main Download Queue".into(),
            max_concurrent: 3,
            start_time: None,
            stop_time: None,
            days_mask: 127,
            post_action: PostAction::None,
            post_command: None,
            enabled: false,
            one_time_start_at: None,
            stop_at_end: false,
        })
        .await
        .unwrap();

    let custom_dir = tmp.path().join("CustomFonts");
    std::fs::create_dir_all(&custom_dir).unwrap();

    let mut settings = mgr.get_settings().await;
    settings.default_download_dir = tmp.path().join("dl").to_string_lossy().to_string();
    settings.use_category_subfolders = false;
    settings.custom_categories = vec![CustomCategory {
        id: "fonts".into(),
        name: "Fonts".into(),
        extensions: vec!["woff2".into(), "ttf".into()],
        save_dir: Some(custom_dir.to_string_lossy().to_string()),
    }];
    mgr.update_settings(settings).await.unwrap();

    // Custom queue creation & task routing
    sched
        .upsert_queue(QueueConfig {
            id: "night".into(),
            name: "Night Queue".into(),
            max_concurrent: 1,
            start_time: None,
            stop_time: None,
            days_mask: 127,
            post_action: PostAction::Hibernate,
            post_command: None,
            enabled: false,
            one_time_start_at: Some(chrono::Utc::now().timestamp() + 3600),
            stop_at_end: true,
        })
        .await
        .unwrap();

    let t = mgr
        .add_download(AddDownloadRequest {
            url: "https://example.com/font/inter.woff2".into(),
            filename: Some("inter.woff2".into()),
            queue_id: Some("default".into()),
            start_immediately: false,
            ..Default::default()
        })
        .await
        .unwrap();

    assert_eq!(t.custom_category.as_deref(), Some("fonts"));
    assert_eq!(t.dest_dir, custom_dir.to_string_lossy().to_string());

    // Duplicate check finds existing URL & disk file collision
    std::fs::write(custom_dir.join("inter.woff2"), b"existing").unwrap();
    let dup = mgr
        .check_duplicate_or_exists(
            "https://example.com/font/inter.woff2",
            Some("inter.woff2"),
            None,
            None,
            Some("fonts"),
        )
        .await
        .unwrap();
    assert!(dup.existing_url_task.is_some());
    assert!(dup.disk_file_exists);
    assert_eq!(dup.auto_renamed_filename, "inter (1).woff2");

    // Move to queue -> delete queue resets to default
    mgr.move_download_to_queue(&t.id, "night").await.unwrap();
    let moved = mgr.store().get_download(t.id.clone()).await.unwrap().unwrap();
    assert_eq!(moved.queue_id.as_deref(), Some("night"));

    sched.delete_queue("night").await.unwrap();
    let after_q_del = mgr.store().get_download(t.id.clone()).await.unwrap().unwrap();
    assert_eq!(after_q_del.queue_id.as_deref(), Some("default"));

    // Update properties
    let updated = mgr
        .update_download_properties(
            &t.id,
            "https://mirror.example.com/inter-v4.woff2".into(),
            "inter-v4.woff2".into(),
            custom_dir.to_string_lossy().to_string(),
            Category::Documents,
            None,
            12,
            Some("Updated mirror".into()),
            vec!["https://fallback.example.com/inter.woff2".into()],
        )
        .await
        .unwrap();
    assert_eq!(updated.filename, "inter-v4.woff2");
    assert_eq!(updated.max_connections, 12);
    assert_eq!(updated.description.as_deref(), Some("Updated mirror"));
    assert_eq!(updated.mirrors.len(), 1);

    // Delete All Completed clears only Completed tasks
    mgr.store()
        .mark_download_completed(t.id.clone(), "inter-v4.woff2".into(), 100, None)
        .await
        .unwrap();
    let t_paused = mgr
        .add_download(AddDownloadRequest {
            url: "https://example.com/keep.zip".into(),
            filename: Some("keep.zip".into()),
            start_immediately: false,
            ..Default::default()
        })
        .await
        .unwrap();
    let removed = mgr.delete_completed_downloads().await.unwrap();
    assert_eq!(removed, vec![t.id.clone()]);
    assert!(mgr.store().get_download(t.id).await.unwrap().is_none());
    assert!(mgr.store().get_download(t_paused.id).await.unwrap().is_some());

    // Grabber project save / list / delete
    let proj = GrabberProject {
        id: "p1".into(),
        name: "Docs Mirror".into(),
        root_url: "https://docs.example.com/".into(),
        max_depth: 2,
        same_domain_only: true,
        preset: "Documents".into(),
        custom_extensions: "pdf".into(),
        preserve_folder_structure: true,
        updated_at: 1_700_000_000,
    };
    mgr.upsert_grabber_project(proj).await.unwrap();
    assert_eq!(mgr.list_grabber_projects().await.unwrap().len(), 1);
    mgr.delete_grabber_project("p1").await.unwrap();
    assert!(mgr.list_grabber_projects().await.unwrap().is_empty());
}
