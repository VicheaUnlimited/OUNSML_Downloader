use crate::models::ChecksumAlgo;
use digest::Digest;
use md5::Md5;
use sha2::Sha256;

/// Dual/selectable streaming checksum calculator so merge and integrity verification
/// execute in a single I/O pass.
pub enum StreamHasher {
    Sha256(Sha256),
    Md5(Md5),
}

impl StreamHasher {
    pub fn new(algo: ChecksumAlgo) -> Self {
        match algo {
            ChecksumAlgo::Sha256 => Self::Sha256(Sha256::new()),
            ChecksumAlgo::Md5 => Self::Md5(Md5::new()),
        }
    }

    pub fn update(&mut self, data: &[u8]) {
        match self {
            Self::Sha256(h) => h.update(data),
            Self::Md5(h) => h.update(data),
        }
    }

    pub fn finalize_hex(self) -> String {
        match self {
            Self::Sha256(h) => hex::encode(h.finalize()),
            Self::Md5(h) => hex::encode(h.finalize()),
        }
    }
}

pub fn verify_hex_match(expected: &str, actual: &str) -> bool {
    let norm_expected = expected.trim().to_ascii_lowercase();
    let norm_actual = actual.trim().to_ascii_lowercase();
    !norm_expected.is_empty() && norm_expected == norm_actual
}
