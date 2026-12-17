# CCCT Documentation

Claude Code Configure Tool (CCCT) is a local-only desktop application for visually managing 15 Claude Code configuration scopes on your machine — settings, the three views of `.claude.json`, MCP, keybindings, CLAUDE.md instructions, managed policies and extension files — with a Token activity heatmap and usage statistics on the "Overview" landing page.

![CCCT architecture](assets/architecture.svg)

## Highlights

- **Complete configuration catalog**: 262 settings records (196 top-level keys + 66 sub-items or array values), 439 environment variables, 35 hook events, 28 shortcut contexts / 142 actions, and 83 CLI flags.
- **Matching validation on both sides**: instant JS hints in the frontend and mandatory Rust validation before every write; errors block writes, warnings only notify, and unknown settings are preserved with a warning.
- **Local write protocol**: revision conflict detection, pre-write snapshots, SHA-256 verified restores, same-directory temp file + fsync + rename atomic writes, and byte-exact BOM/CRLF restoration.
- **15 configuration scopes**: user/project/local settings, `.claude.json` global preferences / user MCP / local MCP, project MCP, keybindings, five CLAUDE.md files, and managed settings/MCP/instructions (read-only).
- **Extension file management**: skills, commands, subagents, rules, workflows, output styles, terminal themes, and project supplementary files.
- **Offline Reference Center and CLI flag builder**: 227 documentation topics, 130 slash commands, 37 terminal commands, 83 CLI flags, 35 hook events, and 439 environment variables.
- **Profiles, backups, and usage statistics**: profiles live in SQLite; usage statistics read only `message.usage` from `projects/**/*.jsonl`, never conversation content, and do not estimate costs.
- **Security boundary**: no local ports, no model calls, and imported hooks or MCP servers are never executed; GitHub Releases is contacted only when the user explicitly clicks "Check for Updates…" in the tray menu, and update signatures are verified. Tauri capabilities expose only `core`, `dialog`, and `opener`, and CSP blocks external scripts and connections.

![Common settings and live preview](assets/preview.png)

## Documentation

- [Getting Started](getting-started.md): requirements, builds, isolated trials, and your first change.
- [Configuration Scopes](scopes.md): paths, read/write boundaries, and extension files for all 15 scopes.
- [Validation & Security](validation.md): validation system, write protocol, backup/restore, and data flow.
- [FAQ](faq.md): platform differences, environment variables, backups, and usage statistics.
- [Contributing & Catalog](contributing.md): development, dual-side validation sync, catalog data, and translations.

## Design Principles

- **Local-only**: the configuration catalog, validation rules, and UI ship with the app; no listening ports at runtime and no network access except when the user explicitly clicks "Check for Updates…" in the tray menu.
- **Never acts on your behalf**: CCCT manages configuration parameters and fixed-location files only; it does not install plugins, deploy organization policies, or execute imported hooks.
- **Reviewable and reversible**: a snapshot of the previous version is saved before every write; restores verify the checksum and back up the current state first; external modifications cause writes to be rejected.
- **Official documentation as the baseline**: catalog coverage follows the bundled offline snapshot, and whether a setting takes effect is determined by your local Claude Code.

## Project Information

- Source: [github.com/qlAD/ccct](https://github.com/qlAD/ccct)
- License: [MIT](https://github.com/qlAD/ccct/blob/main/LICENSE)
- Stack: Tauri 2 + Rust + React 19 + Vite + SQLite
- Docs source: `docs-site/`, built with `npm run docs:build`
