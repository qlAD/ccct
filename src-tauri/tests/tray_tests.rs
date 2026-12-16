use ccct_lib::tray::{
    click_action, close_action, menu_action, ClickAction, CloseAction, MenuAction,
};

#[test]
fn closing_window_hides_to_tray_when_available() {
    assert_eq!(close_action(true, false), CloseAction::HideToTray);
}

#[test]
fn closing_window_exits_when_tray_is_unavailable() {
    assert_eq!(close_action(false, false), CloseAction::AllowClose);
}

#[test]
fn quitting_from_tray_allows_window_close() {
    assert_eq!(close_action(true, true), CloseAction::AllowClose);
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
fn tray_menu_maps_show_and_quit_ids() {
    assert_eq!(menu_action("tray-show"), Some(MenuAction::Show));
    assert_eq!(menu_action("tray-quit"), Some(MenuAction::Quit));
    assert_eq!(menu_action("other"), None);
}
