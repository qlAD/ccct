# Claude Code Configure Tool

English | [简体中文](README.md)

[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)

A local desktop application for visually managing Claude Code configuration on your machine, and for viewing local Token activity heatmaps and usage statistics on the "Overview" landing screen. The configuration catalog, validation rules, and UI ship with the app; no API key is required, and the app does not access the network except when the user explicitly clicks "Check for Updates…" in the tray menu. This is an independent third-party tool.

![Common settings and live preview](docs/preview.png)

Built with **Tauri 2 + Rust + React 19 + Vite**: the Rust backend reads and writes 15 configuration scopes directly; profiles, backups, and usage cache are stored in SQLite (`~/.ccct/ccct.db`). The desktop window calls the backend over Tauri IPC, does not listen on any local port, and no longer needs a browser or Node server.

## Getting Started

### Requirements

- **Node.js 22.13+** (needed only to build the frontend and run JS tests)
- **Rust stable** and Tauri 2 prerequisites:
  - Linux (Debian/Ubuntu example): `sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev`
  - macOS: Xcode Command Line Tools
  - Windows: WebView2 + MSVC toolchain

Development and build:

```bash
npm install
npm run dev            # start Vite renderer (127.0.0.1:1420) and Tauri dev window
npm run build          # production build: Vite bundle + Rust release + installers (Linux deb)
npm run build:renderer # build frontend only to dist/
```

`npm run build` outputs to `src-tauri/target/release/bundle/` (for example `deb/CCCT_2.2.0_amd64.deb`); the debug binary lives at `src-tauri/target/debug/ccct`. macOS / Windows need the corresponding Tauri 2 dependencies installed before building.

### Launch Arguments and Isolated Trials

```bash
./src-tauri/target/debug/ccct \
  --project /path/to/project \
  --home /tmp/ccct-home \
  --devtools
```

- `--project <dir>`: specify the project root directory.
- `--home <dir>`: use a simulated home directory (`<home>/.claude`, `<home>/.claude.json`, `<home>/.ccct`, `<home>/ClaudeCode`) without touching the real user configuration; suitable for trials and testing.
- `--devtools`: open WebView developer tools.
- Environment variable `CLAUDE_CONFIG_DIR`: overrides the user configuration directory when `--home` is not given (also moves `.claude.json`); ignored in `--home` mode.
- `CCCT_SMOKE_REPORT <file>`: for automated smoke tests only; writes a readiness report after the first screen's state finishes loading.

Project directory selection priority: `--project` > the project previously selected in the UI (`lastProject` in `<home>/.ccct/device-settings.json`, if it still exists) > the current working directory if it is neither a root directory nor the home directory > the user's home directory. While running, click the file path in the title bar to open the "Config File Locations" dialog, then click "Switch Project Directory…", or press `Ctrl/⌘+Shift+O` to choose a new project root; state and drafts reload after switching.

The app stays in the system tray: the first time you close the main window, a dialog asks you to choose "Minimize to Tray" or "Quit Application"; the choice is remembered in `closeBehavior` inside `<home>/.ccct/device-settings.json` and applied on subsequent closes. You can change it at any time from "Close Button Behavior…" in the tray menu. After minimizing to the tray, click the tray icon (Windows/macOS) or choose "Show Main Window" in the tray menu to restore the window; "Quit CCCT" in the tray menu exits at any time. The tray menu's "Check for Updates…" item is available only in release builds configured with an updater public key and manifest endpoint, and contacts GitHub Releases and verifies the update signature only when the user explicitly clicks it. On Linux the tray requires the `libayatana-appindicator3` runtime; if tray creation fails, no prompt is shown and closing the window quits as before. The app runs as a single instance; launching it again focuses the existing window (including restoring from the tray). Window position and size are remembered automatically by the OS.

### Command-Line Mode (headless / CI)

Besides the desktop window, `ccct` provides read-only headless commands for SSH, CI, and troubleshooting. They never write configuration, databases, or device settings:

```bash
ccct --version                  # show version
ccct --help                     # show all options
ccct --list-scopes [--json]     # list the 15 scopes with paths, read/write, and existence
ccct --check [--json]           # read-only config validation; exit 1 on errors, 0 on warnings only
ccct --doctor [--json]          # check project/config/policy/data dirs, database, and scope reading; exit 1 on problems
ccct --check --project /path/to/repo --home /tmp/ccct-home --json
```

