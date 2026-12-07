use idm_core::{AddDownloadRequest, DownloadManager, Scheduler};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

pub struct AppState {
    pub manager: Arc<DownloadManager>,
    pub scheduler: Arc<Scheduler>,
    pub browser_host_status: Mutex<String>,
    pub is_quitting: AtomicBool,
    pub minimize_to_tray: AtomicBool,
    pub show_progress_on_start: AtomicBool,
    pub show_complete_dialog: AtomicBool,
    pub pending_confirms: Mutex<HashMap<String, AddDownloadRequest>>,
    pub confirm_seq: AtomicU64,
}

impl AppState {
    pub fn insert_pending_confirm(&self, req: AddDownloadRequest) -> String {
        let seq = self.confirm_seq.fetch_add(1, Ordering::Relaxed);
        let id = format!("req_{seq}");
        if let Ok(mut map) = self.pending_confirms.lock() {
            map.insert(id.clone(), req);
        }
        id
    }
}
