use crate::engine::manager::DownloadManager;
use crate::error::Result;
use crate::models::{DownloadStatus, EngineEvent, PostAction, QueueConfig};
use chrono::{Datelike, Local, NaiveTime, Weekday};
use std::collections::HashSet;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{broadcast, Mutex, Notify};
use tokio_util::sync::CancellationToken;

pub struct Scheduler {
    manager: Arc<DownloadManager>,
    wake_notify: Arc<Notify>,
    shutdown_token: CancellationToken,
    completed_notified_queues: Mutex<HashSet<String>>,
    event_tx: broadcast::Sender<EngineEvent>,
}

impl Scheduler {
    pub fn new(manager: Arc<DownloadManager>) -> Arc<Self> {
        let (event_tx, _) = broadcast::channel(64);
        let sched = Arc::new(Self {
            manager,
            wake_notify: Arc::new(Notify::new()),
            shutdown_token: CancellationToken::new(),
            completed_notified_queues: Mutex::new(HashSet::new()),
            event_tx,
        });
        Self::spawn_loop(sched.clone());
        sched
    }

    pub fn subscribe(&self) -> broadcast::Receiver<EngineEvent> {
        self.event_tx.subscribe()
    }

    pub fn trigger_reconcile(&self) {
        self.wake_notify.notify_one();
    }

    pub async fn list_queues(&self) -> Result<Vec<QueueConfig>> {
        self.manager.store().list_queues().await
    }

    pub async fn upsert_queue(&self, queue: QueueConfig) -> Result<()> {
        self.manager.store().upsert_queue(queue).await?;
        self.trigger_reconcile();
        Ok(())
    }

    pub async fn delete_queue(&self, queue_id: &str) -> Result<()> {
        self.manager.store().delete_queue(queue_id.to_string()).await?;
        self.completed_notified_queues.lock().await.remove(queue_id);
        self.trigger_reconcile();
        Ok(())
    }

    /// Pauses all active downloads currently belonging to `queue_id`.
    pub async fn stop_queue_now(&self, queue_id: &str) -> Result<()> {
        let downloads = self.manager.store().list_downloads().await?;
        for task in downloads {
            if task.queue_id.as_deref() == Some(queue_id) && task.status.is_active() {
                let _ = self.manager.pause_download(&task.id).await;
            }
        }
        Ok(())
    }

    /// Immediately starts queued items in `queue_id` up to `max_concurrent` regardless of time window.
    pub async fn start_queue_now(&self, queue_id: &str) -> Result<()> {
        let queues = self.list_queues().await?;
        let queue = queues
            .into_iter()
            .find(|q| q.id == queue_id)
            .unwrap_or_default();
        self.promote_queue_tasks(&queue).await
    }

    /// Evaluates queue time windows, concurrency limits, and completion triggers.
    pub async fn reconcile_once(&self) -> Result<()> {
        let queues = self.manager.store().list_queues().await?;
        let now = Local::now();
        let current_time = now.time();
        let weekday_bit = weekday_to_bit(now.weekday());

        let downloads = self.manager.store().list_downloads().await?;

        for queue in queues {
            if !queue.enabled {
                continue;
            }

            let one_time_ready = queue
                .one_time_start_at
                .is_none_or(|ts| now.timestamp() >= ts);
            let in_window =
                one_time_ready && is_within_schedule_window(&queue, current_time, weekday_bit);
            let queue_tasks: Vec<_> = downloads
                .iter()
                .filter(|d| d.queue_id.as_deref() == Some(queue.id.as_str()))
                .collect();

            if !in_window {
                // Outside active window: pause active queue tasks if a schedule window is configured.
                if queue.start_time.is_some() || queue.stop_time.is_some() {
                    for task in queue_tasks {
                        if task.status.is_active() {
                            let _ = self.manager.pause_download(&task.id).await;
                        }
                    }
                }
                continue;
            }

            let active_in_queue = queue_tasks.iter().filter(|d| d.status.is_active()).count() as u32;
            let queued_in_queue: Vec<_> = queue_tasks
                .iter()
                .filter(|d| d.status == DownloadStatus::Queued)
                .collect();

            if active_in_queue == 0 && queued_in_queue.is_empty() {
                let has_completed = queue_tasks
                    .iter()
                    .any(|d| d.status == DownloadStatus::Completed);
                if has_completed && queue.post_action != PostAction::None {
                    let mut notified = self.completed_notified_queues.lock().await;
                    if !notified.contains(&queue.id) {
                        notified.insert(queue.id.clone());
                        let _ = self.event_tx.send(EngineEvent::QueueCompleted {
                            queue_id: queue.id.clone(),
                            post_action: queue.post_action,
                        });
                    }
                }
                continue;
            }

            // Reset queue completion marker when queued/active work exists.
            self.completed_notified_queues
                .lock()
                .await
                .remove(&queue.id);

            self.promote_queue_tasks(&queue).await?;
        }

        Ok(())
    }

