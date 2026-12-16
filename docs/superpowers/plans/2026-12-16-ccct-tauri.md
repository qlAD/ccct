# CCCT Tauri 2 架构迁移实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 CCCT 从 Electron + 原生 JS + Node 后端整体迁移为与 cc-switch 对齐的 Tauri 2 + Rust + React 18 + TypeScript + Vite + TailwindCSS + TanStack Query + SQLite 桌面架构，同时保留全部配置能力与边界。

**Architecture:** Rust `commands → services → database/dao → SQLite` 分层；catalog JSON 通过 `include_str!` 编译进二进制；所有 live config 走原子写入器并写前备份到 SQLite；React 渲染层只通过 `src/lib/api` 的 Tauri `invoke` 调用后端，TanStack Query 管理 catalog/bootstrap/effective 等查询，`WorkspaceContext` 管理草稿、防抖保存队列与实时校验。

**Tech Stack:** Tauri 2（tauri 2.13 / tauri-build 2.8）· Rust（serde、rusqlite 0.31 bundled、chrono、uuid、base64、regex、url、thiserror、sha2、tokio）· Tauri plugins（dialog、opener、single-instance、window-state）· React 18.3 · TypeScript 5.7 · Vite 6 · TailwindCSS 3.4 · TanStack Query 5 · Vitest 2 + Testing Library。

**Spec:** `docs/superpowers/specs/2026-12-16-ccct-tauri-architecture-design.md`

## Global Constraints

- 简体中文界面与文案；保留既有「配置信号台」设计系统 CSS（Tailwind preflight 关闭）。
- 不向页面暴露 Node 或任意文件系统访问；capabilities 仅 `core:default`、`dialog:default`、`opener:default`；`open_external` 仅允许 `http/https/mailto`。
- 托管策略只读；不执行 Hooks/状态栏脚本/apiKeyHelper，不连接 MCP 服务器，不发起运行时网络请求。
- 所有 live config 写入必须：写入前校验 → 创建 SQLite 备份 → 同目录临时文件 + `fsync` + `rename` 原子替换（新文件 `0600`、保留旧权限与符号链接）→ 记录历史。
- 导入文件上限 8 MiB；导出文件 `0600`。
- 官方文档基线 `catalog/` 数据不丢失：262 配置键 / 17 主题、461 环境变量、35 Hook 事件、55 工具、28 键位上下文 / 157 动作、5 套模板；全部文档示例校验回归零错误零意外警告。
- 不主动 git commit。

## Review Focus

- 目标 `~/.claude.json` 已损坏或非对象时：全局作用域写入必须拒绝，普通 settings 作用域可备份后替换。
- 目标配置文件是符号链接时：必须写入链接指向的真实文件并保留符号链接。
- 旧版 `profiles.json` 损坏或含未知字段时：不崩溃，复制损坏文件后重新播种模板。
- 多窗口/单实例再次启动时：聚焦已有主窗口而不启动第二个实例。
- 外链与文件名：`open_external` 拒绝 `file:` / `javascript:`；保存导出文件名去除路径分隔符。

---

### Task 1: Tauri 2 工程骨架与配置

**Files:** `src-tauri/Cargo.toml`、`src-tauri/build.rs`、`src-tauri/tauri.conf.json`、`src-tauri/capabilities/default.json`、`src-tauri/icons/*`、`scripts/build-icons.mjs`、`scripts/tauri-env.sh`

- [x] 创建 Tauri 2 crate（lib `ccct_lib` + bin `ccct`）、窗口/CSP/capabilities 配置与 bundled SQLite 依赖。
- [x] `scripts/build-icons.mjs` 生成 32×32、128×128、128×128@2x、512×512 PNG 图标。
- [x] `scripts/tauri-env.sh` 支持本地 sysroot 环境（`CCCT_SYSROOT` / `CCCT_CARGO_HOME` / `CCCT_TAURI_SHIM`）。

### Task 2: Rust 核心移植（catalog / validation / resolver / diff）

**Files:** `src-tauri/src/{catalog,resolver,diff,models,error,fsutil,paths}.rs`、`src-tauri/src/validation/*.rs`、`src-tauri/tests/{validation_tests,resolver_diff_tests}.rs`

- [x] `catalog.rs` 内嵌全部 catalog JSON 与官方 settings schema。
- [x] `validation`：JSON Schema draft-07 子集校验器 + 权限规则 / Hooks / env / MCP / keybindings 专用校验 + 跨项冲突 + 文档领先 Schema 豁免 + `validate_settings` 总入口。
- [x] `resolver.rs` 实现层级合并、列表合并、替换语义与全部安全收紧例外；`diff.rs` 实现对象 diff 与 LCS 行 diff。
- [x] 测试：`every_documented_settings_example_validates_cleanly` 对 ≥250 官方示例零错误零意外警告；validation 20 项、resolver/diff 11 项。

### Task 3: SQLite 存储、旧版迁移、设备设置与项目切换

