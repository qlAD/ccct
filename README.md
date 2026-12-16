# CCCT — Claude Code Configure Tool

把 Claude Code 分散在多个 JSON 文件、数百个配置键与环境变量里的配置，收拢成一个**本地、离线可用、可回滚**的桌面配置工作台：浏览、可视化编辑、实时校验、方案管理、导入导出、生效来源预览，以及带备份与历史的一键应用。

- **架构对齐 cc-switch**：Tauri 2 · Rust 后端 · React 18 · TypeScript · Vite · TailwindCSS · TanStack Query · SQLite（rusqlite bundled）。
- **分层清晰**：Tauri Commands（薄参数转发）→ Services（方案、工作区、导入导出、校验）→ DAO → SQLite；所有 live config 通过原子写入器落盘。
- **完整目录**：基于官方文档生成的 262 个 `settings.json` 配置键（17 个主题）、461 个环境变量（含标准 OpenTelemetry 变量）、35 个 Hook 事件、55 个内置工具、28 个键位上下文与 157 个键位动作、5 套内置方案模板。
- **不只读文档**：内置官方 JSON Schema 子集校验器，并提供权限规则、Hooks、MCP、环境变量、键位的专用可视化编辑器。
- **安全写入与隔离**：Tauri 2 capabilities 只开放必要权限 + CSP + 无 Node 暴露给页面；写前备份进 SQLite、同目录临时文件 + `fsync` + `rename` 原子替换（`0600`）、历史记录、可撤销回滚；不执行任何用户配置里的命令，也不连接 MCP 服务器。

> 当前目录中的 `.claude/` 等占位文件属于运行环境，不是 CCCT 的一部分；CCCT 的代码位于 `src/`、`src-tauri/`、`catalog/`、`public/`、`scripts/`、`tests/`、`docs/`。

---

## 快速开始

### 环境要求

- **Node.js ≥ 22.12**（前端构建与测试）
- **Rust stable**（Tauri 2 后端；首次编译会下载并编译 Rust crates 与 bundled SQLite）
- **Tauri 2 系统依赖**（Linux，Debian/Ubuntu 示例）：

```bash
sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file \
  libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev
```

