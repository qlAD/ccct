# CCCT 桌面化实施计划（Tauri 2 + Rust）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** 按 `docs/superpowers/specs/2026-12-16-ccct-tauri-desktop-design.md` 把现有 Node + React 浏览器工程改造成 Tauri 2 + Rust 桌面客户端，保持全部 15 个配置作用域能力。

**Architecture:** Rust Commands → Services → SQLite/文件系统；前端 React 19 保持现有 UI，仅把 `src/core.mjs request()` 改为 Tauri invoke 并增加桌面交互；方案与备份存 `<home>/.ccct/ccct.db`，旧 JSON 自动迁移。

**Tech Stack:** Tauri 2、Rust（serde/serde_json preserve_order+arbitrary_precision、rusqlite bundled、sha2、uuid、regex、url、chrono）、React 19、Vite 7。

**Spec:** `docs/superpowers/specs/2026-12-16-ccct-tauri-desktop-design.md`

## Global Constraints

- 不向页面暴露 Node/任意文件系统；capabilities 仅 core/dialog/opener；CSP 严格。
- 复刻原文件语义：不跟随文件/目录符号链接与硬链接；严格 UTF-8 保留 BOM；原子写（同目录临时文件 + fsync + 复核 revision + rename）；写前备份；revision 冲突 409；`.claude.json` 私有字段不泄露且数字字面量无损。
- 托管策略只读；不执行 Hooks/MCP/命令；不联网调用模型。
- 校验文案/路径/级别与 JS 版一致；错误返回 `{status, message, issues?}`。

## Review Focus

- `.claude.json` 大整数/高精度小数在部分更新后保留原字面量。
- 符号链接 `.claude` 目录或目标文件被拒绝且不触碰链接目标。
- 旧 `~/.ccct` JSON 方案/备份迁移兼容 checksum 且损坏文件不阻断启动。
- 同一 revision 并发写入只有一次成功，恢复 BOM/CRLF 逐字节一致。

---

### Task 1: Tauri 2 脚手架与依赖

**Files:** `src-tauri/{Cargo.toml,build.rs,tauri.conf.json,capabilities/default.json,icons/*}`、`scripts/build-icons.mjs`、`scripts/tauri-env.sh`、`package.json`

- [x] 配置 Tauri 2 工程、插件（dialog/opener/single-instance/window-state）、CSP/capabilities、图标与脚本；安装 npm 依赖。

### Task 2: Rust 基础与校验引擎

**Files:** `src-tauri/src/{error,models,catalog,fsutil,locations}.rs`、`validation/*`、`tests/validation_tests.rs`

- [x] 内嵌 `data/entries.json`、`envVars.json`、`schema.json`、`src/reference.json`。
- [x] 移植 schema 校验器、目录元数据/行为校验、MCP、Markdown 指令、键位校验；Rust 测试对照 `tests/catalog.test.mjs` 与 `tests/server.test.mjs` 校验用例。

### Task 3: SQLite、迁移、状态与命令

**Files:** `src-tauri/src/{database,state,store,commands,lib,main}.rs`、`tests/store_tests.rs`、`tests/migration_tests.rs`

- [x] SQLite schema/DAO（profiles/backups/meta），旧 `~/.ccct` JSON 迁移。
- [x] 15 scope 读写、apply/restore、方案 CRUD、托管策略合并、`.claude.json` 三视图与无损数字。
- [x] Tauri 命令：get_state/apply_change/restore_backup/save_profile/delete_profile/choose_project/save_export_file/open_external/frontend_ready；项目切换与 device-settings。
- [x] 移植原 `tests/server.test.mjs` 行为到 Rust 集成测试并全部通过。

### Task 4: 前端桌面化

**Files:** `src/core.mjs`、`src/main.jsx`、`src/secondary.jsx`、`src/ui.jsx`、`src/styles.css`、`vite.config.mjs`

- [x] `request()` → Tauri invoke；错误归一化；`download()` 走系统保存对话框（保留浏览器回退）。
- [x] 项目目录切换按钮/快捷键与重载；外部链接拦截交系统浏览器；Copy 剪贴板回退；启动错误页与 `frontend_ready` 冒烟钩子。

### Task 5: 清理、构建与验证

**Files:** 删除 Node HTTP 服务与浏览器 E2E 脚本、`启动工具.cmd`；重写 `README.md`

- [x] `npm run build:renderer`、`npm run test:unit`（Node 前端测试）、`cargo test`、`npx tauri build --debug`、Xvfb 下 `CCCT_SMOKE_REPORT` 真实启动冒烟通过。

## 验证记录

- `npm run test:unit`：20 项通过（`tests/catalog.test.mjs`、`tests/core.test.mjs`、`tests/editors.test.mjs`）。
- `cargo test --manifest-path src-tauri/Cargo.toml`：30 项通过（`validation_tests` 11 项、`store_tests` 19 项），0 警告。
- `npm run build:renderer`：Vite 7 生产构建通过。
- `npx tauri build --debug`：生成 `src-tauri/target/debug/ccct` 与 deb 包 `CCCT_2.0.0_amd64.deb`（约 9.9 MiB）。
- Xvfb 真实启动冒烟（`CCCT_SMOKE_REPORT`）：前端首屏通过 Tauri IPC 调用 `get_state` 成功，报告 `project` 正确、`scopes=15`、旧版 `profiles/*.json` 自动迁移后 `profiles=1`；创建 `<home>/.ccct/ccct.db` 与 `device-settings.json`。
