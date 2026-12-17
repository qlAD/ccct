# Configuration Scopes

CCCT manages **15 configuration scopes** and also manages user-level and project-level extension files through a whitelist on the "Extension Files" page. The scope list and paths are defined by Rust's `locations.rs::TARGETS` / `Locations::new` and mirrored in the frontend (`src/core.mjs` and `src/main.jsx`).

## Scopes and File Locations

| Scope | Location | Read / Write |
| --- | --- | --- |
| User, Project, Project Local | `~/.claude/settings.json`, `.claude/settings.json`, `.claude/settings.local.json` | Read/write |
| Global preferences, User MCP, Local MCP | Public preferences, `mcpServers`, and `projects[projectPath].mcpServers` inside `~/.claude.json` | Read/write (public fields only; other fields preserved) |
| Project MCP, Keybindings | `.mcp.json`, `~/.claude/keybindings.json` | Read/write |
| User, Project, Directory, and Local instructions | `~/.claude/CLAUDE.md`, `./CLAUDE.md`, `./.claude/CLAUDE.md`, `./CLAUDE.local.md` | Read/write (Markdown saved verbatim) |
| Managed policy, Managed MCP, Managed instructions | `managed-settings.json`, `managed-settings.d/*.json`, `managed-mcp.json`, `CLAUDE.md` in the system policy directory | Read-only (403); drafting/export only |

- Managed `managed-settings.d/*.json` files are merged by filename; under the simulated home (`--home`) the policy directory is `<home>/ClaudeCode`.
- The project path strictly uses the selected directory and does not walk up Git parents or jump to the main worktree. When using a subdirectory or worktree, choose the correct directory according to the official file-location docs.
- The tool does not modify Git ignore rules; avoid committing personal configuration and instructions.

## The Three Views of `.claude.json` and Privacy

The Global preferences, User MCP, and Local MCP views share `~/.claude.json`, but each reads and writes only its public fields while preserving other keys and numeric literals:

- Account, trust, and other project data are never returned to the page or written into backups.
- A corrupted `.claude.json` shows only an error without exposing raw content.
- Global preferences allow only the 12 keys listed in the official documentation.
- Big integers and high-precision decimals keep their raw literals across JSON round-trips.

## Extension File Whitelist

The "Extension Files" page manages the following user-level and project-level files, supporting new drafts, templates, header/JSON validation, file listing, conflict detection, and automatic backup before writing:

- User and project: `skills/<name>/SKILL.md`, `commands/`, `agents/`, `rules/`, `workflows/`, `output-styles/`
- User only: `themes/`
- Project supplementary files: `AGENTS.md`, `.claude/AGENTS.md`, `.worktreeinclude`

Names reject path separators, Windows reserved names, and reserved directories, and nesting depth is limited. Subagent YAML headers require `name`/`description`, workflows validate their `meta` declaration, and themes validate JSON.

## Usage Statistics Data Boundaries

"Overview" and "Usage Statistics" are merged on one page and read `projects/**/*.jsonl` session logs under the user configuration directory:

- Only `assistant` records' `message.usage` (input, output, cache write, cache read tokens) along with time, model, session, and project path are extracted; conversation content and tool inputs/outputs are never read, stored, or displayed.
- Duplicate lines for the same response are deduplicated by `message.id` (then `requestId`, `uuid`), counting one request per response.
- Parse results cache only metadata and token numbers in `~/.ccct/ccct.db` (`usage_files` / `usage_events`), with incremental scanning by file size, mtime, prefix hash, and read offset; each scan reconciles and removes cached records for files that no longer exist or are outside the current `projects/`.
- Costs are not estimated; corrupted/oversized lines and unreadable files are skipped with a warning; an empty state is shown when `projects/` does not exist.
- In `--home` mode it reads `<home>/.claude/projects`; otherwise it respects `CLAUDE_CONFIG_DIR`, defaulting to `~/.claude/projects`.

## Project Directory Restrictions

- If the project directory is the home directory or overlaps the user configuration directory (including `CLAUDE_CONFIG_DIR`), project-level scopes are marked read-only with a reason, and selecting such a directory is rejected.
- To switch: click the file path in the title bar → "Config File Locations" → "Switch Project Directory…", or press `Ctrl/⌘+Shift+O`.
- Regular files/reads are capped at 2 MiB; `.claude.json` can be read up to 64 MiB.

See [Validation & Security](validation.md) for more on validation and safety.