- `--list-scopes`, `--check`, and `--doctor` support `--home` / `--project` isolation and `--json` machine-readable output (JSON errors include `ok: false` and `error`).
- `--check` reuses the exact validation rules used by the UI; `--doctor` exits 1 when the project directory conflicts with the user config directory or a scope fails to read.
- CLI mode never launches the GUI; without these flags the app starts as a desktop application. `--version` and `--help` do not resolve a project directory.

### Local Builds Without root or WebKitGTK Development Packages

If the machine lacks WebKitGTK/GTK development packages and has no root access, extract the distro `.deb` into a local sysroot and set `PKG_CONFIG_LIBDIR`, `LIBRARY_PATH`, `C_INCLUDE_PATH` and related variables via the script:

```bash
CCCT_SYSROOT=/path/to/sysroot CCCT_CARGO_HOME=/path/to/cargo-home . scripts/tauri-env.sh
npm run build
```

In environments without a display server, run the binary with `xvfb-run`; if WebKit helper processes are not in the host's default location, use `CCCT_TAURI_SHIM` to specify a test path that redirects `LD_PRELOAD` (for local test environments only; regular desktop distributions do not need it).

## Your First Change

1. Choose a scope in the title bar. Click the path to check the absolute file location. When no user-level configuration exists, the page pre-fills a "Starter Profile" draft with 7 options including Sonnet, high reasoning effort, and Chinese responses. It is an example draft; opening the tool does not create config files. Create a blank configuration from "Profile Management".
2. Use the left categories, or click the "Search Settings" button in the sidebar (or press `Ctrl/⌘+K` or `/`) to open the command palette, search feature pages, settings, environment variables, and Reference Center content, navigate with arrow keys, and press Enter to jump; selecting a setting opens "All Settings" filtered by that keyword. "All Settings" can be filtered by current scope, configured, unconfigured, reference-only, and all scopes, and filtered by category; the list shows only safe summaries (on/off, counts, enum values, or model aliases; arbitrary strings always show "Configured" without echoing credentials, commands, or paths), and expands the concrete form only after you click to edit. Entries available in other scopes appear as "Reference only" with the reason and a jump button. Click a setting name to view default values, applicable scopes, examples, and official docs. Removing a setting asks for confirmation first (if it has sub-items, it prompts "Remove all sub-items too?"), and after removal the inherited behavior can be restored.
3. Edit the same draft via forms or JSON. The right side shows the current file's preview, validation, and changes. Expand it to compare against the on-disk version, or to view the simulated result of merging all settings files. Switching scopes keeps each tab's draft.
4. `Ctrl/⌘+S` saves the current scope as a local profile. Load, duplicate, rename, or delete them in "Profile Management". When importing JSON you can replace or merge the draft; merging keeps other fields and replaces arrays as a whole. When exporting you can choose to redact sensitive values and save via the system save dialog. **For a complete migration, disable redaction and store the file safely.**
5. Click "Apply Configuration" to write the current scope. For imports, deletions, commands, or project-level changes, review the diff before confirming. Errors block writes (frontend immediate validation, and the Rust backend enforces the same validation again before writing); warnings require manual review. If an external program changed the file, the write is rejected. You can save a profile first, then click the reload arrow below the title to re-read from disk.
6. "Backups" can restore old versions and undo the first file creation. Restoring makes another backup first. Some changes require a new session; run `/status` in Claude Code to check setting sources, and `claude doctor` to check unloaded items.

Other desktop interactions: external links such as docs open in the system default browser; copy buttons fall back to selection copying when the WebView clipboard is unavailable. The bottom of the sidebar provides configuration directory detection (showing the current user configuration directory and its source; click to view the config directory, current file, project directory, policy directory, and data directory, and switch the project directory) and a light/dark theme toggle (preference stored in local `localStorage`). Settings, keybinding, and CLI flag references remain available offline in the package.

## Usage Statistics

