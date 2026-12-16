# CCCT 架构改造：对齐 cc-switch（Tauri 2 + Rust + React + SQLite）

日期：2026-12-16
状态：已实施（2026-12-16，实施计划见 `docs/superpowers/plans/2026-12-16-ccct-tauri.md`）

## 背景与目标

原 CCCT 为 Electron + 原生 JS SPA + Node 后端。用户要求「改成和 cc-switch 一样的架构方案」。参考 cc-switch（farion1231/cc-switch）公开架构：

- **Frontend**：React 18 · TypeScript · Vite · TailwindCSS · TanStack Query；`src/lib/api` 封装 Tauri invoke。
- **Backend**：Tauri 2 · Rust · serde · rusqlite（bundled SQLite）· Tauri 插件（dialog / opener / single-instance / window-state）。
- **层次**：Commands（薄参数校验/转发）→ Services（业务逻辑）→ DAO → SQLite；另有原子写 live config 的 writer。
- **SSOT**：方案、历史、备份等应用数据存于 SQLite `<configDir>/ccct/ccct.db`；设备级设置（上次项目等）存 `<configDir>/ccct/device-settings.json`。
- **原子写入**：所有 live config（settings.json、.mcp.json、keybindings.json、.claude.json）用临时文件 + fsync + rename，写前备份进 SQLite。

改造后 CCCT 保留全部原有功能与官方文档目录覆盖，去掉 Electron、Node CLI/HTTP 服务与原生 JS 页面。

## 非目标

- 不实现 cc-switch 的供应商切换、本地代理路由、Skills/Prompts 同步、多工具（Codex/Gemini）支持——CCCT 仍聚焦 Claude Code 全量配置。
- 不引入 i18n 多语言、自动更新、托盘菜单与 deep-link（本期范围外）。
- 不移植 CLI 与 Web 控制台；桌面应用与 `cargo test` 为核心交付。

## 架构总览

```
Frontend (React 18 + TypeScript + Vite + TailwindCSS + TanStack Query)
  components/ (layout, overview, settings, permissions, hooks, mcp, env, keybindings, schemes, preview, modals, ui)
  hooks/ + contexts/ (WorkspaceContext: draft/validation/save queue; Toast/Theme)
  lib/api/ (catalog, profiles, validation, apply, transfer, mcp, keybindings, system)
  lib/query/ (TanStack Query client & keys)
        │ Tauri IPC (invoke / event)
Backend (Tauri 2 + Rust)
  commands/  (workspace, catalog, profiles, validation, apply, transfer, mcp, keybindings, system)
  services/  (workspace state, profile, apply, transfer, mcp, keybindings)
  database/  (schema, migrations, DAO: profiles, history, backups)
  validation/ (settings catalog + JSON Schema subset + permissions/hooks/env/mcp/keybindings)
  resolver.rs, diff.rs, transfer.rs, templates/catalog include
        │
        ├─► SQLite <configDir>/ccct/ccct.db (profiles, history, backups BLOB, meta)
        ├─► <configDir>/ccct/device-settings.json (lastProject)
        └─► Atomic live config writers (~/.claude/settings.json, .claude/settings.json,
            .claude/settings.local.json, ~/.claude.json, .mcp.json, keybindings.json)
```

## 关键技术决策

