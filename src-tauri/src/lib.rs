pub mod catalog;
pub mod commands;
pub mod database;
pub mod diff;
pub mod error;
pub mod fsutil;
pub mod models;
pub mod paths;
pub mod resolver;
pub mod services;
pub mod state;
pub mod validation;

pub const VERSION: &str = "2.0.0";

use crate::paths::default_home;
use crate::state::{parse_cli_args, AppState, BaseOptions};
use std::path::PathBuf;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let argv: Vec<String> = std::env::args().skip(1).collect();
    let cli_args = match parse_cli_args(&argv) {
        Ok(a) => a,
        Err(e) => {
            eprintln!("错误：{}", e.message);
            std::process::exit(1);
        }
    };
    let base = BaseOptions {
        home: cli_args.home.clone().unwrap_or_else(default_home),
        config_dir: cli_args.config_dir.clone(),
        managed_dir: cli_args.managed_dir.clone(),
        data_dir: None,
        global_config_file: None,
    };
    let arg_project = cli_args.project.clone();
    let open_devtools = cli_args.devtools;
    let cwd = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("/"));

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.show();
                let _ = win.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .setup(move |app| {
            let state = AppState::initialize(base.clone(), arg_project.clone(), cwd.clone())?;
            app.manage(state);
            if open_devtools {
                if let Some(win) = app.get_webview_window("main") {
                    win.open_devtools();
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::catalog::catalog_get,
            commands::catalog::bootstrap_get,
            commands::profiles::profile_get,
            commands::profiles::profile_create,
            commands::profiles::profile_update,
            commands::profiles::profile_delete,
            commands::profiles::profile_activate,
            commands::profiles::profile_duplicate,
            commands::profiles::profile_from_scope,
            commands::validation::validate_settings,
            commands::validation::validate_mcp,
            commands::validation::validate_keybindings,
            commands::validation::effective_config,
            commands::apply::preview_apply,
            commands::apply::apply_profile,
            commands::apply::history_list,
            commands::apply::rollback_apply,
            commands::apply::export_content,
            commands::transfer::import_config,
            commands::files::mcp_read,
            commands::files::mcp_save,
            commands::files::keybindings_read,
            commands::files::keybindings_save,
            commands::system::get_desktop_info,
            commands::system::choose_project,
            commands::system::choose_import_file,
            commands::system::save_export_file,
            commands::system::open_config_dir,
            commands::system::open_external,
            commands::system::frontend_ready,
        ]);

    builder
        .run(tauri::generate_context!())
        .expect("error while running CCCT desktop application");
}
