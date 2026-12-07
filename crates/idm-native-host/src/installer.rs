use serde::Serialize;
use std::path::Path;
#[cfg(not(target_os = "windows"))]
use std::path::PathBuf;

pub const HOST_NAME: &str = "com.idmclone.native_host";
pub const DEFAULT_CHROMIUM_EXTENSION_ID: &str = "igimnpajjafpkbmfhnkdmdmmcdkpcdog";
pub const DEFAULT_FIREFOX_EXTENSION_ID: &str = "idm-clone@example.org";

#[derive(Serialize)]
struct ChromiumHostManifest<'a> {
    name: &'a str,
    description: &'a str,
    path: String,
    #[serde(rename = "type")]
    host_type: &'a str,
    allowed_origins: Vec<String>,
}

#[derive(Serialize)]
struct FirefoxHostManifest<'a> {
    name: &'a str,
    description: &'a str,
    path: String,
    #[serde(rename = "type")]
    host_type: &'a str,
    allowed_extensions: Vec<String>,
}

/// Generates Native Messaging JSON manifests for Chromium and Firefox and registers them
/// in the platform-specific browser locations. Returns a summary list of installed targets.
pub fn install_native_messaging_hosts(
    host_exe_path: &Path,
    chromium_extension_ids: &[String],
    firefox_extension_ids: &[String],
) -> std::io::Result<Vec<String>> {
    let exe_str = host_exe_path.to_string_lossy().to_string();

    let chrome_ids: Vec<String> = if chromium_extension_ids.is_empty() {
        vec![DEFAULT_CHROMIUM_EXTENSION_ID.to_string()]
    } else {
        chromium_extension_ids.to_vec()
    };

    let ff_ids: Vec<String> = if firefox_extension_ids.is_empty() {
        vec![DEFAULT_FIREFOX_EXTENSION_ID.to_string()]
    } else {
        firefox_extension_ids.to_vec()
    };

    let chromium_manifest = ChromiumHostManifest {
        name: HOST_NAME,
        description: "IDM Clone Native Messaging Host",
        path: exe_str.clone(),
        host_type: "stdio",
        allowed_origins: chrome_ids
            .iter()
            .map(|id| format!("chrome-extension://{}/", id.trim()))
            .collect(),
    };

    let firefox_manifest = FirefoxHostManifest {
        name: HOST_NAME,
        description: "IDM Clone Native Messaging Host",
        path: exe_str,
        host_type: "stdio",
        allowed_extensions: ff_ids.iter().map(|id| id.trim().to_string()).collect(),
    };

    let chromium_json = serde_json::to_string_pretty(&chromium_manifest)
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e))?;
    let firefox_json = serde_json::to_string_pretty(&firefox_manifest)
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e))?;

    let mut installed_targets = Vec::new();

    #[cfg(target_os = "windows")]
    {
        use winreg::enums::HKEY_CURRENT_USER;
        use winreg::RegKey;

        let manifest_dir = dirs::data_local_dir()
            .unwrap_or_else(std::env::temp_dir)
            .join("IDM_Clone")
            .join("native-messaging");
        std::fs::create_dir_all(&manifest_dir)?;

        let chrome_path = manifest_dir.join(format!("{HOST_NAME}.chromium.json"));
        let firefox_path = manifest_dir.join(format!("{HOST_NAME}.firefox.json"));
        std::fs::write(&chrome_path, &chromium_json)?;
        std::fs::write(&firefox_path, &firefox_json)?;

        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let chromium_reg_paths = [
            ("Chrome", format!(r"Software\Google\Chrome\NativeMessagingHosts\{HOST_NAME}")),
            ("Edge", format!(r"Software\Microsoft\Edge\NativeMessagingHosts\{HOST_NAME}")),
            ("Brave", format!(r"Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\{HOST_NAME}")),
        ];

        for (browser, reg_subkey) in chromium_reg_paths {
            let (key, _) = hkcu.create_subkey(&reg_subkey)?;
            key.set_value("", &chrome_path.to_string_lossy().to_string())?;
            installed_targets.push(format!("{browser} (HKCU\\{reg_subkey})"));
        }

        let ff_subkey = format!(r"Software\Mozilla\NativeMessagingHosts\{HOST_NAME}");
        let (ff_key, _) = hkcu.create_subkey(&ff_subkey)?;
        ff_key.set_value("", &firefox_path.to_string_lossy().to_string())?;
        installed_targets.push(format!("Firefox (HKCU\\{ff_subkey})"));
    }

    #[cfg(target_os = "macos")]
    {
        if let Some(app_support) = dirs::data_local_dir() {
            let targets = [
                ("Chrome", app_support.join("Google/Chrome/NativeMessagingHosts"), &chromium_json),
                ("Edge", app_support.join("Microsoft Edge/NativeMessagingHosts"), &chromium_json),
                ("Brave", app_support.join("BraveSoftware/Brave-Browser/NativeMessagingHosts"), &chromium_json),
                ("Firefox", app_support.join("Mozilla/NativeMessagingHosts"), &firefox_json),
            ];
            for (browser, dir, payload) in targets {
                write_unix_manifest(&dir, payload)?;
                installed_targets.push(format!("{browser} ({})", dir.display()));
            }
        }
    }

    #[cfg(target_os = "linux")]
    {
        if let Some(config_dir) = dirs::config_dir() {
            let chromium_targets = [
                ("Chrome", config_dir.join("google-chrome/NativeMessagingHosts")),
                ("Chromium", config_dir.join("chromium/NativeMessagingHosts")),
                ("Edge", config_dir.join("microsoft-edge/NativeMessagingHosts")),
                ("Brave", config_dir.join("BraveSoftware/Brave-Browser/NativeMessagingHosts")),
            ];
            for (browser, dir) in chromium_targets {
                write_unix_manifest(&dir, &chromium_json)?;
                installed_targets.push(format!("{browser} ({})", dir.display()));
            }
        }
        if let Some(home) = dirs::home_dir() {
            let ff_dir = home.join(".mozilla/native-messaging-hosts");
            write_unix_manifest(&ff_dir, &firefox_json)?;
            installed_targets.push(format!("Firefox ({})", ff_dir.display()));
        }
    }

    Ok(installed_targets)
}

