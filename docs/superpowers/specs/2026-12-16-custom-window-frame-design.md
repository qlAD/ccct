# CCCT 自绘窗口边框设计（方案 A）

日期：2026-12-16

## 意图与原因

主窗口当前使用系统原生标题栏与窗框（`tauri.conf.json` 未关闭 `decorations`），与 CCCT 自有界面风格不统一。改为无系统装饰、由 React 渲染窗口控件。

## 目标

- 主窗口不显示系统 Window Frame（`decorations: false`）。
- 复用现有顶部布局：左侧 `.brand` 与顶栏 `.top` 提供拖拽区域，双击拖拽区最大化/还原。
- 在 `.top` 最右侧加入最小化、最大化（还原）、关闭按钮，样式与现有界面统一。
- 关闭按钮调用窗口 `close()`，继续触发 Rust 侧 `CloseRequested` 的托盘/关闭行为策略。
- 出错页也显示拖拽区与窗口控件，避免无边框窗口无法操作。

## 非目标

- 不自定义圆角、阴影或标题栏主题跟随。
- 不改动托盘与关闭行为后端逻辑。
- 不新增独立标题栏。

## 方案

- 采用方案 A：复用现有侧栏品牌区与顶栏，不增加垂直空间。方案 B（独立 36px 标题栏）多一条横栏且与品牌区重复，未采用。
- 在 `tauri.conf.json` 为 `main` 窗口设置 `decorations: false`。
- `capabilities/default.json` 增加 `core:window:allow-minimize`、`allow-toggle-maximize`、`allow-close`、`allow-start-dragging`、`allow-is-maximized`。
- 新增 `WindowControls` React 组件：三个按钮（lucide `Minus`、`Square`/`Copy`、`X`），调用 `@tauri-apps/api/window` 的当前窗口 API；监听 `onResized` 同步最大化状态；仅在 Tauri 环境中执行原生调用。
- 拖拽使用 `data-tauri-drag-region` 属性；交互按钮不设为拖拽区域。
- 样式沿用现有顶栏高度与配色，关闭按钮 hover 使用 `--bad`。

## 约束

- 前端改动需通过 `npm run test:unit` 与 `npm run build:renderer`。
- 不引入新的运行时依赖（`@tauri-apps/api` 已存在）。
