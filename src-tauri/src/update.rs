//! 托盘「检查更新…」：仅在用户主动点击时访问 GitHub Releases 上的更新清单。

use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Runtime};
use tauri_plugin_dialog::{
    DialogExt, MessageDialogButtons, MessageDialogKind, MessageDialogResult,
};
use tauri_plugin_updater::UpdaterExt;

pub const UPDATE_TITLE: &str = "检查更新";
const LABEL_INSTALL: &str = "下载并安装";
const LABEL_CANCEL: &str = "取消";
const LABEL_OK: &str = "好";
const NOTES_LIMIT: usize = 1200;

static UPDATE_ACTIVE: AtomicBool = AtomicBool::new(false);

pub fn up_to_date_message(current: &str) -> String {
    format!("当前已是最新版本（v{current}）。")
}

pub fn available_message(current: &str, latest: &str, notes: &str) -> String {
    let notes = notes.trim();
    let mut message = format!("发现新版本 v{latest}（当前 v{current}）。");
    if !notes.is_empty() {
        let mut clipped: String = notes.chars().take(NOTES_LIMIT).collect();
        if notes.chars().count() > NOTES_LIMIT {
            clipped.push('…');
        }
        message.push_str("\n\n");
        message.push_str(&clipped);
    }
    message.push_str("\n\n是否下载并安装？安装完成后 CCCT 将自动重启。");
    message
}

pub fn describe_error(err: &tauri_plugin_updater::Error) -> String {
    match err {
        tauri_plugin_updater::Error::EmptyEndpoints => {
            "当前构建未配置更新源。自动更新仅在配置了更新公钥与更新清单地址的发布版本中可用。"
                .to_string()
        }
        other => format!("无法检查更新：{other}"),
    }
}

fn show_info<R: Runtime>(app: &AppHandle<R>, title: &str, message: &str) {
    app.dialog()
        .message(message)
        .title(title)
        .kind(MessageDialogKind::Info)
        .buttons(MessageDialogButtons::OkCustom(LABEL_OK.to_string()))
        .show_with_result(|_| {});
}

pub fn spawn_check_update<R: Runtime>(app: AppHandle<R>) {
    if UPDATE_ACTIVE
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return;
    }
    tauri::async_runtime::spawn(async move {
        match check_update(&app).await {
            Ok(()) => {}
            Err(message) => {
                UPDATE_ACTIVE.store(false, Ordering::SeqCst);
                show_info(&app, UPDATE_TITLE, &message);
            }
        }
    });
}

async fn check_update<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    let updater = app.updater().map_err(|err| describe_error(&err))?;
    let update = match updater.check().await {
        Ok(Some(update)) => update,
        Ok(None) => {
            UPDATE_ACTIVE.store(false, Ordering::SeqCst);
            let current = app.package_info().version.to_string();
            show_info(app, UPDATE_TITLE, &up_to_date_message(&current));
            return Ok(());
        }
        Err(err) => return Err(describe_error(&err)),
    };

    let current = app.package_info().version.to_string();
    let message = available_message(
        &current,
        &update.version,
        update.body.as_deref().unwrap_or(""),
    );
    let handle = app.clone();
    app.dialog()
        .message(message)
        .title(UPDATE_TITLE)
        .kind(MessageDialogKind::Info)
        .buttons(MessageDialogButtons::OkCancelCustom(
            LABEL_INSTALL.to_string(),
            LABEL_CANCEL.to_string(),
        ))
        .show_with_result(move |result| {
            let confirmed = matches!(
                result,
                MessageDialogResult::Custom(ref label) if label == LABEL_INSTALL
            );
            if confirmed {
                install_update(handle, update);
            } else {
                UPDATE_ACTIVE.store(false, Ordering::SeqCst);
            }
        });
    Ok(())
}

fn install_update<R: Runtime>(app: AppHandle<R>, update: tauri_plugin_updater::Update) {
    show_info(
        &app,
        UPDATE_TITLE,
        "正在下载并安装更新，完成后应用将自动重启。",
    );
    tauri::async_runtime::spawn(async move {
        match update.download_and_install(|_, _| {}, || {}).await {
            Ok(()) => {
                #[cfg(not(target_os = "windows"))]
                {
                    app.restart();
                }
                #[cfg(target_os = "windows")]
                {
                    // Windows 上 download_and_install 会启动安装程序并退出当前进程；
                    // 安装程序在完成后重新启动应用。
                    UPDATE_ACTIVE.store(false, Ordering::SeqCst);
                    let _ = app;
                }
            }
            Err(err) => {
                UPDATE_ACTIVE.store(false, Ordering::SeqCst);
                show_info(
                    &app,
                    UPDATE_TITLE,
                    &format!("下载或安装更新失败：{err}"),
                );
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn up_to_date_message_contains_current_version() {
        assert_eq!(
            up_to_date_message("2.1.1"),
            "当前已是最新版本（v2.1.1）。"
        );
    }

    #[test]
    fn available_message_contains_versions_and_notes() {
        let message = available_message("2.1.1", "2.2.0", "  ### Added\n- 新功能  ");
        assert!(message.contains("发现新版本 v2.2.0"), "{message}");
        assert!(message.contains("当前 v2.1.1"), "{message}");
        assert!(message.contains("### Added"), "{message}");
        assert!(message.contains("自动重启"), "{message}");
    }

    #[test]
    fn available_message_omits_blank_notes_and_truncates_long_notes() {
        let message = available_message("2.1.1", "2.2.0", "   ");
        assert!(message.contains("发现新版本 v2.2.0"), "{message}");
        assert!(!message.contains("\n\n\n"), "{message}");

        let long = "长".repeat(NOTES_LIMIT + 10);
        let clipped = available_message("2.1.1", "2.2.0", &long);
        assert!(clipped.contains(&format!("{}…", "长".repeat(NOTES_LIMIT))));
        assert!(!clipped.contains(&"长".repeat(NOTES_LIMIT + 1)));
    }

    #[test]
    fn missing_endpoints_error_explains_unconfigured_build() {
        let message = describe_error(&tauri_plugin_updater::Error::EmptyEndpoints);
        assert!(message.contains("未配置更新源"), "{message}");
    }
}