#[cfg(not(target_os = "windows"))]
fn write_unix_manifest(dir: &PathBuf, json_content: &str) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    std::fs::write(dir.join(format!("{HOST_NAME}.json")), json_content)
}

pub fn render_manifest_preview(
    host_exe_path: &Path,
    chromium_id: &str,
    firefox_id: &str,
) -> (String, String) {
    let c = ChromiumHostManifest {
        name: HOST_NAME,
        description: "IDM Clone Native Messaging Host",
        path: host_exe_path.to_string_lossy().to_string(),
        host_type: "stdio",
        allowed_origins: vec![format!("chrome-extension://{}/", chromium_id.trim())],
    };
    let f = FirefoxHostManifest {
        name: HOST_NAME,
        description: "IDM Clone Native Messaging Host",
        path: host_exe_path.to_string_lossy().to_string(),
        host_type: "stdio",
        allowed_extensions: vec![firefox_id.trim().to_string()],
    };
    (
        serde_json::to_string_pretty(&c).unwrap_or_default(),
        serde_json::to_string_pretty(&f).unwrap_or_default(),
    )
}

/// Returns `true` if Native Messaging manifests/registry entries are missing or point
/// to a different `idm-native-host` executable path than `expected_host_exe`.
pub fn needs_native_host_install(expected_host_exe: &Path) -> bool {
    let expected_str = expected_host_exe.to_string_lossy();

    #[cfg(target_os = "windows")]
    {
        use winreg::enums::HKEY_CURRENT_USER;
        use winreg::RegKey;

        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let subkeys = [
            format!(r"Software\Google\Chrome\NativeMessagingHosts\{HOST_NAME}"),
            format!(r"Software\Microsoft\Edge\NativeMessagingHosts\{HOST_NAME}"),
            format!(r"Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\{HOST_NAME}"),
        ];
        for sub in subkeys {
            let Ok(key) = hkcu.open_subkey(&sub) else {
                return true;
            };
            let Ok(manifest_path) = key.get_value::<String, _>("") else {
                return true;
            };
            let Ok(raw) = std::fs::read_to_string(&manifest_path) else {
                return true;
            };
            let Ok(json) = serde_json::from_str::<serde_json::Value>(&raw) else {
                return true;
            };
            if json.get("path").and_then(|p| p.as_str()) != Some(expected_str.as_ref()) {
                return true;
            }
        }
        false
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = expected_str;
        false
    }
}
