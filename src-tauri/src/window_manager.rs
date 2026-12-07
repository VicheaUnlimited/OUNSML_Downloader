use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

fn safe_window_suffix(raw: &str) -> String {
    raw.chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
        .take(48)
        .collect()
}

pub fn progress_window_label(download_id: &str) -> String {
    format!("progress_{}", safe_window_suffix(download_id))
}

pub fn complete_window_label(download_id: &str) -> String {
    format!("complete_{}", safe_window_suffix(download_id))
}

pub fn open_confirm_window(app: &AppHandle, req_id: &str) {
    let label = format!("confirm_{}", safe_window_suffix(req_id));
    if let Some(existing) = app.get_webview_window(&label) {
        let _ = existing.show();
        let _ = existing.unminimize();
        let _ = existing.set_focus();
        return;
    }
    let url = format!("index.html?mode=confirm&reqId={req_id}");
    if let Ok(win) = WebviewWindowBuilder::new(app, &label, WebviewUrl::App(url.into()))
        .title("Download File Info")
        .inner_size(570.0, 480.0)
        .min_inner_size(490.0, 420.0)
        .resizable(true)
        .center()
        .build()
    {
        let _ = win.show();
        let _ = win.set_focus();
    }
}

pub fn open_progress_window(app: &AppHandle, download_id: &str, title_hint: Option<&str>) {
    let label = progress_window_label(download_id);
    if let Some(existing) = app.get_webview_window(&label) {
        let _ = existing.show();
        let _ = existing.unminimize();
        let _ = existing.set_focus();
        return;
    }
    let title = title_hint
        .filter(|s| !s.trim().is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(|| "Download Progress".to_string());
    let url = format!("index.html?mode=progress&id={download_id}");
    if let Ok(win) = WebviewWindowBuilder::new(app, &label, WebviewUrl::App(url.into()))
        .title(&title)
        .inner_size(530.0, 465.0)
        .min_inner_size(460.0, 240.0)
        .resizable(true)
        .center()
        .build()
    {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();

        // Ensure focus stays on the new progress popup even when confirm_* closes right after submit.
        let app_clone = app.clone();
        let label_clone = label.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(120)).await;
            if let Some(w) = app_clone.get_webview_window(&label_clone) {
                let _ = w.show();
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        });
    }
}

pub fn open_complete_window(app: &AppHandle, download_id: &str, filename_hint: Option<&str>) {
    let label = complete_window_label(download_id);
    if let Some(existing) = app.get_webview_window(&label) {
        let _ = existing.show();
        let _ = existing.unminimize();
        let _ = existing.set_focus();
        return;
    }
    let title = filename_hint
        .filter(|s| !s.trim().is_empty())
        .map(|s| format!("Download complete — {s}"))
        .unwrap_or_else(|| "Download complete".to_string());
    let url = format!("index.html?mode=complete&id={download_id}");
    if let Ok(win) = WebviewWindowBuilder::new(app, &label, WebviewUrl::App(url.into()))
        .title(&title)
        .inner_size(470.0, 335.0)
        .resizable(false)
        .center()
        .build()
    {
        let _ = win.show();
        let _ = win.set_focus();
    }
}

pub fn close_window_if_open(app: &AppHandle, label: &str) {
    if let Some(win) = app.get_webview_window(label) {
        let _ = win.close();
    }
}
