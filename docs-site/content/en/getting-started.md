# Getting Started

This page covers building, running, and trying CCCT in isolation, plus the basic workflow for your first change.

## Requirements

- **Node.js 22.13+** (needed only to build the frontend and run JS tests)
- **Rust stable** and Tauri 2 prerequisites:
  - Linux (Debian/Ubuntu example): `sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev`
  - macOS: Xcode Command Line Tools
  - Windows: WebView2 + MSVC toolchain

## Build and Development

```bash
npm install
npm run dev            # start Vite renderer (127.0.0.1:1420) and the Tauri dev window
npm run build          # production build: Vite bundle + Rust release + installers
npm run build:renderer # build the frontend only to dist/
```

- Production artifacts are written to `src-tauri/target/release/bundle/` (for example `deb/CCCT_2.2.0_amd64.deb` on Linux).
- The debug binary lives at `src-tauri/target/debug/ccct`.
- `data/` is embedded at Rust compile time via `include_str!`; recompile Rust after changing the data.

## Isolated Trials

Try the app without touching real user or project configuration:

```bash
./src-tauri/target/debug/ccct \
  --project /path/to/project \
  --home /tmp/ccct-home \
  --devtools
```

- `--project <dir>`: specify the project root directory.
- `--home <dir>`: use a simulated home directory (`<home>/.claude`, `<home>/.claude.json`, `<home>/.ccct`, `<home>/ClaudeCode`).
- `--devtools`: open WebView developer tools.
- Environment variable `CLAUDE_CONFIG_DIR`: overrides the user configuration directory when `--home` is not given (also moves `.claude.json`); ignored in `--home` mode.
- `CCCT_SMOKE_REPORT <file>`: for automated smoke tests only; writes a readiness report after the first screen's state finishes loading.

Project directory priority: `--project` > the project previously selected in the UI (`lastProject` in `<home>/.ccct/device-settings.json`, if it still exists) > the current working directory if it is neither a root directory nor the home directory > the user's home directory. While running, click the file path in the title bar to open "Config File Locations" and click "Switch Project Directory…", or press `Ctrl/⌘+Shift+O`; state and drafts reload after switching.

## Command-Line Mode (Headless)

`ccct` provides read-only headless commands for SSH, CI, and troubleshooting. They never write configuration, databases, or device settings and never launch the GUI:

```bash
ccct --version                  # show version
ccct --help                     # show all options
ccct --list-scopes [--json]     # list the 15 scopes with paths, read/write, and existence
ccct --check [--json]           # read-only config validation; exit 1 on errors, 0 on warnings only
ccct --doctor [--json]          # check dirs, database, and scope reading; exit 1 on problems
ccct --check --project /path/to/repo --home /tmp/ccct-home --json
```

- `--list-scopes`, `--check`, and `--doctor` support `--home` / `--project` isolation and `--json` output; JSON errors include `ok: false` and `error`.
- `--check` reuses the same validation rules as the UI: errors block writes and return exit code 1, while warnings do not affect the exit code.
- `--doctor` returns exit code 1 when the project directory conflicts with the user config directory or any scope fails to read.
- Argument errors (unknown option, multiple commands, missing directory value) return exit code 2 on stderr.

## Your First Change

1. Choose a scope in the title bar; click the path to verify the absolute file location. When no user configuration exists, the page pre-fills a "Starter Profile" draft with 7 options including Sonnet, high reasoning effort, and Chinese responses — it is only an example draft, and opening the app creates no config files.
2. Use the left categories, or click "Search Settings" in the sidebar (or press `Ctrl/⌘+K` or `/`) to open the command palette and search feature pages, settings, environment variables, and Reference Center content. "All Settings" can be filtered by current scope, configured, unconfigured, reference-only, and all scopes.
3. Edit the same draft via forms or JSON. The right side shows the current file's preview, validation, and changes; expand it to compare against the disk version or to view the simulated merged result of all settings files. Each tab keeps its own draft when switching scopes.
4. `Ctrl/⌘+S` saves the current scope as a local profile; load, duplicate, rename, or delete profiles in "Profile Management". When importing JSON you can replace or merge the draft (merging keeps other fields and replaces arrays as a whole); when exporting you can choose to redact sensitive values.
5. Click "Apply Configuration" to write the current scope. Imports, deletions, commands, and project-level changes ask you to review the diff before confirming. Errors block writes, warnings need manual review, and external modifications cause the write to be rejected (409).
6. "Backups" can restore old versions and undo the first file creation; restoring backs up the current state first. Some changes require a new session; run `/status` in Claude Code to check setting sources and `claude doctor` to check unloaded items.

