//! 系统托盘与窗口关闭策略。

use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    App, AppHandle, Manager, Runtime, WindowEvent,
};

pub const MENU_SHOW: &str = "tray-show";
pub const MENU_QUIT: &str = "tray-quit";

static TRAY_ACTIVE: AtomicBool = AtomicBool::new(false);
static QUITTING: AtomicBool = AtomicBool::new(false);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CloseAction {
    HideToTray,
    AllowClose,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ClickAction {
    Hide,
    ShowAndFocus,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MenuAction {
    Show,
    Quit,
}

pub fn close_action(tray_active: bool, quitting: bool) -> CloseAction {
    if tray_active && !quitting {
        CloseAction::HideToTray
    } else {
        CloseAction::AllowClose
    }
}

pub fn click_action(visible: bool, minimized: bool, focused: bool) -> ClickAction {
    if visible && !minimized && focused {
        ClickAction::Hide
    } else {
        ClickAction::ShowAndFocus
    }
}

pub fn menu_action(id: &str) -> Option<MenuAction> {
    match id {
        MENU_SHOW => Some(MenuAction::Show),
        MENU_QUIT => Some(MenuAction::Quit),
        _ => None,
    }
}

fn is_tray_active() -> bool {
    TRAY_ACTIVE.load(Ordering::SeqCst)
}

fn is_quitting() -> bool {
    QUITTING.load(Ordering::SeqCst)
}

/// 创建系统托盘并接管主窗口关闭事件。
///
/// 成功率取决于桌面环境；失败时返回错误，由调用方降级为无托盘运行。
pub fn setup<R: Runtime>(app: &App<R>) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    if !linux_appindicator_available() {
        return Err("缺少 libayatana-appindicator3 运行库".into());
    }

    let show = MenuItem::with_id(app, MENU_SHOW, "显示主窗口", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let separator = PredefinedMenuItem::separator(app).map_err(|e| e.to_string())?;
    let quit = MenuItem::with_id(app, MENU_QUIT, "退出 CCCT", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let menu = Menu::with_items(app, &[&show, &separator, &quit]).map_err(|e| e.to_string())?;

    let mut builder = TrayIconBuilder::with_id("ccct")
        .menu(&menu)
        .tooltip("CCCT — Claude Code Configure Tool")
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match menu_action(event.id().as_ref()) {
            Some(MenuAction::Show) => show_main_window(app),
            Some(MenuAction::Quit) => quit_from_tray(app),
            None => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                toggle_from_tray(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    let _tray = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| builder.build(app)))
        .map_err(|_| "托盘后端初始化失败".to_string())?
        .map_err(|e| e.to_string())?;

    if let Some(window) = app.get_webview_window("main") {
        let window_for_event = window.clone();
        window.on_window_event(move |event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if close_action(is_tray_active(), is_quitting()) == CloseAction::HideToTray {
                    api.prevent_close();
                    let _ = window_for_event.hide();
                }
            }
        });
    }

    TRAY_ACTIVE.store(true, Ordering::SeqCst);
    Ok(())
}

pub fn show_main_window<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn toggle_from_tray<R: Runtime>(app: &AppHandle<R>) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let visible = window.is_visible().unwrap_or(false);
    let minimized = window.is_minimized().unwrap_or(false);
    let focused = window.is_focused().unwrap_or(false);
    match click_action(visible, minimized, focused) {
        ClickAction::Hide => {
            let _ = window.hide();
        }
        ClickAction::ShowAndFocus => show_main_window(app),
    }
}

fn quit_from_tray<R: Runtime>(app: &AppHandle<R>) {
    QUITTING.store(true, Ordering::SeqCst);
    app.exit(0);
}

#[cfg(target_os = "linux")]
fn linux_appindicator_available() -> bool {
    // 与 libappindicator-sys 动态加载的库名保持一致。
    const CANDIDATES: [&str; 4] = [
        "libayatana-appindicator3.so.1",
        "libappindicator3.so.1",
        "libayatana-appindicator3.so",
        "libappindicator3.so",
    ];
    CANDIDATES
        .iter()
        .any(|name| unsafe { libloading::Library::new(*name) }.is_ok())
}
