# FAQ

## Why didn't my change take effect?

- Some settings only take effect in a new Claude Code session.
- Run `/status` in Claude Code to check effective setting sources and `claude doctor` to check unloaded items.
- Merge previews model only local files and the current draft; they do not resolve MDM, system registry, online policy, account authorization, Shell environment, or live session overrides.
- Make sure the selected scope and project directory are correct; the project path strictly uses the selected directory and does not walk up Git parents.

## What about the double title bar on Windows?

v2.1.1 fixed the Windows double title bar caused by native decorations during window state restore. Upgrade to the latest version; if it still happens, report it with the issue template including the CCCT version, Windows version, and reproduction steps.

## No tray icon on Linux, or tray-related errors?

The Linux tray depends on the `libayatana-appindicator3` runtime. If tray creation fails, no prompt is shown and closing the window quits as before. Install the runtime and restart; the Debian/Ubuntu build dependencies include `libayatana-appindicator3-dev`.

## What is the difference between `CLAUDE_CONFIG_DIR` and `--home`?

- `CLAUDE_CONFIG_DIR`: overrides the user configuration directory when `--home` is not given, and also moves `.claude.json`; it is ignored in `--home` mode.
- `--home <dir>`: uses a fully simulated home (`<home>/.claude`, `<home>/.claude.json`, `<home>/.ccct`, `<home>/ClaudeCode`) without touching the real configuration — ideal for trials and tests. The policy directory is `<home>/ClaudeCode` in `--home` mode.

## Why are project scopes read-only, or why can't I select a project directory?

If the project directory is the home directory or overlaps the user configuration directory (including `CLAUDE_CONFIG_DIR`), project-level scopes are marked read-only with a reason, and selecting that directory is rejected — this prevents writing configuration back into the configuration directory itself. Choose a concrete project subdirectory; for worktrees, choose the directory according to the official file-location docs.

## Why can't I write to managed settings?

`managed-settings.json` (including `managed-settings.d/*.json` merged by filename), `managed-mcp.json`, and `CLAUDE.md` in the system policy directory are deployed by organization administrators. CCCT only offers viewing, drafting, and exporting; writes or restores return `403`.

## Will unrecognized settings be deleted?

No. Unrecognized keys in regular settings files are preserved with a warning to stay compatible with newer Claude Code versions. However, `~/.claude.json` global preferences allow only the 12 documented keys; account, trust, and other internal state are outside the editable scope.

## Where are backups stored, and will they fill the disk?

- Backups live in the `backups` table of `<home>/.ccct/ccct.db`, with SHA-256 checksums; cross-project backups are isolated by `target_digest`.
- Backups are **never pruned automatically**; clean old records in the database manually after long use.
- Restore verifies the backup checksum and backs up the current state first.

## What data does usage statistics read? Does it estimate costs?

- It reads only `message.usage` (input, output, cache write, cache read tokens) from `assistant` records in `projects/**/*.jsonl` under the user configuration directory, plus time, model, session, and project path.
- Conversation content and tool inputs/outputs are never read, stored, or displayed.
- **No cost estimates**: pricing for different models and providers is not part of the local offline snapshot.
- The same response is deduplicated by `message.id` (then `requestId`, `uuid`); parse results cache only metadata and token numbers; each scan removes cached records for missing files.
- It respects `CLAUDE_CONFIG_DIR` (otherwise `~/.claude/projects`); in `--home` mode it reads `<home>/.claude/projects`.

## The build fails saying WebKitGTK / GTK development packages are missing.

Install the Tauri 2 prerequisites for your platform as described in [Getting Started](getting-started.md). Without root, extract the distro `.deb` into a local sysroot and build after running `CCCT_SYSROOT=... CCCT_CARGO_HOME=... . scripts/tauri-env.sh`.

## How do I use CCCT in WSL?

Follow the Linux steps inside WSL2 to install dependencies, build, and run. Showing the window requires WSLg (Windows 11) or an external X server. The tray depends on `libayatana-appindicator3`; choose a project path accessible inside WSL. If you use `CLAUDE_CONFIG_DIR`, point it to a directory inside WSL.

## Does export redact secrets? Can I migrate everything?

Export can optionally hide environment variables, request headers, and common credentials, but it cannot recognize every secret inside arbitrary commands, Markdown, or text. **For a complete migration, disable redaction and store the file safely.** Review before sharing.

## Does CCCT access the network, upload configuration, or execute hooks?

CCCT does not access the network except when the user explicitly clicks "Check for Updates…" in the tray menu, which fetches the update manifest from GitHub Releases and verifies the update signature. It opens no local ports, uploads no configuration, calls no models, and never executes imported hooks or connects to MCP servers. External links are validated for `http/https/mailto` by `open_external` before opening in the system browser.

## How does auto-update work?

- The tray menu's "Check for Updates…" becomes available only after a release build is configured with an updater public key and signing key; the app never polls for updates in the background.
- Downloaded update packages must verify against the configured public key. On Linux only the AppImage supports in-app updates (`deb` / `rpm` users should update through their package manager); macOS universal and Windows NSIS installers support in-app updates.
- Local or development builds without an update source show an "unconfigured" message when clicked and make no network requests. See `packaging/README.md` for signing keys and package manager distribution.

## How do I switch the project directory?

Click the file path in the title bar to open "Config File Locations", then click "Switch Project Directory…", or press `Ctrl/⌘+Shift+O`. Priority: `--project` > previously selected project (`lastProject` in `device-settings.json`, if it still exists) > current working directory if it is neither a root directory nor the home directory > the user's home directory.
