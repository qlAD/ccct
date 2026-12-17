use ccct_lib::catalog::Catalog;
use ccct_lib::models::CloseBehavior;
use ccct_lib::state::{AppState, BaseOptions};
use ccct_lib::tray::{
    choice_from_label, click_action, close_outcome, menu_action, ClickAction, CloseOutcome,
    MenuAction, MENU_CHECK_UPDATE, MENU_CLOSE_BEHAVIOR,
};
use std::fs;
use tempfile::tempdir;

#[test]
fn closing_window_prompts_when_behavior_is_not_set() {
    assert_eq!(close_outcome(true, false, None), CloseOutcome::Prompt);
}

#[test]
fn closing_window_hides_to_tray_when_minimize_is_chosen() {
    assert_eq!(
        close_outcome(true, false, Some(CloseBehavior::MinimizeToTray)),
        CloseOutcome::HideToTray
    );
}

#[test]
fn closing_window_quits_when_quit_is_chosen() {
    assert_eq!(
        close_outcome(true, false, Some(CloseBehavior::Quit)),
        CloseOutcome::Quit
    );
}

#[test]
fn closing_window_exits_when_tray_is_unavailable() {
    assert_eq!(
        close_outcome(false, false, Some(CloseBehavior::MinimizeToTray)),
        CloseOutcome::AllowClose
    );
}

#[test]
fn quitting_from_tray_allows_window_close() {
    assert_eq!(
        close_outcome(true, true, Some(CloseBehavior::MinimizeToTray)),
        CloseOutcome::AllowClose
    );
}

#[test]
fn first_close_dialog_labels_map_to_close_behavior() {
    assert_eq!(
        choice_from_label("最小化到托盘"),
        Some(CloseBehavior::MinimizeToTray)
    );
    assert_eq!(choice_from_label("退出应用"), Some(CloseBehavior::Quit));
    assert_eq!(choice_from_label("取消"), None);
    assert_eq!(choice_from_label("something else"), None);
}

#[test]
fn left_click_hides_focused_visible_window() {
    assert_eq!(click_action(true, false, true), ClickAction::Hide);
}

#[test]
fn left_click_shows_hidden_window() {
    assert_eq!(click_action(false, false, false), ClickAction::ShowAndFocus);
}

#[test]
fn left_click_shows_minimized_window() {
    assert_eq!(click_action(true, true, true), ClickAction::ShowAndFocus);
}

#[test]
fn left_click_focuses_visible_but_unfocused_window() {
    assert_eq!(click_action(true, false, false), ClickAction::ShowAndFocus);
}

#[test]
fn tray_menu_maps_show_close_behavior_check_update_and_quit_ids() {
    assert_eq!(menu_action("tray-show"), Some(MenuAction::Show));
    assert_eq!(
        menu_action(MENU_CLOSE_BEHAVIOR),
        Some(MenuAction::ConfigureCloseBehavior)
    );
    assert_eq!(menu_action(MENU_CHECK_UPDATE), Some(MenuAction::CheckUpdate));
    assert_eq!(menu_action("tray-quit"), Some(MenuAction::Quit));
    assert_eq!(menu_action("other"), None);
}

#[test]
fn close_behavior_persists_in_device_settings_across_projects() {
    let dir = tempdir().unwrap();
    let home = dir.path().join("home");
    let proj1 = dir.path().join("one");
    let proj2 = dir.path().join("two");
    for p in [&home, &proj1, &proj2] {
        fs::create_dir_all(p).unwrap();
    }
    let state = AppState::initialize(
        BaseOptions {
            home: Some(home.clone()),
        },
        Some(proj1),
        Catalog::load(),
    )
    .unwrap();
    assert_eq!(state.close_behavior(), None);

    state
        .set_close_behavior(CloseBehavior::MinimizeToTray)
        .unwrap();
    assert_eq!(state.close_behavior(), Some(CloseBehavior::MinimizeToTray));
    let raw = fs::read_to_string(home.join(".ccct/device-settings.json")).unwrap();
    assert!(raw.contains("closeBehavior"), "{raw}");
    assert!(raw.contains("minimizeToTray"), "{raw}");

    state.switch_project(&proj2).unwrap();
    assert_eq!(state.close_behavior(), Some(CloseBehavior::MinimizeToTray));

    let restarted = AppState::initialize(
        BaseOptions {
            home: Some(home.clone()),
        },
        Some(proj2),
        Catalog::load(),
    )
    .unwrap();
    assert_eq!(
        restarted.close_behavior(),
        Some(CloseBehavior::MinimizeToTray)
    );

    restarted.set_close_behavior(CloseBehavior::Quit).unwrap();
    assert_eq!(restarted.close_behavior(), Some(CloseBehavior::Quit));
    let raw = fs::read_to_string(home.join(".ccct/device-settings.json")).unwrap();
    assert!(raw.contains("quit"), "{raw}");
}