> For a complete migration, disable redaction when exporting and store the file safely. Redaction cannot catch every secret inside arbitrary commands, Markdown, or text.

## Data and Backups

- `<home>/.ccct/ccct.db`: SQLite (WAL, mode `0600`) storing profiles, backups, and usage cache (`usage_files` / `usage_events`, metadata and token numbers only, no conversation content). If the database is empty on first start, legacy `~/.ccct/profiles/*.json` and `~/.ccct/backups/*.json` are migrated automatically (old SHA-256 checksums verified, corrupted entries skipped, original files kept).
- `<home>/.ccct/device-settings.json`: device settings such as `lastProject` and `closeBehavior`.
- Backups are never pruned automatically; clean old records manually.

## Tray and Window Behavior

- The first time you close the main window, a dialog asks you to choose "Minimize to Tray" or "Quit Application"; the choice is remembered in `closeBehavior` and can be changed at any time from "Close Button Behavior…" in the tray menu.
- After minimizing to the tray, click the tray icon (Windows/macOS) or choose "Show Main Window" in the tray menu; "Quit CCCT" exits at any time.
- The tray menu also provides "Check for Updates…": available only in release builds configured with an updater public key and manifest endpoint, it contacts GitHub Releases and verifies the update signature only when the user explicitly clicks it; the app never polls for updates in the background.
- On Linux the tray requires the `libayatana-appindicator3` runtime; if tray creation fails, no prompt is shown and closing the window quits as before.
- The app runs as a single instance; launching it again focuses the existing window (including restoring from the tray). Window position and size are remembered by the OS.

## Builds Without root or WebKitGTK Development Packages

Extract the distro `.deb` into a local sysroot and set `PKG_CONFIG_LIBDIR`, `LIBRARY_PATH`, `C_INCLUDE_PATH` and related variables via the script:

```bash
CCCT_SYSROOT=/path/to/sysroot CCCT_CARGO_HOME=/path/to/cargo-home . scripts/tauri-env.sh
npm run build
```

Without a display server, run the binary with `xvfb-run`; if WebKit helper processes are not in the host's default location, set `CCCT_TAURI_SHIM` to a test path that redirects `LD_PRELOAD` (local test environments only; regular desktop distributions do not need it).

## Release Artifacts

The release workflow builds across platforms on `v*` tags or manual dispatch:

| Platform | Artifacts |
| --- | --- |
| Linux x86_64 | `.deb`, `.rpm`, `CCCT-<tag>-Linux-x86_64.tar.gz`, `CCCT-<tag>-Linux-x86_64.AppImage` (with `.sig` when updater signing is enabled) |
| Linux aarch64 | `.deb`, `.rpm`, `CCCT-<tag>-Linux-aarch64.tar.gz`, `CCCT-<tag>-Linux-aarch64.AppImage` (with `.sig` when updater signing is enabled) |
| macOS universal | `CCCT-<tag>-macOS-universal.dmg`, `CCCT-<tag>-macOS-universal.tar.gz`, `CCCT-<tag>-macOS-universal.app.tar.gz` (+ `.sig`) |
| Windows x64 | `CCCT-<tag>-Windows-x64.msi`, `CCCT-<tag>-Windows-x64-setup.exe` (+ `.sig`), `CCCT-<tag>-Windows-x64-portable.zip` |
| Other | `latest.json` (when update signatures exist), `SHA256SUMS`; signing and package manager distribution are described in `packaging/README.md` |
