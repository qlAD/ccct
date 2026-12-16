> **历史归档**：本文描述的是已被取代的早期实现（Web 控制台 / Electron 桌面端）。当前架构与使用说明见 `docs/superpowers/specs/2026-12-16-ccct-tauri-architecture-design.md` 与 `README.md`。

# Claude Code Configure Tool (CCCT) 设计文档

日期：2026-12-16
状态：按用户「设计并实现」的直接要求执行；以下决定由实现者作出并在交付说明中列明。

## 意图

Claude Code 的配置散落在 `settings.json`（用户 / 共享项目 / 项目本地 / 托管）、`~/.claude.json`、`.mcp.json`、`keybindings.json`，以及大量环境变量、hooks、权限规则中，键多、作用域与优先级复杂、作用域限制和格式陷阱容易踩坑。CCCT 把这些能力集中到一个**本地、离线可用、可审计**的配置工作台：

- 浏览官方文档定义的全部配置项（262 个 `settings` 键、439 个环境变量、35 个 hook 事件、内置工具与键位动作）。
- 用合适的控件可视化修改，而不是手写 JSON。
- 实时做语法、Schema、作用域、权限规则、Hook、MCP、键位等校验。
- 导入 / 导出 JSON 与方案包。
- 管理多套配置方案（Profile），带内置模板与从磁盘配置反向生成。
- 预览生效配置（含来源追溯与合并规则）和落盘差异。
- 带备份、历史与回滚的一键应用。

## 目标 / 非目标

**目标**

1. 官方 `settings-reference` 中 17 个主题、262 个键全部进入目录，含说明、作用域、类型、默认值、示例、文档链接。
2. 官方 `env-vars` 的 439 个变量全部可检索、可加入 `env` 块，带分组、类型与敏感值遮蔽。
3. 权限规则、Hooks（5 种处理器、35 个事件、事件级处理器限制与 matcher 能力）、MCP（3 种作用域、4 种传输）、键位文件均有专用可视化编辑器与校验。
4. 方案管理、导入导出、生效预览、一键应用、备份、历史与回滚均可用且通过自动化测试。
5. 作为本地 Web 控制台使用，同时提供完整 CLI；零第三方运行时依赖，Node.js ≥ 20。

**非目标**

- 不调用 Claude 模型、不执行用户配置中的命令或 hooks、不连接 MCP 服务器。
- 不管理托管策略的下发，不写系统托管设置文件（仅只读纳入生效计算）。
- 不编辑会话数据、账号凭据、插件市场下载内容；不替代 Claude Code 本身。
- 不修改 Claude Code 源码或官方行为；以官方文档（2026-12-16 抓取的 `llms-full.txt`）为准。

**反目标（即使技术上能运行也算失败）**

- 无确认覆盖用户配置、不留备份或无法回滚。
- 把不适用于目标作用域的键悄悄写入并宣称已生效。
- 校验假阳性导致合法配置被阻止，或假阴性让明显错误通过。
- 界面只是通用后台卡片模板，不能体现「配置层级 / 信号路由」的产品特征。

## 约束

- 运行时仅使用 Node.js 内置模块与浏览器原生能力；不引入 npm 依赖。
- 默认只监听 `127.0.0.1`；修改类请求校验 `Origin`/`Host`，限制请求体 2 MiB；静态文件防目录穿越。
- 配置写入：同目录临时文件 + `rename` 原子替换；写前备份原文件字节（不存在也记录）；设置文件权限 0600；支持符号链接目标（写入链接指向的真实文件）。
- 用户方案、备份、历史存于 `<配置目录>/ccct/`（`<配置目录>` 默认 `~/.claude`，遵循 `--config-dir` / `CCCT_CONFIG_DIR` / `CLAUDE_CONFIG_DIR`）。
- 不自动执行任何外部进程；仅 CLI 可选的 `--open` 调起浏览器。
- 所有写入动作可经备份回滚；`--home` / `--project` 可指向隔离目录用于测试。

## 方案比较与选择

| 方案 | 说明 | 取舍 |
| --- | --- | --- |
| A. Electron / Tauri 桌面应用 | 原生文件访问、系统托盘 | 引入重型工具链与网络依赖，跨平台打包成本高，不便测试与脚本化 |
| B. 本地 Web 控制台 + Node 后端 + CLI（**选用**） | 浏览器访问 `127.0.0.1`，后端直接操作本地文件；同一套核心逻辑复用于 CLI | 需要启动本地进程；用零依赖 Node 与原生前端规避构建复杂度，同时获得最好可视化体验与可测试性 |
| C. 纯 TUI（终端界面） | 贴近 Claude Code 交互习惯 | 复杂表单、Diff、方案卡片、拖拽导入等可视化能力受限，学习成本仍高 |

选择 B：用户明确要求「可视化修改、配置预览、多套方案管理」，Web 控制台最合适；CLI 复用核心模块满足自动化。

## 架构

