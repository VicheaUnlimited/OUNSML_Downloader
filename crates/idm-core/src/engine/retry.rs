use rand::Rng;
use std::time::Duration;

#[derive(Debug, Clone)]
pub struct RetryPolicy {
    pub max_retries: u32,
    pub base_delay: Duration,
    pub max_delay: Duration,
}

impl RetryPolicy {
    pub fn new(max_retries: u32, base_delay_ms: u64, max_delay_ms: u64) -> Self {
        Self {
            max_retries,
            base_delay: Duration::from_millis(base_delay_ms.max(100)),
            max_delay: Duration::from_millis(max_delay_ms.max(base_delay_ms)),
        }
    }

    /// Computes exponential backoff `base * 2^attempt` with up to 25% jitter,
    /// honoring server-supplied `Retry-After` if larger.
    pub fn next_delay(&self, attempt: u32, server_retry_after: Option<Duration>) -> Duration {
        let exp = 1u64.checked_shl(attempt.min(16)).unwrap_or(u64::MAX);
        let base_ms = self.base_delay.as_millis() as u64;
        let max_ms = self.max_delay.as_millis() as u64;
        let capped_ms = base_ms.saturating_mul(exp).min(max_ms);

        let jitter_range = (capped_ms / 4).max(1);
        let jitter_ms = rand::thread_rng().gen_range(0..=jitter_range);
        let computed = Duration::from_millis(capped_ms.saturating_add(jitter_ms));

        match server_retry_after {
            Some(ra) if ra > computed => ra,
            _ => computed,
        }
    }
}
