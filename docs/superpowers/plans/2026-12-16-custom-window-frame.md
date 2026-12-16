# CCCT 自绘窗口边框实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 移除主窗口系统 Window Frame，改用 CCCT 自绘的拖拽区与最小化/最大化/关闭控件。

**Architecture:** 在 `tauri.conf.json` 关闭窗口装饰并补充 Tauri 窗口权限；新增独立 `src/window.jsx` 组件封装窗口控件；主界面顶栏与侧栏品牌区提供 `data-tauri-drag-region` 拖拽区域，控件复用既有顶栏高度并贴合右侧边缘。

**Tech Stack:** Tauri 2、React 19、`@tauri-apps/api/window`、lucide-react、Vite。

**Spec:** `docs/superpowers/specs/2026-12-16-custom-window-frame-design.md`

## Global Constraints

- 不引入新的运行时依赖（`@tauri-apps/api` 已存在）。
- 关闭按钮必须调用窗口 `close()`，由 Rust 侧 `CloseRequested` 继续执行托盘/关闭行为策略。
- 所有原生窗口调用需在非 Tauri 环境（如 SSR 测试、纯浏览器）下安全跳过。
- 未经用户明确要求，不执行提交、推送、PR 等 git 操作。
- 验证命令：`npm run test:unit` 与 `npm run build:renderer`。

## Review Focus

- Tauri 之外的渲染环境调用窗口控件：应正常渲染按钮且不抛错。
- 拖动侧栏品牌区/顶栏空白区域：应能拖动窗口；点击其中按钮（作用域、保存、关闭等）不应触发拖动。
- 点击关闭按钮：应走 `Window.close()` 而不是直接 `app.exit()`，确保托盘关闭行为生效。
- 窗口最大化后再还原：按钮图标与 aria-label/title 应在「最大化」与「还原」间切换。
- 读取配置失败的错误页：无边框窗口仍可拖动、最小化、最大化、关闭。

---

### Task 1: 窗口控件组件、配置与样式接入

**Files:**
- Create: `src/window.jsx`
- Create: `tests/window.test.mjs`
- Modify: `package.json`（`test:unit` 加入新测试）
- Modify: `src-tauri/tauri.conf.json`（主窗口 `decorations: false`）
- Modify: `src-tauri/capabilities/default.json`（窗口权限）
- Modify: `src/main.jsx`（顶栏、品牌区、错误页接入）
- Modify: `src/styles.css`（控件与拖拽区样式）

**Interfaces:**
- Produces: `WindowControls()` React 组件，无 props，渲染 `.windowControls` 容器与三个 `.winBtn` 按钮（关闭按钮额外带 `.winClose`）。
- Produces: `data-tauri-drag-region=""` 标记在 `.top`、顶栏 `.spacer`、`.brand` 与错误页 `.windowDrag` 上。

- [ ] **Step 1: 编写失败测试**

`tests/window.test.mjs` 覆盖：
1. 读取 `src-tauri/tauri.conf.json`，断言 `app.windows[0].decorations === false`。
2. 读取 `src-tauri/capabilities/default.json`，断言权限包含 `core:window:allow-minimize`、`core:window:allow-toggle-maximize`、`core:window:allow-close`、`core:window:allow-start-dragging`、`core:window:allow-is-maximized`。
3. 使用 esbuild 在内存中打包 `src/window.jsx`（`react`、`lucide-react` 外置，`.css` 置空），`renderToStaticMarkup` 渲染 `<WindowControls />`，断言输出含 `aria-label="窗口控制"`、`title="最小化"`、`title="最大化"`、`title="关闭"`、`class="winBtn winClose"`，且初始不含 `title="还原"`。

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test tests/window.test.mjs`
Expected: FAIL（`src/window.jsx` 不存在 / 配置断言失败）。

- [ ] **Step 3: 实现 `WindowControls` 与配置**

- `src/window.jsx`：`current()` 仅在 `typeof window !== 'undefined' && window.__TAURI_INTERNALS__` 时调用 `getCurrentWindow()`；`useEffect` 查询 `isMaximized()` 并监听 `onResized` 同步状态，卸载时清理监听；按钮分别调用 `minimize()`、`toggleMaximize()`、`close()` 并吞掉 Promise 拒绝；最大化状态图标在 `Square`/`Copy` 间切换，标签在「最大化」/「还原」间切换。
- `package.json`：`test:unit` 追加 `tests/window.test.mjs`。
- `tauri.conf.json`：主窗口增加 `"decorations": false`。
- `capabilities/default.json`：`permissions` 追加上述五个 `core:window:allow-*` 权限。
- `src/main.jsx`：初始化从 `./window.jsx` 导入 `WindowControls`；`<header className="top" data-tauri-drag-region="">`；顶栏 `.spacer` 加 `data-tauri-drag-region=""`；`.buttons` 后渲染 `<WindowControls />`；`header.brand` 加 `data-tauri-drag-region=""`；错误页 `.empty` 中渲染 `<div className="windowDrag" data-tauri-drag-region="" />` 与 `<WindowControls />`。
- `src/styles.css`：`.windowControls` 贴合顶栏右侧、`align-self: stretch`、负右边距抵消 `--gutter`；`.winBtn` 44px 宽、填满高度、hover 浅灰；`.winBtn.winClose:hover` 使用 `var(--bad)` 背景与白字；`.brand img, .brand > div { pointer-events: none; }` 让品牌区成为整体拖拽目标；`.empty > .windowControls` 与 `.empty > .windowDrag` 固定在窗口顶部。

- [ ] **Step 4: 运行测试与构建验证**

Run: `npm run test:unit && npm run build:renderer`
Expected: 全部测试通过，Vite 生产构建成功。

- [ ] **Step 5: 提交**

用户未要求提交，跳过提交；完成后向用户报告验证结果。