```
bin/ccct.js → lib/cli.js ─┐
                          ├→ lib/workspace.js（文件、方案、备份、历史、应用、回滚）
server.js → lib/http-server.js → lib/api.js ─┘
        └→ public/（原生 ES Modules SPA）

lib/validate.js ← catalog/settings.json + catalog/schemas/*.json
    ├─ permissions.js / hooks.js / mcp.js / keybindings.js / schema-validator.js
lib/resolver.js（生效配置合并 + 来源追溯 + 严格收紧例外）
lib/transfer.js（导入识别 / 合并 / 导出）
scripts/build-catalog.mjs（从官方 llms-full.txt 与官方 JSON Schema 生成 catalog/）
```

### 数据模型

- **Catalog**（构建产物，只读）：`settings.json`（262 键）、`env-vars.json`（439 项）、`hooks.json`（35 事件 + matcher 元数据）、`tools.json`、`keybindings.json`（上下文、动作）、`mcp-fields.json`、`templates.json`。
- **Profile（方案）**：`{ id, name, description, tags[], settings, createdAt, updatedAt, applied: { [scope]: { at, backupId, historyId, hash } }, templateId? }`；`settings` 是一份 `settings.json` 形态的配置（可包含仅 `~/.claude.json` 可用的全局配置键）。
- **布局**：
  - 用户：`<configDir>/settings.json`
  - 共享项目：`<project>/.claude/settings.json`
  - 项目本地：`<project>/.claude/settings.local.json`
  - 全局配置：`<globalConfigFile>`（`~/.claude.json`；设置 `CLAUDE_CONFIG_DIR` 时为 `<configDir>/.claude.json`）
  - 托管（只读）：Linux `/etc/claude-code/managed-settings.json` + `managed-settings.d/*.json`；macOS `/Library/Application Support/ClaudeCode/…`；Windows `C:\Program Files\ClaudeCode\…`（可用 `--managed-dir` 覆盖便于测试）
  - MCP：项目 `.mcp.json`；用户 `<globalConfigFile>.mcpServers`；本地 `<globalConfigFile>.projects[project].mcpServers`
  - 键位：`<configDir>/keybindings.json`
- **方案库**：`<configDir>/ccct/profiles.json`；**备份**：`<configDir>/ccct/backups/<id>/`；**历史**：`<configDir>/ccct/history.json`。

### 应用与作用域语义

- `user` / `project` / `local`：以方案 `settings` 整体替换目标 `settings.json`（写前备份，预览展示差异）。不适用于该作用域的键在校验中给出 `SCOPE_NOT_ALLOWED` 警告并在预览中列出；不会被静默删除。
- `global`：仅提取作用域为 `Global config` 的顶层键，合并进 `<globalConfigFile>`，保留账号、项目、MCP 等其它字段；其余键列为「已忽略」。没有任何全局键时报错。
- 应用被校验错误阻止（`ok=false`）；警告不阻止，但需在预览中可见。

### 生效配置解析（Resolver）

- 层级低→高：用户 → 共享项目 → 项目本地 → 托管；预览可把当前方案放入所选目标作用域层替代该层磁盘内容。
- 默认：对象递归合并；数组去重合并（高优先级在前）；标量由最高层决定；逐叶子记录来源与贡献层。
- 特殊规则：`fallbackModel` / `modelPicker` 整体替换（`modelPicker` 忽略项目/本地）；`availableModels` 托管定义时以托管为准，否则数组合并；`modelSettings` 按模型递归合并；`maxEffortLevel` 取最低上限。
- 安全收紧例外（文档表格）：`disableClaudeAiConnectors`、`disableRemoteControl`、`isolatePeerMachines`、`permissions.blockReads/blockWritesOutsideWorkingDirectories` 任一作用域 `true` 生效；`enableArtifact:false` / `disableArtifact:true` 任一作用域生效；`permissions.denyInsteadOfPrompting`、`autoMode.classifyAllShell` 的 `true` 仅在用户/托管（及等价的 `--settings` 层）生效；`remoteControlAtStartup:false` 来自项目/本地时覆盖托管 `true`；`crossSessionInbound` 项目/本地更严格值优先；`useAutoModeDuringPlan`、`syncClaudeAiSkills/Plugins` 的 `false` 不来自共享项目；`maxEffortLevel` 取最低。
- 全局配置键单独从 `<globalConfigFile>` 读取展示。

### 校验

- 统一结果：`{ ok, errors, warnings, infos, byPath, stats }`，问题含 `severity/code/path/message/hint/docUrl`。
- 来源：Catalog 元数据（类型、枚举、范围、作用域）+ 官方 JSON Schema（结构化深校验，`additionalProperties` 类问题降级为警告以兼容更新文档键）+ 专用校验器（权限规则、Hooks、env、statusLine、MCP、键位）+ 跨项检查（默认模式冲突、项目/本地忽略的 telemetry 变量、`effortLevel` 超过上限等）。

### 导入 / 导出

- 自动识别：CCCT 方案包、单方案、`settings.json`、`.mcp.json`、`keybindings.json`、全局配置。
- 导入设置：新建方案 / 合并到当前方案（对象深合并、数组并集）/ 替换当前方案；导入 `.mcp.json`、键位文件可直接写入对应文件（同样备份）。
- 导出：当前方案、全部方案包、生效配置、指定作用域当前文件。