The app opens to the "Overview" page by default; Overview and Usage Statistics are merged into the same page: the top bar supports the last 7 days / 30 days / 90 days / 12 months / all time (default: last 12 months), showing total tokens, requests, sessions, cache hit rate for the selected range, a daily-colored Token heatmap (fixed to the last 12 months; hover or focus to see that day's token breakdown and requests, or expand the daily table), as well as token composition, daily (weekly for long ranges) trends, and details by model, project, and recent sessions (the session list shows at most the latest 100 entries).

- **Data source**: reads only `projects/**/*.jsonl` session logs under the user configuration directory (`<home>/.claude/projects` in `--home` mode; otherwise respects `CLAUDE_CONFIG_DIR`, defaulting to `~/.claude/projects`), extracting `assistant` records' `message.usage` (input, output, cache write, cache read tokens) along with time, model, session, and project path.
- **Deduplication and caching**: lines duplicated for the same response content blocks are deduplicated by `message.id` (then `requestId`, `uuid`), counting one request per response; parse results cache only metadata and token numbers in `~/.ccct/ccct.db` (schema v2 tables `usage_files` / `usage_events`), with incremental scanning by file size, mtime, prefix hash, and read offset.
- **Disk reconciliation**: each scan removes cached records for files that no longer exist or are no longer under the current `projects/`; after deleting session logs or switching `CLAUDE_CONFIG_DIR`, statistics reflect current logs without stale metadata.
- **Boundaries**: does not read, store, or display conversation content or tool inputs/outputs; does not estimate costs (pricing for different models and providers is not in the local offline snapshot); corrupted/oversized lines and unreadable files are skipped with a warning; an empty state is shown when `projects/` does not exist. Both UI and backend provide Chinese text only.

## Configuration Coverage

Compiled from a local snapshot of the [official documentation](https://code.claude.com/docs/llms-full.txt). See [Catalog Notes](data/SOURCES.md) and the [Snapshot Summary](data/coverage.json) for detailed sources, generation, and counts.

| Feature | Scope |
| --- | --- |
| Settings | 262 records from the [settings index](https://code.claude.com/docs/en/settings-reference), including 196 top-level keys and 66 sub-items or array values. Includes 12 global preferences and 6 deprecated or removed entries. Forms also contain structural containers and compatibility fields, so the displayed number of top-level controls differs |
| Environment variables & Hooks | [439 environment variables](https://code.claude.com/docs/en/env-vars) and custom variables, [35 hook events](https://code.claude.com/docs/en/hooks) with their handlers |
| Models & behavior | Models, reasoning effort, fallback models, sessions, auto-compaction, permission rules, sandbox, plugins, worktrees, UI, Git attribution, remote connections, authentication, and updates, etc. |
| MCP & instructions | [MCP servers](https://code.claude.com/docs/en/mcp), [managed MCP](https://code.claude.com/docs/en/managed-mcp), [CLAUDE.md instructions and loading preferences](https://code.claude.com/docs/en/memory). Markdown is saved verbatim without following file references |
| Keybindings | [28 contexts, 142 actions](https://code.claude.com/docs/en/keybindings). Supports key sequences and unbinding; validates key format, reserved keys, and duplicate mappings |
| CLI flags | 83 main options from the [CLI reference](https://code.claude.com/docs/en/cli-reference#cli-flags), with legacy option hints. Generates PowerShell or Bash commands, checks common dependencies and conflicts. Does not execute commands or save terminal parameters |
| Reference Center | Sidebar "Reference Center" offline browsing of 227 documentation topics, 130 slash commands, 37 terminal commands, 83 CLI flags, 35 Hook events, and 439 environment variables; supports name/description search and topic filtering, one-click example copy, dangerous command warnings, step-by-step guides, and a preset launch command generator (Bash / PowerShell) |
| Extension files | Sidebar "Extension Files" manages user-level and project-level skills `skills/<name>/SKILL.md`, custom commands `commands/`, subagents `agents/`, path rules `rules/`, dynamic workflows `workflows/`, output styles `output-styles/`, terminal themes `themes/` (user-level only), plus project files `AGENTS.md`, `.claude/AGENTS.md`, `.worktreeinclude`. Supports new drafts, templates, `/command` file headers and JSON validation, file listing and conflict detection; automatic backup before writing |
| Dedicated builders | "Permissions" provides default permission mode descriptions, project/local scope disabling, skip-permissions second confirmation, `disableBypassPermissionsMode` linkage, categorized rule editing and multi-kind matching hints, extra directories and read restrictions; "Plugins & Skills" provides plugin enable switches, 8 marketplace source forms with validation, the compatible `additionalMarketplaces` key, and `claude plugin <command> <plugin> --scope <scope>` terminal commands; "Models & Responses" provides per-model thinking effort while preserving other `modelSettings` fields. The environment variable catalog marks launch-only or deprecated variables as "Reference only", and warns about restricted variables and credential risk in project/local scopes |

### File Locations

| Scope | Location |
| --- | --- |
| User, Project, Project Local | `~/.claude/settings.json`, `.claude/settings.json`, `.claude/settings.local.json` |
| Global preferences, User MCP, Local MCP | Edit the public preferences, `mcpServers`, and `projects[projectPath].mcpServers` in `~/.claude.json` respectively. Other fields are preserved |
| Project MCP, Keybindings | `.mcp.json`, `~/.claude/keybindings.json` |
| User, Project, Directory, and Local instructions | `~/.claude/CLAUDE.md`, `./CLAUDE.md`, `./.claude/CLAUDE.md`, `./CLAUDE.local.md` |
| Managed policy, Managed MCP, Managed instructions | `managed-settings.json`, `managed-settings.d/*.json`, `managed-mcp.json`, `CLAUDE.md` in the system policy directory. Viewing, drafting, and exporting are supported; deployed by organization administrators |

15 configuration scopes in total; the Extension Files page manages the listed extension files within those directories using a whitelist. The project path strictly uses the selected directory and does not automatically walk up Git parents or jump to the main worktree. When using a subdirectory or worktree, first choose the correct directory according to the [official file location docs](https://code.claude.com/docs/en/settings). The tool does not modify Git ignore rules; avoid committing personal configuration and instructions.

## Data, Security, and Validation Boundaries

- **Pure desktop IPC**: pages reach the Rust backend only through Tauri commands; capabilities expose only `core:default`, `dialog:default`, `opener:default`, and the CSP restricts script and connection sources. No local port is opened, no configuration is uploaded, no model is called, and imported hooks or MCP servers are never executed; external links are validated for `http/https/mailto` by `open_external` before being handed to the system browser. Auto-update contacts the GitHub Releases update manifest only when the user clicks "Check for Updates…" in the tray menu, and downloaded update packages must verify against the configured signing public key.
- **SQLite data directory**: profiles, backups, and usage cache (`usage_files`/`usage_events`, metadata and token numbers only, no conversation content) are stored in `<home>/.ccct/ccct.db` (SQLite WAL, mode `0600`), with device settings in `<home>/.ccct/device-settings.json` (`lastProject`, `closeBehavior`). On first start, if the database is empty, legacy `~/.ccct/profiles/*.json` and `~/.ccct/backups/*.json` are migrated automatically (old SHA-256 checksums verified, corrupted entries skipped; original files kept). The JSON editor shows raw values; previews and exports can redact environment variables, request headers, and common credentials, but cannot recognize every secret inside arbitrary commands, Markdown, or text. Review before sharing.
- **Validation system**: shares the same `data/` directory and `src/reference.json`. The frontend uses JS modules for instant field hints; the Rust backend ports the same rules and enforces them before writing and when saving Markdown profiles; errors block writes, warnings only notify. Coverage includes catalog metadata, the bundled JSON Schema, permission rules, Hooks, environment variables, managed MCP, CIDR, OIDC, paths, and version numbers. Hook forms restrict available handler types and options by event (`Setup` command only, `SessionStart` command or MCP tool only with a warning that MCP is not yet connected at startup, `if` only on filter-capable events, `Interrupt` offers no background execution, `shell` hidden after filling `args`), `FileChanged` match conditions are validated as a filename list and required. Extension files validate YAML headers by type (subagents require `name`/`description`), workflow `meta` declarations, and theme JSON; names reject path separators, Windows reserved names, and reserved directories, and nesting depth is limited.
- **File safety and atomicity**: refuses to directly read or write symlinked directories/targets and hard links (extension files check each parent directory); strict UTF-8 decoding with BOM preserved for byte-exact backup/restore; on Unix reads use `O_NOFOLLOW` first, then re-verify inode/dev/nlink and size after opening to prevent post-check replacement (TOCTOU); the revision is recorded before writing and the write is rejected if the disk was modified externally (conflict returns 409) with a re-check before replacement; updates use a same-directory temp file + `fsync` + `rename`; new files use hard links (falling back to exclusive create when unsupported) to avoid overwriting concurrently created files, with mode `0600` for new files and existing permissions preserved; regular files/reads are capped at 2 MiB and `.claude.json` can be read up to 64 MiB. Partial updates of `.claude.json` preserve unrelated fields and keep big integers/high-precision decimals as raw literals. If the project directory is the home directory or overlaps the user configuration directory (including `CLAUDE_CONFIG_DIR`), project-level scopes are marked read-only with a reason, and selecting such a directory is rejected.
- **Global views and privacy**: the Global preferences, User MCP, and Local MCP views of `~/.claude.json` only read/back up public fields; account, trust, and other project data are never returned to the page or written into backups; a corrupted `.claude.json` shows only an error without exposing raw content. Global preferences allow only the 12 documented keys.
- **Managed read-only**: `managed-settings.json` (including `managed-settings.d/*.json` merged by filename), `managed-mcp.json`, and `CLAUDE.md` in the system policy directory are read-only and can only be drafted or exported; writes/restores return 403. Under the simulated home (`--home`), the policy directory is `<home>/ClaudeCode`.
- **Backup and restore**: every apply, restore, or MCP/keybinding/instruction write saves a snapshot of the previous version (including whether the file existed); restore verifies the SHA-256 first and rejects tampered backups; restore creates another backup of the current state first, and supports deleting newly created files and byte-exact BOM/CRLF restore. Backups are never pruned automatically; old records in `<home>/.ccct/ccct.db` can be cleaned manually.
- **Validation boundaries**: catalog coverage follows the bundled snapshot. Unknown settings are preserved with a warning to avoid losing new keys across CLI versions. Merge previews model only local files and the current draft; they do not resolve MDM, system registry, online policy, account authorization, project trust, Shell environment, or live session overrides. Whether settings take effect is determined by the local Claude Code.
- This tool manages configuration parameters and fixed-location files; it does not install plugins, deploy organization policies, or author/run extensions.

## Development and Testing

```bash
npm run test:unit      # Node frontend rule, docs site, and release script tests
npm run test:rust      # Rust integration tests (cargo test): validation, store/migration, tray, updater, and usage
npm test               # run frontend tests then Rust tests
npm run test:ui        # build frontend and run UI flow tests in headless Chromium (CHROMIUM to override browser)
npm run check:release  # verify current-platform release artifacts and run Linux Xvfb desktop smoke (--no-gui skips desktop launch)
npm run build:renderer # build frontend
npm run build:icons    # regenerate the 4 icon sizes under src-tauri/icons
npm run version:check  # verify version numbers are consistent across files
npm run docs:build     # build the bilingual docs site into docs-site/dist
```

- **Node tests**: catalog integrity, doc examples, frontend immediate validation rules, merge preview, CLI flag builder, complex form rendering, custom window control rendering, usage statistics formatting/heatmap grid/trend aggregation/range cache invalidation and merged Overview statistics page rendering (`tests/catalog.test.mjs`, `tests/core.test.mjs`, `tests/editors.test.mjs`, `tests/usage.test.mjs`, `tests/window.test.mjs`), plus docs site build/link checks and release config, updater manifest, and package manager manifest generation (`tests/docs.test.mjs`, `tests/release.test.mjs`).
- **Rust tests** (`src-tauri/tests/`, isolated with temp dirs): schema and behavior validation (permissions, Hooks, env vars, managed MCP, CIDR, OIDC, keybindings, MCP, instructions), 15-scope reading, atomic writes and stale revision, BOM/CRLF exact restore, `.claude.json` three views and privacy, lossless numbers, managed policy merge and read-only, symlink rejection, profile CRUD, backup checksum tampering, cross-project backup isolation, legacy JSON migration, device settings and project switching, tray close/click/menu policy, and usage log parsing, deduplication, incremental scanning, disk reconciliation, schema v1→v2 migration, and range aggregation (`usage_tests.rs`).
- **UI flow tests** (`tests/ui.mjs`): drives headless Chromium via Chrome DevTools Protocol using Node's built-in `fetch`/`WebSocket`, no extra npm dependency; serves the built `dist/` statically and injects a mock Tauri IPC (`__TAURI_INTERNALS__`, state saved in localStorage to simulate reload persistence); covers first-screen usage overview and `frontend_ready`, common setting edit and direct apply, reload persistence, JSON editor rejecting invalid content then fix and apply, import replace/merge confirmation, profile save and management, project scope switching and confirmed apply, backup list, external link interception, and asserts no script errors or unhandled promises. Set `CHROMIUM` to point at a browser executable and `SHOTS` to save screenshots.
- **Release artifact verification** (`scripts/check-release.mjs`): checks the current-platform executable and installer structure (Linux ELF, `.deb` contents/version, `.rpm`, AppImage; macOS Mach-O, `.dmg`, updater archive; Windows PE, MSI/NSIS, updater signatures); on Linux it also launches the compiled Tauri binary in Xvfb (`--home`/`--project` pointing at temp dirs, `CCCT_SMOKE_REPORT` set), confirming the first screen loads 15 scopes via IPC and creates SQLite and `device-settings.json`; the release workflow runs it automatically after building. Signing, auto-update, and package manager distribution are documented in [packaging/README.md](packaging/README.md).

To try the app without touching real user and project configuration, specify both isolated directories:

```bash
./src-tauri/target/debug/ccct --home /tmp/ccct-demo-home --project /tmp/ccct-demo-project
```

The catalog generator script is `scripts/catalog.mjs`; keybindings and CLI flags come from `scripts/reference.mjs`. Third-party licenses are in [THIRD-PARTY.txt](THIRD-PARTY.txt) and [SchemaStore license](data/SchemaStore-LICENSE.txt).

## Project Structure

```
package.json / vite.config.mjs / index.html / README.md / THIRD-PARTY.txt
src/                    React 19 frontend (main.jsx, core.mjs, fields.jsx, secondary.jsx, ui.jsx, editors/, keybindings.mjs, cli.mjs, reference.json, styles.css)
shared/catalog.mjs      catalog data and frontend immediate validation
server/mcp.mjs          MCP frontend immediate validation (browser-safe module)
server/instructions.mjs instruction frontend immediate validation
data/                   official doc snapshot and schema/entries/envVars/coverage (shared by Vite and Rust include_str!)
public/                 mark.svg, dunes.svg, fonts, and other static assets
scripts/                catalog.mjs, reference.mjs, guide.mjs, build-docs.mjs, check-release.mjs, version.mjs, release-config.mjs, updater-manifest.mjs, package-manifests.mjs, tauri-env.sh
tests/                  Node frontend rule, docs, and release script tests, plus tests/ui.mjs headless browser UI flow tests
src-tauri/              Tauri 2 + Rust backend
  Cargo.toml / build.rs / tauri.conf.json / capabilities/default.json / icons/
  src/                  commands, cli, store, database, validation, locations, fsutil, state, models, error, tray, update, usage
  tests/                validation_tests.rs, store_tests.rs, tray_tests.rs, usage_tests.rs
docs/                   preview.png, design and plan docs
docs-site/              bilingual docs site sources and assets (user manual, FAQ, diagrams); output in docs-site/dist
packaging/              desktop files and release/distribution docs (signing, auto-update, package manager manifests)
```

## Updating the Catalog Snapshot

The configuration catalog is a build artifact committed to the repository; the app reads it locally at runtime. Rust embeds `data/entries.json`, `data/envVars.json`, `data/schema.json`, and `src/reference.json` at compile time via `include_str!`; Vite bundles the same data for the frontend. See `data/SOURCES.md` for the documentation baseline, and [packaging/README.md](packaging/README.md) for signing, auto-update, and package manager distribution configuration.

To regenerate after updating docs (you must supply a fresh `llms-full.txt`):

```bash
node scripts/catalog.mjs
npm run test:unit
npm run test:rust      # recompile Rust to embed the new data
npm run build
```

`scripts/catalog.mjs` parses the official docs and outputs `data/*.json`; `scripts/reference.mjs` generates keybinding and CLI flag references. The generator reports errors when index entries, field descriptions, or translations are missing; after doc changes, update `scripts/catalog.zh.txt`, `scripts/catalog.env.zh.txt`, and the test baselines. See [data/CONTRIBUTING.md](data/CONTRIBUTING.md) for the full contribution workflow and translation formats.

## License

This project is licensed under the [MIT License](LICENSE). Third-party dependency and SchemaStore licenses are in [THIRD-PARTY.txt](THIRD-PARTY.txt) and [data/SchemaStore-LICENSE.txt](data/SchemaStore-LICENSE.txt).
