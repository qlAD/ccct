# Validation & Security

CCCT aims to make every change correct, safe, and reversible. This page explains the validation system, write protocol, file-safety boundaries, and data flow.

## Data Flow Overview

![Apply and backup/restore data flow](assets/data-flow.svg)

## Validation on Both Sides

Frontend validation provides instant hints while rendering; the Rust backend enforces the same rules again before writes (`apply_change`, `restore_backup`) and before saving Markdown profiles. Both sides share the same `data/` directory and `src/reference.json`, keeping rules and messages consistent:

- **Errors**: `level: "error"` — block writes and return `422` with `issues` from Tauri commands.
- **Warnings**: notify only; the user decides after review.
- **Unknown settings**: preserved with a warning only, so new keys are not lost across CLI versions.

| Rule area | Frontend | Rust |
| --- | --- | --- |
| Catalog and general validation | `shared/catalog.mjs` | `src-tauri/src/validation/` |
| MCP validation | `server/mcp.mjs` | `src-tauri/src/validation/` |
| Instructions validation | `server/instructions.mjs` | `src-tauri/src/validation/` |
| Keybindings validation | `src/keybindings.mjs` | `src-tauri/src/validation/` |

When changing rules, update both sides and add tests on both sides; see [Contributing & Catalog](contributing.md).

## Validation Coverage

- **Catalog and structure**: the bundled JSON Schema and `data/entries.json` metadata cover settings, defaults, scopes, enums, and sub-items. The schema is derived from the Apache-2.0 SchemaStore schema and extended with newer fields from the official documentation.
- **Permission rules**: permission mode descriptions, categorized rules, multi-kind matching hints, extra directories, read restrictions, `disableBypassPermissionsMode` linkage, project/local disabling, and a second confirmation for skipping permission prompts.
- **Hooks**: 35 events and the command, http, mcp_tool, prompt, and agent handlers. Forms restrict handler types and options per event — `Setup` allows commands only; `SessionStart` allows commands or MCP tools only (with a warning that MCP is not yet connected at startup); `if` applies only to filter-capable events; `Interrupt` offers no background execution; `shell` is hidden after filling `args`; `FileChanged` match conditions are validated as a required filename list.
- **Environment variables**: 439 official variables plus custom variables; `env` values are always strings; launch-only or deprecated variables are marked "Reference only", and project/local scopes warn about restricted variables and credential risk.
- **MCP and managed MCP**: server names, commands/URLs, transport types, managed policy restrictions, CIDR/OIDC rules, and more.
- **Keybindings**: 28 contexts and 142 actions; supports key sequences and unbinding, and validates key format, reserved keys, and duplicate mappings.
- **Instructions and extension files**: CLAUDE.md is saved verbatim; extension files are validated by type (subagent YAML headers require `name`/`description`, workflow `meta` declarations, theme JSON); names reject path separators, Windows reserved names, and reserved directories, and nesting depth is limited.
- **Other**: paths, version numbers, ports, array length, and cross-field dependencies.

## Write Protocol

1. The frontend submits the current `revision`, computed from path, scope, project, and raw disk content.
2. Rust recomputes `revision`; a mismatch returns `409` (external modification conflict) and refuses to overwrite.
3. Validation runs before writing; errors return `422` and block the write.
4. A snapshot of the previous version (including the "file did not exist" state) is saved to the SQLite `backups` table with a SHA-256 checksum.
5. Updating an existing file uses a same-directory temp file + `fsync` + `rename`; creating a new file uses a hard link (falling back to exclusive create when unsupported) to avoid overwriting concurrently created files; new files use mode `0600`, and existing permissions are preserved.
6. The full state (`project`, `scopes`, `profiles`, `backups`, `warnings`) is returned and replaces the frontend's local state.

### Backup and Restore

- Restore verifies the backup's SHA-256 first and rejects tampered backups.
- Restore creates another backup of the current state first, so restoring itself is never irreversibly destructive.
- Supports deleting newly created files, byte-exact BOM/CRLF restore, and undoing the first file creation.
- Backups are never pruned automatically; clean old records in `<home>/.ccct/ccct.db` manually.
- `localMcp` backups are isolated by `target_digest` (including project path) across projects.

## File Safety

- **Symlink/hardlink rejection**: refuses to directly read or write symlinked directories/targets and hard links; extension files check each parent directory.
- **TOCTOU protection**: on Unix, reads open with `O_NOFOLLOW` first and then re-verify inode/dev/nlink and size after opening to prevent replacement after the check.
- **Strict UTF-8 and BOM**: strict UTF-8 decoding with BOM preserved for byte-exact backup/restore.
- **Lossless numbers**: partial updates of `.claude.json` preserve unrelated fields and keep big integers/high-precision decimals as raw literals.
- **Size caps**: regular files/reads are capped at 2 MiB; `.claude.json` can be read up to 64 MiB.
- **Project overlap guard**: if the project directory is the home directory or overlaps the user configuration directory (including `CLAUDE_CONFIG_DIR`), project-level scopes are read-only and selecting it is rejected.

## Desktop Security Boundary

- Pages reach the Rust backend only through Tauri commands; `src-tauri/capabilities/default.json` exposes only `core:default`, `dialog:default`, and `opener:default`.
- CSP blocks external scripts and connections; no local port is opened, no configuration is uploaded, no model is called, and imported hooks or MCP servers are never executed.
- Auto-update is triggered only when the user explicitly clicks "Check for Updates…" in the tray menu; it requests `latest.json` from GitHub Releases, and downloaded update packages must verify against the configured signing public key. Builds without a configured updater public key make no network requests.
- External links are validated for `http/https/mailto` by `open_external` before being handed to the system browser.
- Managed scopes (`managed-settings.json` and `managed-settings.d/*.json`, `managed-mcp.json`, managed `CLAUDE.md`) are read-only; writes/restores return `403`.

## Validation Boundaries

Catalog coverage follows the bundled offline snapshot. Merge previews model only local files and the current draft; they do not resolve MDM, system registry, online policy, account authorization, project trust, Shell environment, or live session overrides. Whether settings take effect is determined by your local Claude Code. After applying, run `/status` in Claude Code to check setting sources and `claude doctor` to check unloaded items.
