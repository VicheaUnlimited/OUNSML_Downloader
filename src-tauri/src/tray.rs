use crate::state::AppState;
use std::sync::Arc;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager};

pub fn setup_tray(app: &AppHandle, state: Arc<AppState>) -> tauri::Result<()> {
    let show_item = MenuItem::with_id(app, "show", "Show OUNSML_Downloader", true, None::<&str>)?;
    let stop_all_item = MenuItem::with_id(app, "stop_all", "Stop All Downloads", true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "quit", "Exit", true, None::<&str>)?;

    let menu = Menu::with_items(app, &[&show_item, &stop_all_item, &quit_item])?;

    let mut builder = TrayIconBuilder::new()
        .menu(&menu)
        .tooltip("OUNSML_Downloader — Download Manager")
        .on_menu_event(move |app_handle, event| match event.id.as_ref() {
            "show" => {
                if let Some(win) = app_handle.get_webview_window("main") {
                    let _ = win.show();
                    let _ = win.unminimize();
                    let _ = win.set_focus();
                }
            }
            "stop_all" => {
                let st = state.clone();
                tauri::async_runtime::spawn(async move {
                    let _ = st.manager.stop_all().await;
                });
            }
            "quit" => {
                state
                    .is_quitting
                    .store(true, std::sync::atomic::Ordering::SeqCst);
                if let Some(dt) = app_handle.get_webview_window("drop_target") {
                    let _ = dt.close();
                }
                state.scheduler.shutdown();
                state.manager.shutdown();
                app_handle.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                if let Some(win) = tray.app_handle().get_webview_window("main") {
                    let _ = win.show();
                    let _ = win.unminimize();
                    let _ = win.set_focus();
                }
            }
        });

    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }

    builder.build(app)?;
    Ok(())
}
