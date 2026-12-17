#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if let Some(code) = ccct_lib::cli::maybe_run() {
        std::process::exit(code);
    }
    ccct_lib::run()
}