1. **Tauri 2 + Rust 后端**：原 Node `lib/*.js` 全部移植为 Rust 模块（validation、resolver、diff、workspace、transfer），Tauri 命令与 `lib/api.js` 同名语义一一对应；前端改用 `@tauri-apps/api/core` 的 `invoke`。
2. **React 18 + TypeScript + Vite**：九个页面改为 React 组件，复用既有「配置信号台」设计系统 CSS（移到 `src/styles.css`）并接入 TailwindCSS 3.4（关闭 preflight 以避免与既有 reset 冲突）；TanStack Query 管理 catalog/bootstrap 等服务端状态；草稿、保存队列与实时校验放入 `WorkspaceContext` / hooks。
3. **SQLite 单一事实来源**：`profiles`（id、name、description、tags_json、settings_json、applied_json、template_id、时间戳）、`history`（id、created_at、backup_id、data_json，保留最近 200 条）、`backups`（id、created_at、files_json，文件内容 base64 与原权限）、`meta`（schema_version、active_profile_id）。首次启动若旧版 `profiles.json` 存在则迁移；否则按模板与现有用户配置播种。数据访问全部通过 DAO。
4. **设备级设置**：`device-settings.json`（0600 原子写）保存 `lastProject`；窗口位置尺寸交由 `tauri-plugin-window-state`。
5. **原生能力**：`tauri-plugin-dialog` 负责选择导入文件、保存导出文件、选择项目目录；`tauri-plugin-opener` 负责打开外部链接与目录；`tauri-plugin-single-instance` 保证单实例并聚焦主窗口；Rust 命令 `open_external` 仅允许 http/https/mailto。
6. **CLI 参数与项目切换**：Rust 启动时解析 `--home/--project/--config-dir/--managed-dir`，项目优先级与旧版一致（参数 > 非主目录的 cwd > device-settings.lastProject > home）；`choose_project` 通过系统目录对话框切换工作区并持久化 `lastProject`。
7. **前端原生对话框**：`choose_import_file` / `save_export_file` 在 Rust 侧打开对话框并读写文件（导入文件上限 8 MiB；导出文件 0600）；前端导入弹窗选择文件、导出弹窗保存文件均调用这两个命令。
8. **安全**：Tauri 2 capabilities 只开放 `core:default`（及必要插件默认权限）；CSP 限制脚本/样式/连接来源；不向页面暴露 Node 或任意文件系统访问；所有 live config 写入仍做校验、备份、历史与回滚。

## API 命令（Rust 侧，前端 `src/lib/api` 封装）

- 目录与工作区：`catalog_get`、`bootstrap_get`、`get_desktop_info`、`choose_project`、`open_config_dir`、`open_external`
- 方案：`profile_get`、`profile_create`、`profile_update`、`profile_delete`、`profile_activate`、`profile_duplicate`、`profile_from_scope`
- 校验：`validate_settings`、`validate_mcp`、`validate_keybindings`
- 生效/预览/应用：`effective_config`、`preview_apply`、`apply_profile`、`history_list`、`rollback_apply`
- 导入导出：`import_config`、`export_content`、`choose_import_file`、`save_export_file`
- 直接文件：`mcp_read`、`mcp_save`、`keybindings_read`、`keybindings_save`

## 测试策略

- Rust 单元/集成测试（`cargo test`，临时目录隔离，不触碰真实配置）：目录完整性、全部文档示例零错误零意外警告、权限/Hooks/env/MCP/键位校验、解析合并与严格收紧规则、diff、SQLite DAO 与播种/迁移、方案 CRUD、预览/应用/备份/历史/回滚、全局配置键合并、符号链接、MCP/键位文件、导入导出、项目切换、设备设置。
- 前端单元测试（Vitest + jsdom + Testing Library）：API 错误归一化、纯工具函数、关键组件（校验信号、设置控件等）行为。
- 构建验证：`npm run typecheck`、`npm run build:renderer`、`cargo build`；在 Xvfb 下启动 Tauri 二进制并通过前端 `frontend_ready` 报告验证页面加载与 IPC 正常。
- 当前环境 sytem 无 WebKitGTK 开发包且无 root：使用 `scripts/tauri-env.sh` 辅助把发行版 `.deb` 解压到本地 sysroot 进行编译，并用 `LD_PRELOAD` 路径重定向（仅测试环境）运行 WebKit 辅助进程。常规桌面环境按 Tauri 官方前置依赖安装即可。

## 目录结构（改造后）

```
package.json / vite.config.ts / tsconfig*.json / tailwind.config.cjs / postcss.config.cjs / index.html
src/                      React + TypeScript 前端
src-tauri/                Tauri 2 + Rust 后端（Cargo.toml、tauri.conf.json、capabilities、icons、src、tests）
catalog/                  官方文档生成目录与模板（构建期 include_str! 进二进制）
public/fonts, favicon.svg 静态资源
scripts/                  build-catalog.mjs、build-icons.mjs、tauri-env.sh
docs/                     设计与计划文档
tests/                    Vitest 前端测试
```

## 边界与说明

- 保留原有全部配置能力与边界：托管策略只读、不执行 Hooks/不连 MCP、Markdown 类配置不编辑、备份本地明文（现在位于 `<configDir>/ccct/ccct.db`）。
- 旧版 `profiles.json` / `history.json` / `backups/` 在首次启动时迁移进 SQLite；之后以 SQLite 为准。
- 打包产物依赖系统 WebKitGTK；不同发行版按 Tauri 2 Linux 前置依赖安装（`libwebkit2gtk-4.1-dev`、`libgtk-3-dev`、`librsvg2-dev` 等）。
