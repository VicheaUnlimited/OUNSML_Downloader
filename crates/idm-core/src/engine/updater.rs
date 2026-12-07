use crate::models::UpdateCheckResult;
use chrono::Utc;
use reqwest::Client;
use serde_json::Value;

/// Extracts `(major, minor, patch)` numeric version parts from strings like `"v0.2.0-beta.1"`.
pub fn parse_semver_tuple(raw: &str) -> Option<(u64, u64, u64)> {
    let trimmed = raw.trim().trim_start_matches(['v', 'V']);
    let core = trimmed.split(['-', '+']).next()?;
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    let patch = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    Some((major, minor, patch))
}

pub fn is_newer_version(current: &str, candidate: &str) -> bool {
    match (parse_semver_tuple(current), parse_semver_tuple(candidate)) {
        (Some(cur), Some(cand)) => {
            if cand != cur {
                cand > cur
            } else {
                // Treat stable release (no prerelease suffix) as newer than prerelease of same number.
                let cur_pre = current.contains('-');
                let cand_pre = candidate.contains('-');
                cur_pre && !cand_pre
            }
        }
        _ => false,
    }
}

/// Checks a remote update JSON endpoint (Tauri updater manifest or GitHub Releases API).
pub async fn check_for_updates(
    client: &Client,
    current_version: &str,
    manifest_url: &str,
) -> UpdateCheckResult {
    let checked_at = Utc::now().timestamp();
    let trimmed_url = manifest_url.trim();

    if trimmed_url.is_empty() {
        return UpdateCheckResult {
            current_version: current_version.to_string(),
            latest_version: Some(current_version.to_string()),
            update_available: false,
            release_notes: None,
            download_url: None,
            checked_at,
            message: "No remote update feed configured yet. Running local Beta build.".to_string(),
        };
    }

    let resp = match client
        .get(trimmed_url)
        .header(reqwest::header::USER_AGENT, "IDM-Clone-Updater/0.2")
        .send()
        .await
    {
        Ok(r) => r,
        Err(e) => {
            return UpdateCheckResult {
                current_version: current_version.to_string(),
                latest_version: None,
                update_available: false,
                release_notes: None,
                download_url: None,
                checked_at,
                message: format!("Update check failed: {e}"),
            };
        }
    };

    if !resp.status().is_success() {
        return UpdateCheckResult {
            current_version: current_version.to_string(),
            latest_version: None,
            update_available: false,
            release_notes: None,
            download_url: None,
            checked_at,
            message: format!("Update server returned HTTP {}", resp.status().as_u16()),
        };
    }

    let body = match resp.text().await {
        Ok(t) => t,
        Err(e) => {
            return UpdateCheckResult {
                current_version: current_version.to_string(),
                latest_version: None,
                update_available: false,
                release_notes: None,
                download_url: None,
                checked_at,
                message: format!("Failed to read update manifest body: {e}"),
            };
        }
    };

    let json: Value = match serde_json::from_str(&body) {
        Ok(v) => v,
        Err(e) => {
            return UpdateCheckResult {
                current_version: current_version.to_string(),
                latest_version: None,
                update_available: false,
                release_notes: None,
                download_url: None,
                checked_at,
                message: format!("Invalid update manifest JSON: {e}"),
            };
        }
    };

    let latest_version = json
        .get("version")
        .or_else(|| json.get("tag_name"))
        .and_then(|v| v.as_str())
        .map(|s| s.trim_start_matches(['v', 'V']).to_string());

    let release_notes = json
        .get("notes")
        .or_else(|| json.get("body"))
        .and_then(|v| v.as_str())
        .map(str::to_string);

    let download_url = extract_download_url(&json);

    let update_available = latest_version
        .as_deref()
        .is_some_and(|latest| is_newer_version(current_version, latest));

    let message = if update_available {
        format!(
            "New version {} is available!",
            latest_version.as_deref().unwrap_or("")
        )
    } else {
        "You are using the latest version.".to_string()
    };

    UpdateCheckResult {
        current_version: current_version.to_string(),
        latest_version,
        update_available,
        release_notes,
        download_url,
        checked_at,
        message,
    }
}

fn extract_download_url(json: &Value) -> Option<String> {
    if let Some(direct) = json.get("url").and_then(|v| v.as_str()) {
        return Some(direct.to_string());
    }
    if let Some(win_url) = json
        .get("platforms")
        .and_then(|p| p.get("windows-x86_64"))
        .and_then(|w| w.get("url"))
        .and_then(|v| v.as_str())
    {
        return Some(win_url.to_string());
    }
    if let Some(assets) = json.get("assets").and_then(|a| a.as_array()) {
        for asset in assets {
            let name = asset
                .get("name")
                .and_then(|n| n.as_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            if name.ends_with(".exe") || name.ends_with(".msi") {
                if let Some(u) = asset.get("browser_download_url").and_then(|v| v.as_str()) {
                    return Some(u.to_string());
                }
            }
        }
    }
    None
}
