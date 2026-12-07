use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::time::Instant;

struct BucketState {
    tokens: f64,
    last_refill: Instant,
}

/// Thread-safe async token bucket supporting live dynamic speed limit updates.
/// Value `0` in `rate_bps` disables throttling (unlimited speed).
pub struct TokenBucket {
    rate_bps: AtomicU64,
    state: Mutex<BucketState>,
}

impl TokenBucket {
    pub fn new(initial_rate_bps: Option<u64>) -> Arc<Self> {
        let rate = initial_rate_bps.unwrap_or(0);
        let initial_tokens = if rate == 0 {
            0.0
        } else {
            (rate as f64 * 0.25).max(32_768.0)
        };
        Arc::new(Self {
            rate_bps: AtomicU64::new(rate),
            state: Mutex::new(BucketState {
                tokens: initial_tokens,
                last_refill: Instant::now(),
            }),
        })
    }

    pub fn set_limit(&self, rate_bps: Option<u64>) {
        let rate = rate_bps.unwrap_or(0);
        self.rate_bps.store(rate, Ordering::Release);
        if let Ok(mut st) = self.state.lock() {
            st.last_refill = Instant::now();
            st.tokens = if rate == 0 {
                0.0
            } else {
                (rate as f64 * 0.25).max(32_768.0)
            };
        }
    }

    pub fn current_limit(&self) -> Option<u64> {
        let rate = self.rate_bps.load(Ordering::Acquire);
        if rate == 0 {
            None
        } else {
            Some(rate)
        }
    }

    /// Suggests an optimal read chunk size so low limits stay smooth instead of stuttering,
    /// while unthrottled transfers stream in 128 KiB slices.
    pub fn suggested_chunk_size(&self) -> usize {
        let rate = self.rate_bps.load(Ordering::Acquire);
        if rate == 0 {
            131_072
        } else {
            ((rate / 20) as usize).clamp(4_096, 65_536)
        }
    }

    pub fn is_unthrottled(&self) -> bool {
        self.rate_bps.load(Ordering::Acquire) == 0
    }

    /// Reserves `bytes` tokens and sleeps outside the lock if the bucket went into deficit.
    pub async fn acquire(&self, bytes: usize) {
        let rate = self.rate_bps.load(Ordering::Acquire);
        if rate == 0 || bytes == 0 {
            return;
        }

        let wait_duration = {
            let mut st = match self.state.lock() {
                Ok(g) => g,
                Err(_) => return,
            };
            let now = Instant::now();
            let elapsed = now.saturating_duration_since(st.last_refill).as_secs_f64();
            let cap = (rate as f64 * 0.25).max(32_768.0);
            st.tokens = (st.tokens + elapsed * rate as f64).min(cap);
            st.last_refill = now;
            st.tokens -= bytes as f64;
            if st.tokens < 0.0 {
                Some(Duration::from_secs_f64((-st.tokens) / rate as f64))
            } else {
                None
            }
        };

        if let Some(d) = wait_duration {
            tokio::time::sleep(d).await;
        }
    }
}

/// Applies both per-download and global rate limits hierarchically.
#[derive(Clone)]
pub struct HierarchicalThrottler {
    pub global: Arc<TokenBucket>,
    pub per_download: Arc<TokenBucket>,
}

impl HierarchicalThrottler {
    pub fn new(global: Arc<TokenBucket>, per_download: Arc<TokenBucket>) -> Self {
        Self {
            global,
            per_download,
        }
    }

    pub fn effective_chunk_size(&self) -> usize {
        self.global
            .suggested_chunk_size()
            .min(self.per_download.suggested_chunk_size())
    }

    pub fn is_unthrottled(&self) -> bool {
        self.global.is_unthrottled() && self.per_download.is_unthrottled()
    }

    pub async fn acquire(&self, bytes: usize) {
        self.per_download.acquire(bytes).await;
        self.global.acquire(bytes).await;
    }
}
