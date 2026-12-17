pub mod catalog;
pub mod commands;
pub mod database;
pub mod error;
pub mod extensions;
pub mod fsutil;
pub mod locations;
pub mod models;
pub mod state;
pub mod store;
pub mod tray;
pub mod usage;
pub mod validation;

use state::{AppState, BaseOptions};
use std::path::PathBuf;
use tauri::Manager;

pub const VERSION: &str = env!("CARGO_PKG_VERSION");

#[derive(Debug, Default, Clone)]
pub struct CliArgs {
    pub home: Option<PathBuf>,
    pub project: Option<PathBuf>,
    pub devtools: bool,
}

pub fn parse_cli_args(argv: &[String]) -> Result<CliArgs, String> {
    let mut out = CliArgs::default();
    let mut i = 0;
    while i < argv.len() {
        let arg = argv[i].as_str();
        if arg == "--devtools" {
            out.devtools = true;
            i += 1;
            continue;
        }
        let (flag, inline) = match arg.find('=') {
            Some(pos) => (&arg[..pos], Some(arg[pos + 1..].to_string())),
            None => (arg, None),
        };
        if matches!(flag, "--home" | "--project") {
            let value = match inline {
                Some(v) => v,
                None => {
                    let Some(v) = argv.get(i + 1).cloned() else {
                        return Err(format!("选项 {flag} 需要一个目录参数。"));
                    };
                    if v.is_empty() || v.starts_with("--") {
                        return Err(format!("选项 {flag} 需要一个目录参数。"));
                    }
                    i += 1;
                    v
                }
            };
            if value.is_empty() {
                return Err(format!("选项 {flag} 需要一个目录参数。"));
            }
            if flag == "--home" {
                out.home = Some(PathBuf::from(value));
            } else {
                out.project = Some(PathBuf::from(value));
            }
            i += 1;
            continue;
        }
        i += 1;
    }
    Ok(out)
}

pub fn run() {
    let argv: Vec<String> = std::env::args().skip(1).collect();
    let cli = match parse_cli_args(&argv) {
        Ok(c) => c,
        Err(msg) => {
            eprintln!("CCCT: {msg}");
            std::process::exit(2);
        }
    };
    let base = BaseOptions { home: cli.home.clone() };
    let arg_project = cli.project.clone();
    let catalog = catalog::Catalog::load();

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(move |app| {
            let state = AppState::initialize(base, arg_project, catalog)
                .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e.message))?;
            #[cfg(debug_assertions)]
            if cli.devtools {
                if let Some(window) = app.get_webview_window("main") {
                    window.open_devtools();
                }
            }
            #[cfg(not(debug_assertions))]
            let _ = cli.devtools;
            app.manage(state);
            if let Err(err) = tray::setup(app) {
                eprintln!("CCCT: 系统托盘不可用：{err}");
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_state,
            commands::get_usage_stats,
            commands::apply_change,
            commands::restore_backup,
            commands::save_profile,
            commands::delete_profile,
            commands::list_extension_files,
            commands::read_extension_file,
            commands::write_extension_file,
            commands::restore_extension_backup,
            commands::choose_project,
            commands::save_export_file,
            commands::open_external,
            commands::frontend_ready,
        ]);

    let app = builder
        .build(tauri::generate_context!())
        .expect("error while building CCCT desktop application");
    app.run(|app_handle, event| {
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Reopen { .. } = event {
            tray::show_main_window(app_handle);
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = (app_handle, event);
        }
    });
}
