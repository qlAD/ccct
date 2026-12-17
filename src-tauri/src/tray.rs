//! 系统托盘与窗口关闭策略。

use crate::models::CloseBehavior;
use crate::state::AppState;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    App, AppHandle, Manager, Runtime, WindowEvent,
};
use tauri_plugin_dialog::{
    DialogExt, MessageDialogButtons, MessageDialogKind, MessageDialogResult,
};

pub const MENU_SHOW: &str = "tray-show";
pub const MENU_CLOSE_BEHAVIOR: &str = "tray-close-behavior";
pub const MENU_CHECK_UPDATE: &str = "tray-check-update";
pub const MENU_QUIT: &str = "tray-quit";

const DIALOG_TITLE: &str = "关闭按钮行为";
const DIALOG_LABEL_TRAY: &str = "最小化到托盘";
const DIALOG_LABEL_QUIT: &str = "退出应用";
const DIALOG_LABEL_CANCEL: &str = "取消";
const DIALOG_MESSAGE: &str = "关闭主窗口时希望执行哪种操作？\n\n最小化到托盘：应用继续在后台运行，可从托盘图标恢复窗口。\n退出应用：结束 CCCT 进程。\n\n此选择会被记住，可在托盘菜单的「关闭按钮行为…」中随时更改。";

static TRAY_ACTIVE: AtomicBool = AtomicBool::new(false);
static QUITTING: AtomicBool = AtomicBool::new(false);
static CLOSE_DIALOG_OPEN: AtomicBool = AtomicBool::new(false);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CloseOutcome {
    AllowClose,
    Prompt,
    HideToTray,
    Quit,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ClickAction {
    Hide,
    ShowAndFocus,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MenuAction {
    Show,
    ConfigureCloseBehavior,
    CheckUpdate,
    Quit,
}

pub fn close_outcome(
    tray_active: bool,
    quitting: bool,
    behavior: Option<CloseBehavior>,
) -> CloseOutcome {
    if !tray_active || quitting {
        return CloseOutcome::AllowClose;
    }
    match behavior {
        None => CloseOutcome::Prompt,
        Some(CloseBehavior::MinimizeToTray) => CloseOutcome::HideToTray,
        Some(CloseBehavior::Quit) => CloseOutcome::Quit,
    }
}

pub fn choice_from_label(label: &str) -> Option<CloseBehavior> {
    if label == DIALOG_LABEL_TRAY {
        Some(CloseBehavior::MinimizeToTray)
    } else if label == DIALOG_LABEL_QUIT {
        Some(CloseBehavior::Quit)
    } else {
        None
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
        MENU_CLOSE_BEHAVIOR => Some(MenuAction::ConfigureCloseBehavior),
        MENU_CHECK_UPDATE => Some(MenuAction::CheckUpdate),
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
    let close_behavior = MenuItem::with_id(
        app,
        MENU_CLOSE_BEHAVIOR,
        "关闭按钮行为…",
        true,
        None::<&str>,
    )
    .map_err(|e| e.to_string())?;
    let check_update = MenuItem::with_id(app, MENU_CHECK_UPDATE, "检查更新…", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let separator = PredefinedMenuItem::separator(app).map_err(|e| e.to_string())?;
    let quit = MenuItem::with_id(app, MENU_QUIT, "退出 CCCT", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let menu = Menu::with_items(
        app,
        &[&show, &close_behavior, &check_update, &separator, &quit],
    )
    .map_err(|e| e.to_string())?;

    let mut builder = TrayIconBuilder::with_id("ccct")
        .menu(&menu)
        .tooltip("CCCT — Claude Code Configure Tool")
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match menu_action(event.id().as_ref()) {
            Some(MenuAction::Show) => show_main_window(app),
            Some(MenuAction::ConfigureCloseBehavior) => prompt_close_behavior(app, false),
            Some(MenuAction::CheckUpdate) => crate::update::spawn_check_update(app.clone()),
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
        let handle = app.handle().clone();
        let window_for_event = window.clone();
        window.on_window_event(move |event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let behavior = handle
                    .try_state::<AppState>()
                    .and_then(|state| state.close_behavior());
                match close_outcome(is_tray_active(), is_quitting(), behavior) {
                    CloseOutcome::AllowClose => {}
                    CloseOutcome::Prompt => {
                        api.prevent_close();
                        prompt_close_behavior(&handle, true);
                    }
                    CloseOutcome::HideToTray => {
                        api.prevent_close();
                        let _ = window_for_event.hide();
                    }
                    CloseOutcome::Quit => {
                        api.prevent_close();
                        quit_from_tray(&handle);
                    }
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

fn save_close_behavior<R: Runtime>(app: &AppHandle<R>, behavior: CloseBehavior) {
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    if let Err(err) = state.set_close_behavior(behavior) {
        eprintln!("CCCT: 保存关闭按钮行为失败：{}", err.message);
    }
}

fn prompt_close_behavior<R: Runtime>(app: &AppHandle<R>, apply: bool) {
    if CLOSE_DIALOG_OPEN
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return;
    }
    let handle = app.clone();
    let mut dialog = app
        .dialog()
        .message(DIALOG_MESSAGE)
        .title(DIALOG_TITLE)
        .kind(MessageDialogKind::Info)
        .buttons(MessageDialogButtons::YesNoCancelCustom(
            DIALOG_LABEL_TRAY.to_string(),
            DIALOG_LABEL_QUIT.to_string(),
            DIALOG_LABEL_CANCEL.to_string(),
        ));
    if let Some(window) = app.get_webview_window("main") {
        dialog = dialog.parent(&window);
    }
    dialog.show_with_result(move |result| {
        CLOSE_DIALOG_OPEN.store(false, Ordering::SeqCst);
        let MessageDialogResult::Custom(label) = result else {
            return;
        };
        let Some(behavior) = choice_from_label(&label) else {
            return;
        };
        save_close_behavior(&handle, behavior);
        if !apply {
            return;
        }
        match behavior {
            CloseBehavior::MinimizeToTray => {
                if let Some(window) = handle.get_webview_window("main") {
                    let _ = window.hide();
                }
            }
            CloseBehavior::Quit => quit_from_tray(&handle),
        }
    });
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