    async fn promote_queue_tasks(&self, queue: &QueueConfig) -> Result<()> {
        let mut downloads = self.manager.store().list_downloads().await?;
        // Promote oldest queued downloads first (FIFO).
        downloads.sort_by_key(|d| d.created_at);

        let queue_tasks: Vec<_> = downloads
            .into_iter()
            .filter(|d| d.queue_id.as_deref() == Some(queue.id.as_str()))
            .collect();

        let mut active_count = queue_tasks
            .iter()
            .filter(|d| d.status.is_active())
            .count() as u32;

        for task in queue_tasks {
            if active_count >= queue.max_concurrent {
                break;
            }
            if task.status == DownloadStatus::Queued {
                if self.manager.start_download(&task.id).await.is_ok() {
                    active_count += 1;
                }
            }
        }

        Ok(())
    }

    fn spawn_loop(sched: Arc<Self>) {
        let mut mgr_events = sched.manager.subscribe();
        tokio::spawn(async move {
            let mut ticker = tokio::time::interval(Duration::from_secs(15));
            loop {
                tokio::select! {
                    _ = sched.shutdown_token.cancelled() => break,
                    _ = sched.wake_notify.notified() => {}
                    _ = ticker.tick() => {}
                    ev = mgr_events.recv() => {
                        match ev {
                            Ok(EngineEvent::TaskAdded { .. })
                            | Ok(EngineEvent::TaskUpdated { .. })
                            | Ok(EngineEvent::TaskRemoved { .. }) => {}
                            _ => continue,
                        }
                    }
                }
                let _ = sched.reconcile_once().await;
            }
        });
    }

    pub fn shutdown(&self) {
        self.shutdown_token.cancel();
    }
}

fn weekday_to_bit(wd: Weekday) -> u8 {
    match wd {
        Weekday::Mon => 1 << 0,
        Weekday::Tue => 1 << 1,
        Weekday::Wed => 1 << 2,
        Weekday::Thu => 1 << 3,
        Weekday::Fri => 1 << 4,
        Weekday::Sat => 1 << 5,
        Weekday::Sun => 1 << 6,
    }
}

pub fn is_within_schedule_window(queue: &QueueConfig, now: NaiveTime, weekday_bit: u8) -> bool {
    if (queue.days_mask & weekday_bit) == 0 {
        return false;
    }

    let start = queue
        .start_time
        .as_deref()
        .and_then(|s| NaiveTime::parse_from_str(s.trim(), "%H:%M").ok());
    let stop = queue
        .stop_time
        .as_deref()
        .and_then(|s| NaiveTime::parse_from_str(s.trim(), "%H:%M").ok());

    match (start, stop) {
        (None, None) => true,
        (Some(st), None) => now >= st,
        (None, Some(sp)) => now <= sp,
        (Some(st), Some(sp)) => {
            if st <= sp {
                now >= st && now <= sp
            } else {
                // Overnight window (e.g., 23:00 -> 06:00).
                now >= st || now <= sp
            }
        }
    }
}