macOS 需要 Xcode Command Line Tools；Windows 需要 WebView2 与 MSVC 工具链。详见 [Tauri 2 prerequisites](https://tauri.app/start/prerequisites/)。

### 安装与运行

```bash
npm install
npm run dev            # Tauri dev：启动 Vite 渲染进程（127.0.0.1:1420）+ Rust 后端窗口
npm run build          # 生产构建：Vite 打包 + Rust release + Tauri bundle（Linux 生成 deb）
```

常用脚本：

| 脚本 | 作用 |
| --- | --- |
| `npm run dev` | `tauri dev` |
| `npm run build` | `tauri build` |
| `npm run dev:renderer` / `build:renderer` | 仅启动 / 构建前端（Vite） |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run test:unit` | Vitest + jsdom（前端单元与集成冒烟） |
| `npm run test:rust` | `cargo test --manifest-path src-tauri/Cargo.toml` |
| `npm test` | `typecheck` + Vitest + Rust 测试 |
| `npm run build:icons` | 从 favicon 几何生成 `src-tauri/icons/*.png`（32 / 128 / 128@2x / 512） |
| `npm run build:catalog` | 从 `llms-full.txt` 重新生成 `catalog/*.json` |

### 启动参数与隔离试用

编译后的二进制（开发构建位于 `src-tauri/target/debug/ccct`，release 位于 `src-tauri/target/release/`）支持以下 CCCT 参数，可指向临时目录做隔离试用，不会触碰真实 Claude Code 配置：

```bash
CCCT_SMOKE_REPORT=/tmp/ccct-ready.json ./src-tauri/target/debug/ccct \
  --home /tmp/play/home \
  --project /tmp/play/repo \
  --config-dir /tmp/play/config \
  --managed-dir /tmp/play/managed \
  --devtools
```

- `--home <dir>`：覆盖用户主目录（默认当前用户 home）。
- `--project <dir>`：指定「当前项目」目录。初始项目优先级：`--project` > 非主目录/非根目录的 cwd > `device-settings.json` 中记录的 `lastProject`（目录仍存在时）> home。
- `--config-dir <dir>`：覆盖 Claude 配置目录（默认 `~/.claude`；`CLAUDE_CONFIG_DIR` 环境变量同样生效）。
- `--managed-dir <dir>`：覆盖托管策略目录（默认按平台解析）。
- `--devtools`：启用 WebView 开发者工具。
- `CCCT_SMOKE_REPORT <path>`：仅用于冒烟测试；前端完成 boot 后写入 `{ ready, at, info }` JSON。

启动后首次使用默认以当前目录为项目；之后记住上次选择的项目（`device-settings.json`）与窗口位置/尺寸（`tauri-plugin-window-state`）。点击顶栏「当前项目」或使用快捷键 `Ctrl/⌘ + Shift + O` 可切换项目目录。应用为单实例运行，再次启动会聚焦已有窗口。

### 无 root / 缺少 WebKitGTK 开发包时的本地构建

若当前机器没有安装 WebKitGTK/GTK 开发包且没有 root 权限，可以把发行版 `.deb` 包解压到本地 sysroot，配合 `scripts/tauri-env.sh` 设置 `PKG_CONFIG_LIBDIR`、`LIBRARY_PATH`、`C_INCLUDE_PATH` 等变量后再运行 `cargo` / `tauri`：

```bash
CCCT_SYSROOT=/path/to/sysroot CCCT_CARGO_HOME=/path/to/cargo-home \
  . scripts/tauri-env.sh
npm run build
```

在无显示服务器的环境运行真实 Tauri 窗口可借助 `xvfb-run`；若 WebKit 辅助进程不在宿主默认路径，可用 `CCCT_TAURI_SHIM` 指向一个 `LD_PRELOAD` 路径重定向 shim（仅用于本机测试环境，正常桌面发行版无需任何 shim 或 sysroot）。

---

## 功能一览

| 需求 | 实现 |
| --- | --- |
| 桌面客户端 | Tauri 2 原生窗口；Rust 后端通过 IPC 暴露 30 个命令；`tauri-plugin-dialog` 系统打开/保存/目录对话框；`tauri-plugin-opener` 打开外部链接与目录（`open_external` 仅允许 `http/https/mailto`）；`tauri-plugin-single-instance` 单实例；`tauri-plugin-window-state` 记忆窗口位置尺寸；不监听任何本地端口 |
| 配置项浏览 | 「配置项」页面：262 个键按 17 个官方主题浏览；按主题、作用域筛选；按键名 / 说明 / 主题 / 详情全文搜索；显示作用域刻度、类型、默认值、示例与官方文档链接 |
| 可视化修改 | 自动匹配控件：开关、枚举下拉、可自定义组合框、数字（含范围校验）、文本 / 多行文本、路径 / URL、字符串列表、键值映射、结构化复合对象（`statusLine`、`spinnerVerbs`、`spinnerTipsOverride`、`voice`、`fileSuggestion`、`worktree`、`autoMode`）与 JSON 编辑器；另有权限、Hooks、MCP、环境变量、键位专用面板 |
| 合法性校验 | 实时（防抖）校验当前方案在目标作用域下的合法性：目录元数据（类型 / 枚举 / 范围 / 作用域）、官方 JSON Schema 深度结构校验、权限规则语法、Hook 事件 / matcher / 处理器限制、环境变量名与作用域忽略规则、跨项冲突（默认模式 / 生效上限）等；Rust 后端在写入前再次强制校验 |
| 配置文件导入导出 | 导入支持自动识别 `settings.json`、全局配置键、CCCT 单方案、CCCT 方案包、`.mcp.json` 与 `keybindings.json`；支持新建方案 / 合并 / 替换；MCP 与键位文件可直接导入并先备份。导出支持当前方案、全部方案包、生效配置、指定作用域的当前文件，可复制或通过系统保存对话框保存 |
| 多套配置方案管理 | 配置方案页面：新建（空白或 5 套内置模板）、从磁盘现有作用域读取、编辑信息、设为当前、复制、删除（最后一套不可删）、单方案导出/导入；顶栏随时切换当前方案 |
| 配置预览 | 「预览与应用」页面：写前逐行 Diff；生效层级与每项来源追溯（含列表合并、整体替换、安全收紧规则、模拟应用后的草稿层）；全局配置单独展示 |
| 一键应用 | 顶栏「应用…」弹窗或预览页「一键应用」：选定作用域 → 查看校验与 Diff → 写入；自动备份、记录历史，Toast 可直接「撤销」；历史列表支持回滚，回滚本身也可再撤销 |
| 保存与历史 | 方案草稿自动防抖保存到 SQLite（顶栏显示保存状态）；每次写入生成备份快照存入 SQLite；历史保留最近 200 条 |

### 目录覆盖详情

| 配置面 | 覆盖内容 | 来源 |
| --- | --- | --- |
| `settings.json` 键 | 全部 262 个键（含嵌套键、12 个仅 `~/.claude.json` 的全局配置键、已弃用/已移除键的标记） | 官方 `settings-reference` |
| 环境变量 | 官方 `env-vars` 表的 439 行 + 文档正文列出的 22 个标准 OpenTelemetry 变量 = 461 项；分组、敏感值遮蔽、项目/本地忽略提示 | 官方 `env-vars` 与 `monitoring-usage` |
| Hooks | 35 个事件、事件分组、matcher 能力与候选值、每个事件允许的处理器类型；`command` / `http` / `mcp_tool` / `prompt` / `agent` 五种处理器字段 | 官方 `hooks` 参考 |
| 权限 | 6 种模式 + 未设置；`allow` / `ask` / `deny` 规则构建器（按工具给出说明符提示）、`additionalDirectories`、越界读写边界、`denyInsteadOfPrompting`、`disableBypassPermissionsMode` | 官方 `permissions` / `tools-reference` |
| MCP | `.mcp.json`（项目共享）、`~/.claude.json` 顶层（用户全局）与 `projects[项目]`（项目本地）；`stdio` / `http` / `sse` / `ws`；命令参数、环境变量、请求头、`headersHelper`、OAuth 预配置、`timeout`、`alwaysLoad` | 官方 `mcp` |
| 键位 | `~/.claude/keybindings.json`：28 个上下文、157 个动作参考（搜索 / 复制 ID）、和弦与特殊键语法说明、解除默认绑定（`null`） | 官方 `keybindings` |
| 其他设置 | `statusLine`、`outputStyle`、`theme`、`env`、插件市场、沙箱、更新通道等均通过「配置项」目录编辑（含结构化编辑器或 JSON 编辑器） | 官方 `settings-reference` |

---

## 界面导览

启动后左侧为导航轨，右侧为内容区，顶栏始终提供：**当前方案切换**、**校验信号灯**、草稿保存状态、**导入 / 导出 / 应用**。顶栏左侧的「当前项目」可点击切换项目目录。

1. **总览**：作用域路由图（托管 › 项目本地 › 共享项目 › 用户）、磁盘各层状态与键数、当前方案卡片、校验信号（可切换目标作用域）、最近写入与主题入口。
2. **配置项**：搜索 / 筛选 + 列表 + 详情编辑器。详情右侧显示作用域阶梯、实时校验问题、类型 / 默认值 / 补充说明与官方示例；按 `/` 聚焦搜索。
3. **权限**：模式卡片、规则构建器与三栏规则板（允许 / 询问 / 拒绝）、目录与边界开关。
4. **Hooks**：左侧生命周期事件列表；右侧按事件生成 matcher 组与处理器表单（仅显示该事件支持的处理器类型），带行内校验与事件 JSON 预览。
5. **MCP 服务**：三种作用域切换的独立文件编辑器，左侧服务器列表、中间表单、右侧实时校验与 JSON 预览；保存到文件前自动校验。
6. **环境变量**：当前方案 `env` 块的可视化列表 + 461 个变量的可搜索目录，支持一键加入、敏感值遮蔽与开关 / 数值输入。
7. **键位**：上下文块与按键行编辑器；右侧校验、语法速查与动作参考。
8. **配置方案**：方案列表与管理操作。
9. **预览与应用**：「落盘差异」与「生效配置与来源」两个标签；下方为写入历史与回滚。

快捷键（窗口内键盘事件，与原桌面菜单命令一致）：

- `Ctrl/⌘ + K`：命令面板（页面、操作、配置项跳转与「切换项目目录…」）
- `Ctrl/⌘ + O`：导入配置
- `Ctrl/⌘ + Shift + E`：导出配置
- `Ctrl/⌘ + Shift + O`：切换项目目录
- `/`：在「配置项」页面聚焦搜索
- `Esc`：关闭弹窗 / 命令面板

界面提供浅色（冷调蓝图纸）与深色主题，跟随系统偏好并可在左下角切换。静态资源（字体、favicon）随应用打包，无运行时网络请求。

---

## 核心概念

### 作用域与优先级

Claude Code 读取四层 `settings.json`，优先级从高到低：

1. **托管策略**（只读）— Linux/WSL `/etc/claude-code/managed-settings.json` 与 `managed-settings.d/*.json`；macOS `/Library/Application Support/ClaudeCode/…`；Windows `C:\Program Files\ClaudeCode\…`
2. **项目本地** — `<project>/.claude/settings.local.json`
3. **共享项目** — `<project>/.claude/settings.json`
4. **用户** — `<configDir>/settings.json`（默认 `~/.claude/settings.json`）

另有只存于 `~/.claude.json` 的 12 个「全局配置」键（如 `autoConnectIde`、`diffTool`、`copyOnSelect`）。

「生效配置与来源」遵循官方合并规则：对象深合并；列表去重合并（高优先级在前）；`fallbackModel` / `modelPicker` 整体替换；`modelPicker` 忽略项目/本地；`availableModels` 在托管定义时以托管为准；并按文档实现安全收紧例外（如 `disableRemoteControl`、`blockReadsOutsideWorkingDirectories` 的 `true` 任何作用域生效；`remoteControlAtStartup: false` 由项目/本地覆盖托管；`crossSessionInbound` 更严格值优先；`maxEffortLevel` 取最低上限等）。

### 方案（Profile）

一套方案是一份 `settings.json` 形态的配置草稿，保存在 SQLite 的 `profiles` 表中：

- 首次启动会生成 5 套内置模板：**均衡开发、安全加固、高效编码、团队协作、极简省流**（`catalog/templates.json`）。
- 若已有用户 `settings.json` 且其中有内容，还会把它读取为「当前用户配置」并设为当前方案（不会修改原文件）。
- 切换「当前方案」只切换正在编辑的草稿，不会写入任何 Claude 配置文件；真正写盘只通过「应用」或直接文件保存（MCP / 键位）。
- 草稿修改通过 `WorkspaceContext` 防抖保存到 SQLite，顶栏实时显示「草稿保存中… / 草稿已保存 / 草稿保存失败」。

### 应用语义

| 目标作用域 | 写入文件 | 行为 |
| --- | --- | --- |
| `user` | `<configDir>/settings.json` | 用方案 `settings` 整体替换；写前备份 |
| `project` | `<project>/.claude/settings.json` | 同上 |
| `local` | `<project>/.claude/settings.local.json` | 同上 |
| `global` | `~/.claude.json` | **只合并**方案中的全局配置键，保留账号、项目、MCP 等其他字段；忽略其余键并列在预览中 |

- 校验存在 `error` 时阻止写入；`warning` 不阻止，但会在预览、详情与校验结果中显示。后端在预览与真正写入前都会重新校验。
- 目标文件已损坏（非法 JSON）时：`settings.json` 可直接预览并替换（原文件会完整备份）；`~/.claude.json` 为安全起见拒绝写入并提示先修复。
- 文件是符号链接时（dotfiles 管理），写入其指向的真实文件并保留链接。
- 写入使用同目录临时文件 + `fsync` + `rename` 原子替换；新文件权限 `0600`（已有文件保留原权限）。

### 备份、历史与回滚

应用、保存 MCP、保存键位、回滚前都会创建备份快照并记录历史：

- 备份内容（原始字节 base64、是否存在、权限位）与历史条目都存入 SQLite（`backups.files_json`、`history.data_json`），不再使用独立的 `backups/<id>/` 目录。
- 回滚会先把「当前状态」再备份一次，因此回滚本身也可以撤销。
- `~/.claude.json` 的合并写入同样先备份完整文件。
- 历史保留最近 200 条；备份快照不会自动清理，SQLite 会随写入次数增长。
- 方案库、历史与备份均为本地明文数据（数据库与设备设置文件权限 `0600`），可能包含 `env` 中的密钥或旧配置内容；请妥善保管 `<configDir>/ccct/`。

### 数据存储与旧版迁移

```
<configDir>/ccct/
  ccct.db               # SQLite（WAL 模式，权限 0600）：方案、历史、备份、meta
  ccct.db-wal / -shm
  device-settings.json  # 设备级设置（lastProject，权限 0600，原子写）
```

SQLite 表结构（`PRAGMA user_version = 1`）：

- `meta(key, value)`：`schema_version`、`active_profile_id`
- `profiles(id, name, description, tags_json, settings_json, applied_json, template_id, created_at, updated_at)`
- `history(id, created_at, backup_id, data_json)`
- `backups(id, created_at, files_json)`

首次启动且 `profiles` 表为空时按以下顺序初始化：

1. 若 `<configDir>/ccct/profiles.json`（旧版 CCCT 数据）存在且有效，则把方案、`history.json` 与 `backups/<id>/meta.json` 引用迁移进 SQLite；原 JSON 文件保留不删。损坏的 `profiles.json` 会复制为 `profiles.json.corrupt-<毫秒时间戳>`，随后按新库播种模板。
2. 否则播种 5 套内置模板；若用户 `settings.json` 存在且非空，则额外生成「当前用户配置」方案并设为当前。

---

## 校验引擎

前端实时校验、MCP / 键位面板校验、保存 / 应用前强制校验全部由 Rust `validation` 模块实现（与前端通过 Tauri IPC 共享同一套规则）：

1. **目录元数据**：校验每个文档化键的类型、枚举、整数性、最小/最大（含开区间）、列表项、映射值、复合对象字段与必填项、未知字段、未知顶层键、作用域不适用提示。
2. **官方 JSON Schema 子集校验器**：支持 `$ref`、`anyOf` / `oneOf` / `not` / `allOf`、`type`、`enum`、`const`、数值范围、`pattern`、`required`、`properties`、`patternProperties`、`additionalProperties`、`uniqueItems`，补充复杂嵌套结构（`sandbox` 全量、`extraKnownMarketplaces`、`pluginConfigs`、`sshConfigs` 等）。对文档领先于 Schema 的情况做了兼容豁免（如 `sandbox.credentials.files[].mode: "mask"`、`extract` / `onExtractNoMatch` / `decode` / `maskClaims` / `maskDuplicates` / `injectHosts` 等）；Schema 的 `additionalProperties` 问题降级为警告；回归测试逐一校验全部有官方示例的配置键（≥ 250 个示例），必须零错误、零意外警告。
3. **专用校验**：
   - 权限规则：`Tool` / `Tool(content)` 语法、括号闭合、MCP 规则不得带括号、allow 通配符限制、未知工具警告、重复规则警告；
   - Hooks：未知事件、matcher 正则、事件不支持的处理器类型、各处理器必填字段与字段类型、非法 `if` 权限规则、`if` 用在非工具事件上的警告、`onFailure` 取值；
   - 环境变量：名称格式、值必须为字符串、数值/开关提示、项目/本地作用域忽略的变量（含遥测「关闭值」例外）；
   - MCP：四种传输的必填字段与互斥字段、URL 协议、`timeout` 正整数、OAuth 字段、环境变量展开语法、未知字段提示；
   - 键位：上下文、和弦与按键语法、修饰键组合、`command:` 动作、`null` 解绑、重复绑定警告；
   - 跨项检查：项目/本地设置中的 `auto/bypassPermissions`、冲突的禁用开关、`effortLevel` 超过 `maxEffortLevel`。
4. **调用入口**：`validate_settings`、`validate_mcp`、`validate_keybindings` 命令；`apply_profile`、`mcp_save`、`keybindings_save` 在写入前强制校验，校验失败返回 `422 VALIDATION_FAILED` 与结构化问题列表。

---

## 目录结构

```
package.json / vite.config.ts / vitest.config.ts / tsconfig.json
tailwind.config.cjs / postcss.config.cjs / index.html
src/                              React 18 + TypeScript 前端
  main.tsx / App.tsx              入口与工作台外壳（导航轨、顶栏、弹窗编排）
  components/
    overview/ settings/ permissions/ hooks/ mcp/ env/ keybindings/ schemes/ preview/
    modals/ (ApplyModal + ValidationModal, ImportModal, ExportModal)
    CommandPalette.tsx
    ui/ (Icon, Modal, IssueList, DiffView, JsonEditor, HistoryRow)
  contexts/                        WorkspaceContext（草稿/保存队列/校验/主题）、UIContext（Toast/Confirm）、ModalsContext
  lib/api/                         Tauri invoke 域封装：catalog, profiles, validation, apply, transfer, files, system, client
  lib/query/client.ts              TanStack Query client 与 queryKeys
  lib/utils.ts                     路径/路由/JSON 高亮/剪贴板等纯工具
  types/index.ts                   前后端共享数据模型类型
  styles.css                       原「配置信号台」设计系统样式 + Tailwind 指令
src-tauri/                        Tauri 2 + Rust 后端
  Cargo.toml / build.rs / tauri.conf.json / capabilities/default.json / icons/
  src/
    lib.rs / main.rs               应用装配、插件注册、30 个命令注册
    commands/                      catalog, profiles, validation, apply, transfer, files, system
    services/                      workspace.rs, profile_service.rs, transfer_service.rs
    database/                      schema.rs, legacy.rs, dao/{meta,profiles,history,backups}.rs
    validation/                    settings.rs + schema.rs + permissions.rs + env_rules.rs + hooks.rs + mcp.rs + keybindings.rs
    resolver.rs / diff.rs / catalog.rs / fsutil.rs / paths.rs / state.rs / models.rs / error.rs
  tests/                           Rust 集成测试（validation, resolver_diff, workspace, transfer, state）
catalog/                          官方文档生成的目录与模板（构建期 include_str! 进二进制）
  settings.json (262 键/17 主题)、env-vars.json (461)、hooks.json (35)、tools.json (55)
  keybindings.json (28 上下文/157 动作)、mcp-fields.json、templates.json (5 套模板)
  meta.json、schemas/claude-code-settings.schema.json、schemas/claude-code-keybindings.schema.json
public/                           fonts/ 与 favicon.svg（Vite 拷贝进 dist）
scripts/                          build-catalog.mjs、build-icons.mjs、tauri-env.sh
tests/                            Vitest 前端测试（API 错误归一化、工具函数、UI 组件、弹窗、App 集成冒烟）
docs/superpowers/                 设计文档与实施计划
dist/                             Vite 构建产物（由 tauri 构建嵌入二进制）
```

### 后端命令清单（Tauri IPC）

- 目录与工作区：`catalog_get`、`bootstrap_get`、`get_desktop_info`、`choose_project`、`open_config_dir`、`open_external`、`frontend_ready`
- 方案：`profile_get`、`profile_create`、`profile_update`、`profile_delete`、`profile_activate`、`profile_duplicate`、`profile_from_scope`
- 校验：`validate_settings`、`validate_mcp`、`validate_keybindings`
- 生效 / 预览 / 应用：`effective_config`、`preview_apply`、`apply_profile`、`history_list`、`rollback_apply`
- 导入导出：`import_config`、`export_content`、`choose_import_file`、`save_export_file`
- 直接文件：`mcp_read`、`mcp_save`、`keybindings_read`、`keybindings_save`

---

## 测试

```bash
npm test              # typecheck + Vitest 前端测试 + Rust 测试（cargo test）
npm run typecheck     # TypeScript 严格模式类型检查
npm run test:unit     # Vitest + jsdom
npm run test:rust     # Rust 集成测试（临时目录隔离，不触碰真实配置）
```

测试覆盖要点：

- **目录完整性**：262 键 / 17 主题 / 461 环境变量 / 35 事件 / 处理器限制 / 28 上下文 / 157 动作；以及**全部文档示例零错误零意外警告**回归。
- **校验**：类型、枚举、边界、作用域、未知键、权限规则、Hooks、环境变量、MCP 四种传输、键位语法 / 动作 / 上下文、跨项冲突、文档领先 Schema 豁免。
- **解析器与 Diff**：层级覆盖、深合并、列表合并顺序、替换语义、`modelPicker` 忽略项目/本地、全部文档列出的安全收紧例外；对象 diff 与 LCS 行 diff。
- **工作区**：SQLite 初始化与播种、方案 CRUD、预览不改盘、原子写 `0600`、备份内容、历史、回滚（含删除新建文件）、`.claude.json` 字段保留、损坏文件处理、符号链接、MCP/键位保存与校验拒绝。
- **导入导出**：自动识别（settings / global / profile / bundle / mcp / keybindings）、合并语义、方案包往返、MCP/键位文件导入与回滚。
- **状态与迁移**：CLI 参数解析、初始项目优先级、项目切换与 `device-settings.json` 持久化、legacy `profiles.json` / `history.json` / `backups/` 迁移、损坏迁移容错。
- **前端**：API 错误归一化（Tauri 字符串 / 对象错误）、JSON 工具函数、高亮与截断、路由辅助、Icon / IssueList / ValidationSummary / DiffView / HistoryRow / JsonEditor / Modal 行为、ImportModal 自动识别与导入、ExportModal 导出与保存、App 外壳 9 个路由与全部弹窗 / 命令面板 / 主题切换的 jsdom 集成冒烟。
- **桌面运行时冒烟**：`npx tauri build --debug --no-bundle` 构建真实二进制，在 Xvfb 下启动并设置 `CCCT_SMOKE_REPORT`，验证前端完成 boot、IPC `frontend_ready`、catalog（262 键）与 bootstrap（方案、当前项目）加载，以及 SQLite 与 `device-settings.json` 的创建。

---

## 数据来源与重新生成目录

`catalog/` 是构建产物，已随仓库提交，运行时不联网；目录 JSON 通过 `include_str!` 在编译期嵌入 Rust 二进制。文档基线：

- 官方文档：<https://code.claude.com/docs/llms-full.txt>（抓取日期 2026-12-16）
- 官方 JSON Schema：`https://json.schemastore.org/claude-code-settings.json` 与 `https://www.schemastore.org/claude-code-keybindings.json`

更新文档后重新生成（需要自行下载最新的 `llms-full.txt`）：

```bash
curl -sSL https://code.claude.com/docs/llms-full.txt -o /tmp/llms-full.txt
node scripts/build-catalog.mjs /tmp/llms-full.txt
npm test              # 前端 + Rust 测试（catalog 变化会触发 Rust 重新编译）
```

`scripts/build-catalog.mjs` 负责解析 `settings-reference`、`env-vars`、`hooks`、`tools-reference`、`keybindings` 各章节，叠加 Schema 推导控件类型与枚举，并输出 `catalog/*.json`。解析时的少量人工校正（例如文档比 Schema 新增的枚举与类型）集中在脚本的 `KEY_OVERRIDES` 与 `COMPOSITE` 中；`catalog/templates.json` 为内置方案模板静态文件。

---

## 边界与说明

- **运行要求**：Linux 需要 WebKitGTK 4.1（`libwebkit2gtk-4.1` 及 GTK 等运行时库，通常桌面发行版已带）；Windows 使用 WebView2；macOS 使用系统 WKWebView。源码构建需要 Rust 工具链与 Node.js ≥ 22.12；开发套件与 Tauri 2 官方前置依赖一致。
- **无独立 CLI 与 Web 控制台**：CCCT 2.0 已移除旧版 Node CLI、HTTP 服务与原生 JS 页面，配置能力全部集中在桌面客户端与 Rust 核心库。
- **只读托管策略**：CCCT 读取系统托管设置并参与生效计算与校验，但不提供写入入口，也不模拟 MDM / claude.ai 服务端策略下发。
- **不执行、不联网**：不会运行 Hooks、状态栏脚本、`apiKeyHelper` 或 MCP 服务器；不调用任何 Claude 模型或外部服务；`open_external` 仅允许 `http/https/mailto`。
- **Markdown 类配置不在编辑范围**：`CLAUDE.md`、`.claude/rules/*.md`、`skills/*/SKILL.md`、`agents/*.md`、`output-styles/*.md`、`workflows/*.js` 的内容编辑不由 CCCT 代管；这些能力对应的开关与设置（如 `outputStyle`、`autoMemoryEnabled`、`skillOverrides`、插件市场等）均可在目录与专用面板中管理。
- **部分表单是 JSON 编辑器的兜底**：对于结构复杂或很少改动的键（如 `extraKnownMarketplaces`、`strictKnownMarketplaces`、`pluginConfigs`、`sandbox` 深层子项），提供带实时解析与校验的 JSON 编辑器，而不是为每个深层子字段单独建模。
- **官方 Schema 可能滞后于文档**：校验引擎优先信任文档目录；所有官方示例均通过回归测试，Schema 额外字段问题只降级为警告。
- **备份不会自动清理**：`backups` 表随写入次数增长；历史仅保留最近 200 条，可按需备份或清理 `<configDir>/ccct/ccct.db`。
- **旧版数据迁移**：首次启动自动迁移旧版 `profiles.json` / `history.json` / `backups/`，原文件保留不删；迁移后以 SQLite 为唯一事实来源。迁移前请自行备份 `<configDir>/ccct/`。
- **`CLAUDE_CONFIG_DIR` 与 `--config-dir`**：影响所有配置文件的读取与写入位置，以及 `<configDir>/ccct/` 数据目录。
- **设备级设置**：`device-settings.json` 只保存 `version` 与 `lastProject`，不含任何配置内容或密钥。
- **安全模型**：Tauri capabilities 仅允许 `core:default`、`dialog:default`、`opener:default`；CSP 限制脚本/样式/连接来源；页面不暴露 Node 或任意文件系统 API；导入文件上限 8 MiB，导出文件 `0600`。
- 字体（Bricolage Grotesque、Instrument Sans、JetBrains Mono）随仓库自托管，中文回退到系统中文字体，无运行时网络请求。
