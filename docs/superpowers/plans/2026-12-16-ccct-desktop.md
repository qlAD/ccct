> **历史归档**：本文描述的是已被取代的早期实现（Web 控制台 / Electron 桌面端）。当前架构与使用说明见 `docs/superpowers/specs/2026-12-16-ccct-tauri-architecture-design.md` 与 `README.md`。

# CCCT 桌面客户端改造实施计划

> 依据 `docs/superpowers/specs/2026-12-16-ccct-desktop-design.md` 执行。

**Goal:** 把 CCCT 升级为可双击/`npm start` 启动的 Electron 桌面客户端，复用既有工作区与 API 路由，同时保留 Web 控制台与 CLI。

**Architecture:** Electron 主进程通过 `desktop/core.js` 持有工作区并调用既有 `createApi()` 路由；渲染进程经沙箱 preload 的 IPC 访问同一路由，页面由 `ccct://app/` 自定义协议提供。原生菜单/对话框/窗口状态由主进程负责；前端仅切换传输层并增加桌面入口。

**Tech Stack:** Electron 41.10.7（devDependency）、Node.js 内置模块、原生 ES Modules 前端、Playwright `_electron`（可选 E2E）。

## 任务与执行记录

- [x] **Task 1 — 共享静态解析与版本**：抽出 `lib/static.js`（MIME / 安全头 / 目录穿越防护），`http-server.js` 改为复用；新增 `lib/version.js`（1.1.0），CLI/API 统一引用。既有 API 测试保持通过。
- [x] **Task 2 — 桌面核心（TDD）**：先写 `tests/desktop.test.js`（参数解析、IPC 路由与错误封装、初始项目优先级、项目切换与状态持久化、窗口状态、导入读取/导出写入上限、静态解析、菜单模板），再实现 `desktop/core.js` 并通过。
- [x] **Task 3 — Electron 外壳**：实现 `desktop/preload.cjs`、`desktop/menu.js`、`desktop/main.js`（单实例、`ccct://` 协议、窗口与安全头、权限处理器、IPC 校验、菜单、关闭状态保存、macOS activate）。生成 `desktop/resources/icon.png`（`scripts/build-icon.mjs`）。
- [x] **Task 4 — 前端桌面化**：`public/js/api.js` 增加桌面传输与 `api.desktop`；`store.js` 增加项目切换；`app.js` 增加顶栏项目按钮、菜单命令订阅、拖放防护与桌面错误提示；`overlays.js` 导入走原生打开对话框、导出走原生保存、命令面板增加切换项目；`styles.css` 增加顶栏按钮样式。Web 模式保持 fetch 行为。
- [x] **Task 5 — CLI 与包配置**：`package.json` 设 `main`、`version` 1.1.0、`start` 启动 Electron、新增 `start:web`/`desktop`/`test:desktop`/`package:linux`/`build:icon`；CLI 增加 `desktop` 命令并把交互式默认操作改为桌面客户端；更新 package-lock。`desktop` 位置参数错误在启动 Electron 前以退出码 2 返回（单元测试覆盖）。
- [x] **Task 6 — 桌面 E2E**：`scripts/desktop-e2e.mjs` 使用 Playwright `_electron` 在隔离临时目录启动真实 Electron，覆盖 38 项检查（加载/隔离/安全头/外链与单实例/目录编辑落盘/应用回滚/菜单/原生导入导出/项目切换/窗口与项目记忆重启恢复）。
- [x] **Task 7 — Linux 打包**：`scripts/package-linux.mjs` 复制本地 Electron 运行时并封装应用与 `.desktop` 入口；已构建到临时目录并用 Playwright 验证打包后的 `ccct` 可启动（`isPackaged: true`，零页面错误）。
- [x] **Task 8 — 文档与回归**：更新 `README.md` 与既有设计/计划文档；运行 `npm test` 90/90、`npm run test:browser` 24/24、`npm run test:desktop` 38/38、`ccct desktop` 启动探测与打包探测。

## 最终验证（2026-12-16）

- `npm test`：90 个用例全部通过。
- `npm run test:browser`：24 项 Web 冒烟通过。
- `npm run test:desktop`（Xvfb + 真实 Electron）：38 项通过。
- 打包产物启动：`PKG_OK`。