### API（JSON）

`GET /api/health`、`GET /api/bootstrap`、`GET /api/catalog`；
`POST /api/validate`、`POST /api/effective`、`POST /api/preview`、`POST /api/apply`、`GET /api/history`、`POST /api/rollback`；
`GET/POST/PATCH/DELETE /api/profiles…`（含 `activate`、`duplicate`、`from-scope`）；
`POST /api/import`、`GET /api/export/profile/:id|bundle|effective|scope/:scope`；
`GET/PUT /api/mcp`、`GET/PUT /api/keybindings`。

### CLI

`ccct [serve] [--port --host --home --project --config-dir --open --no-open]`；
`ccct profiles list|use|create|duplicate|delete`；`ccct validate [--scope] [--profile] [--json]`；
`ccct preview [--scope] [--profile]`；`ccct apply [--scope] [--profile] --yes|--dry-run`；
`ccct import <file> [--name --mode --scope]`；`ccct export [--profile|--bundle|--effective] [-o]`；
`ccct rollback [id]`。

## 前端设计方向

**概念：配置信号台（Signal Bench）**。把配置层级画成信号路由，把校验画成信号灯，把键名当作仪表读数。拒绝 SaaS 卡片堆与暖米色 + 衬线 + 陶土橘的默认 AI 风格。

- **色彩（冷调工程蓝图纸）**：底 `#e8edf0` 带细网格；纸面 `#f7f9fa`；墨 `#101c27`；主信号钴蓝 `#2446d8`；次信号铜橙 `#d95f2b`；通过松绿 `#0c7a5b`；告警琥珀 `#a86400`；错误 `#c22f3f`；分隔线 `#c3ced6`。深色主题：底 `#0b1620`、面 `#112231`、墨 `#e7eef5`、主信号 `#8198ff`。
- **字体**：自托管 `Bricolage Grotesque`（标题，字形有棱角）与 `Instrument Sans`（正文 UI），`JetBrains Mono`（键名、代码、数值）；中文回退系统中文字体。
- **布局**：左侧 232px 深墨蓝「仪表脊柱」导航（常驻，底部作用域与主题切换）；顶部状态条含当前方案切换、校验信号灯、导入/导出、应用按钮。主区采用 1px 墨线分隔的「图纸面板」，直角小圆角（4px）、无投影卡片；选中项用钴蓝刻度条与箭头缺口。概览首屏是作用域堆叠 → 生效配置的信号路由图，而非大数字卡片。
- **页面**：总览、配置项（目录 + 详情编辑器）、权限、Hooks、MCP 服务、环境变量、键位、方案、预览与应用。
- **交互**：`/` 或 `⌘K` 命令面板；未保存自动保存并显示状态；所有危险操作二次确认；键盘焦点可见；`prefers-reduced-motion` 尊重。

## 测试策略

- `node --test`：catalog 完整性与结构、校验器正反例、解析器优先级/合并/安全例外、方案存储、应用/备份/回滚、导入导出、HTTP API（含 Origin 与路径穿越防护）、CLI。
- 浏览器端使用 Playwright（本机 Chromium）做冒烟与截图审查：加载、编辑、切换方案、校验、预览、应用、回滚、MCP/键位保存、导入导出。
- 所有写入测试在临时 `home`/`project` 目录运行，不触碰真实用户配置。

## 待建设者决定（实现中已定）

- 数组合并顺序：高优先级来源在前，按深度相等去重。
- 全局配置应用只合并不替换，其余作用域整体替换。
- 托管策略只读，不提供写入入口。
- 方案 `settings` 可含全局键；应用时按目标作用域语义处理并提示。

## 实现结果（交付时补充）

- 全部功能已按本设计落地：262 个配置键、461 个环境变量、35 个 Hook 事件、55 个工具、28 个键位上下文与 157 个动作均进入目录；权限 / Hooks / MCP / 环境变量 / 键位 / 配置项 / 方案 / 预览与应用九个页面可用。
- 后端 81 个 `node:test` 用例通过；浏览器冒烟 24 项检查在本地 Chromium 通过（`scripts/browser-smoke.mjs`），另有探索阶段覆盖更细的交互流程验证（目录各控件、导入各类型、应用弹窗、Toast 撤销、历史回滚、移动端布局、深色主题）。
- 后续桌面客户端改造见 `2026-12-16-ccct-desktop-design.md`；改造后 `npm test` 为 90 个用例，另加 38 项 Electron 桌面端 E2E 检查。
- 新增两个专用校验端点 `/api/validate-mcp` 与 `/api/validate-keybindings` 供 MCP / 键位页面实时校验。
- 预览「生效配置」在全局作用域（`~/.claude.json`）下不模拟 settings 草稿层，仅展示磁盘现有合并结果；落盘差异仍正常按全局合并语义预览。
- 文档示例全部通过校验（258 个带示例键零错误、零非作用域警告），并加入回归测试防止目录 / 校验回退。