**Files:** `src-tauri/src/database/*`、`src-tauri/src/{state,paths}.rs`、`src-tauri/tests/state_tests.rs`

- [x] schema v1：`meta` / `profiles` / `history` / `backups`；WAL、迁移、数据库权限 `0600`。
- [x] DAO：profiles CRUD + active、history 最近 200 条、backups 存取、meta。
- [x] `legacy.rs`：首次空库时迁移 `profiles.json` / `history.json` / `backups/`，损坏文件保留副本。
- [x] `state.rs`：CLI 参数 `--home/--project/--config-dir/--managed-dir/--devtools`、初始项目优先级、`device-settings.json` 原子写、`switch_project`。
- [x] 测试：5 项（参数解析、项目优先级与持久化、bootstrap、legacy 迁移、损坏迁移容错）。

### Task 4: Services 与 Transfer

**Files:** `src-tauri/src/services/{profile_service,workspace,transfer_service}.rs`、`src-tauri/tests/{workspace_tests,transfer_tests}.rs`

- [x] 方案播种（模板 + 当前用户配置）、CRUD、激活、复制、最后一套删除保护、从作用域读取、dirty 计算。
- [x] 工作区：读取 scopes、预览/应用/备份/历史/回滚、全局键合并且损坏拒绝、符号链接、MCP/键位读写、effective、bootstrap。
- [x] 导入导出：自动识别 6 种类型、合并/替换/新建、方案包往返、MCP/键位直接写入与备份。
- [x] 测试：workspace 15 项、transfer 10 项。

### Task 5: Tauri Commands 与原生集成

**Files:** `src-tauri/src/commands/*`、`src-tauri/src/lib.rs`、`src-tauri/src/main.rs`

- [x] 30 个命令注册：catalog/bootstrap、profiles、validation、effective/preview/apply/history/rollback、import/export、mcp/keybindings、系统与对话框。
- [x] 插件：dialog（异步 oneshot）、opener、single-instance（聚焦主窗口）、window-state。
- [x] 原生文件选择/保存、目录选择、`open_config_dir`、`open_external` 协议白名单、`CCCT_SMOKE_REPORT` 启动报告钩子。

### Task 6: React 前端基础设施

**Files:** `src/types/index.ts`、`src/lib/api/*`、`src/lib/query/client.ts`、`src/lib/utils.ts`、`src/contexts/*`、`src/components/ui/*`

- [x] TypeScript 数据模型与 API 域封装（`@tauri-apps/api/core` invoke + 错误归一化）。
- [x] `WorkspaceContext`：catalog/bootstrap 查询、本地草稿与防抖保存队列、防抖校验、方案操作、主题、项目切换。
- [x] `UIContext` Toast/Confirm 与 `ModalsContext`；`Modal` / `IssueList` / `DiffView` / `JsonEditor` / `HistoryRow` / `Icon`。

### Task 7: React 页面、弹窗与外壳

**Files:** `src/components/{overview,settings,permissions,hooks,mcp,env,keybindings,schemes,preview}/*`、`src/components/modals/*`、`src/components/CommandPalette.tsx`、`src/App.tsx`、`src/main.tsx`

- [x] 9 个页面组件完整迁移既有交互与专用编辑器。
- [x] 应用/校验/导入/导出弹窗与命令面板；App 外壳（导航轨、作用域概览、顶栏方案切换/校验信号/保存状态、路由、快捷键、主题）。
- [x] 前端测试 5 个文件 47 项：API 归一化、工具函数、UI 组件与弹窗、App 9 路由 + 弹窗/命令面板集成冒烟。

### Task 8: 清理旧架构与文档

**Files:** 删除 `bin/`、`lib/`、`desktop/`、`server.js`、`public/js/`、`public/index.html`、旧 `tests/*.test.js`、旧 Electron 脚本；重写 `README.md`；更新设计文档状态。

- [x] 删除 Electron、Node CLI/HTTP、原生 JS 页面与旧 Node 测试与脚本。
- [x] README 更新为 Tauri 架构说明、构建/测试/数据存储/边界。

### Task 9: 最终验证

- [x] `npm run typecheck` 通过。
- [x] `npm run test:unit` 通过（5 个文件，47 项）。
- [x] `npm run test:rust` / `cargo test` 通过（61 项）。
- [x] `npm run build:renderer` 通过（Vite 产物嵌入 `dist/`）。
- [x] `npx tauri build --debug` 通过（生成 `src-tauri/target/debug/ccct` 与 deb 包 `CCCT_2.0.0_amd64.deb`，约 10.5 MiB）。
- [x] Xvfb 下启动真实 Tauri 二进制并生成 `CCCT_SMOKE_REPORT`：`ready=true`、`title="总览 · CCCT"`、`catalogKeys=262`、`profiles=5/6`（存在用户 settings.json 时自动多种子一个「当前用户配置」方案）、项目路径正确；确认创建 `ccct/ccct.db` 与 `ccct/device-settings.json`（权限均为 `0600`）。
