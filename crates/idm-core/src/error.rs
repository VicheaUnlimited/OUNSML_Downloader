use chrono::DateTime;
use reqwest::StatusCode;
use std::time::Duration;
use thiserror::Error;

pub type Result<T> = std::result::Result<T, CoreError>;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ErrorClassification {
    Retryable,
    AuthOrMissing,
    ValidatorMismatch,
    Fatal,
}

#[derive(Debug, Error)]
pub enum CoreError {
    #[error("HTTP request failed: {0}")]
    Http(#[from] reqwest::Error),

    #[error("HTTP status {status}: {message}")]
    HttpStatus {
        status: u16,
        message: String,
        retry_after: Option<Duration>,
        classification: ErrorClassification,
    },

    #[error("Remote file changed since download started: {0}")]
    ValidatorMismatch(String),

    #[error("Checksum mismatch ({algo}): expected {expected}, got {actual}")]
    ChecksumMismatch {
        algo: String,
        expected: String,
        actual: String,
    },

    #[error("Segment contiguity check failed: {0}")]
    Contiguity(String),

    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),

    #[error("Database error: {0}")]
    Db(#[from] rusqlite::Error),

    #[error("Serialization error: {0}")]
    Serde(#[from] serde_json::Error),

    #[error("Invalid URL or input: {0}")]
    InvalidInput(String),

    #[error("Task not found: {0}")]
    NotFound(String),

    #[error("Operation cancelled")]
    Cancelled,

    #[error("Internal error: {0}")]
    Internal(String),
}

impl CoreError {
    pub fn is_retryable(&self) -> bool {
        match self {
            CoreError::Http(e) => e.is_timeout() || e.is_connect() || e.is_body() || e.is_decode(),
            CoreError::HttpStatus { classification, .. } => {
                *classification == ErrorClassification::Retryable
            }
            CoreError::Io(e) => matches!(
                e.kind(),
                std::io::ErrorKind::TimedOut
                    | std::io::ErrorKind::Interrupted
                    | std::io::ErrorKind::ConnectionReset
                    | std::io::ErrorKind::ConnectionAborted
                    | std::io::ErrorKind::UnexpectedEof
            ),
            _ => false,
        }
    }

    pub fn retry_after(&self) -> Option<Duration> {
        match self {
            CoreError::HttpStatus { retry_after, .. } => *retry_after,
            _ => None,
        }
    }
}

/// Maps HTTP response status codes into actionable retry/auth/fatal classes.
pub fn classify_http_status(status: StatusCode) -> ErrorClassification {
    let code = status.as_u16();
    match code {
        408 | 425 | 429 | 500 | 502 | 503 | 504 | 520..=524 => ErrorClassification::Retryable,
        401 | 403 | 404 | 410 => ErrorClassification::AuthOrMissing,
        412 | 416 => ErrorClassification::ValidatorMismatch,
        _ => ErrorClassification::Fatal,
    }
}

/// Parses an HTTP `Retry-After` header (either integer seconds or IMF-fixdate/RFC 2822).
pub fn parse_retry_after(value: &str) -> Option<Duration> {
    let trimmed = value.trim();
    if let Ok(secs) = trimmed.parse::<u64>() {
        return Some(Duration::from_secs(secs.min(300)));
    }
    if let Ok(target) = DateTime::parse_from_rfc2822(trimmed) {
        let now = chrono::Utc::now();
        let diff = target.signed_duration_since(now);
        if diff.num_seconds() > 0 {
            return Some(Duration::from_secs((diff.num_seconds() as u64).min(300)));
        }
        return Some(Duration::from_secs(1));
    }
    None
}
