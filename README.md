# Claude Code Configure Tool

简体中文 | [English](README.en.md)

[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)

本地桌面应用，用于可视化管理本机 Claude Code 配置，并在打开后的「概览」首屏查看本机 Token 热力图与用量统计。配置目录、校验规则和界面随包提供，无需 API 密钥；除用户在托盘菜单主动点击「检查更新…」外不联网。程序是独立的第三方工具。

![常用设置与实时预览](docs/preview.png)

基于 **Tauri 2 + Rust + React 19 + Vite**：Rust 后端直接读写 15 个配置作用域，方案、备份与用量缓存保存在 SQLite（`~/.ccct/ccct.db`）；桌面窗口通过 Tauri IPC 调用后端，不监听任何本地端口，也不再需要浏览器或 Node 服务。

## 开始使用

### 环境要求

- **Node.js 22.13+**（仅构建前端与运行 JS 测试需要）
- **Rust stable** 与 Tauri 2 前置依赖：
  - Linux（Debian/Ubuntu 示例）：`sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev`
  - macOS：Xcode Command Line Tools
  - Windows：WebView2 + MSVC 工具链

开发与构建：

```bash
npm install
npm run dev            # 启动 Vite 渲染进程（127.0.0.1:1420）与 Tauri 开发窗口
npm run build          # 生产构建：Vite 打包 + Rust release + 安装包（Linux 生成 deb）
npm run build:renderer # 仅构建前端到 dist/
```

`npm run build` 的产物位于 `src-tauri/target/release/bundle/`（例如 `deb/CCCT_2.1.1_amd64.deb`）；开发构建二进制位于 `src-tauri/target/debug/ccct`。macOS / Windows 需在对应平台安装 Tauri 2 依赖后构建。

### 启动参数与隔离试用

```bash
./src-tauri/target/debug/ccct \
  --project /path/to/project \
  --home /tmp/ccct-home \
  --devtools
```

- `--project <目录>`：指定项目根目录。
- `--home <目录>`：使用模拟用户目录（`<home>/.claude`、`<home>/.claude.json`、`<home>/.ccct`、`<home>/ClaudeCode`），不触碰真实用户配置，适合试用与测试。
- `--devtools`：打开 WebView 开发者工具。
- 环境变量 `CLAUDE_CONFIG_DIR`：未指定 `--home` 时覆盖用户配置目录（同时改变 `.claude.json` 位置）；`--home` 模式下忽略该变量。
- `CCCT_SMOKE_REPORT <文件>`：仅用于自动化冒烟测试，首屏状态加载完成后写入就绪报告。

项目目录选择优先级：`--project` > 上次在界面中选择的项目（`<home>/.ccct/device-settings.json` 的 `lastProject`，仍存在时）> 非根目录且非主目录的当前工作目录 > 用户主目录。运行中可点击顶栏文件路径打开「配置文件位置」弹窗，再点击「切换项目目录…」，或按 `Ctrl/⌘+Shift+O` 选择新的项目根目录；切换后状态与草稿会重新载入。

应用常驻系统托盘：首次关闭主窗口时会弹出对话框，让你选择「最小化到托盘」或「退出应用」，选择会被记住并写入 `<home>/.ccct/device-settings.json` 的 `closeBehavior`，之后按该方式处理关闭；可随时在托盘菜单的「关闭按钮行为…」中更改。最小化到托盘后，点击托盘图标（Windows/macOS）或托盘菜单的「显示主窗口」可恢复窗口，托盘菜单的「退出 CCCT」随时结束进程。托盘菜单的「检查更新…」仅在发布构建配置了更新公钥与更新清单后可用，且必须由用户主动点击才会访问 GitHub Releases 并校验更新签名。Linux 托盘依赖 `libayatana-appindicator3` 运行库；若托盘创建失败，不弹出提示，关闭窗口仍按原行为退出。应用单实例运行，再次启动会聚焦已有窗口（包括从托盘恢复）；窗口位置与尺寸由系统自动记忆。

### 命令行模式（headless / CI）

除桌面窗口外，`ccct` 还提供只读的无界面命令，适合 SSH、CI 与排错；这些命令不会写入配置、数据库或设备设置：

```bash
ccct --version                  # 显示版本
ccct --help                     # 查看全部选项
ccct --list-scopes [--json]     # 列出 15 个作用域、路径、读写与存在状态
ccct --check [--json]           # 只读校验当前配置；有错误退出码 1，仅警告为 0
ccct --doctor [--json]          # 检查项目/配置/策略/数据目录、数据库与作用域读取状态；异常退出码 1
ccct --check --project /path/to/repo --home /tmp/ccct-home --json
```

- `--list-scopes`、`--check`、`--doctor` 支持 `--home` / `--project` 隔离与 `--json` 机器可读输出（JSON 错误包含 `ok: false` 与 `error`）。
- `--check` 复用与界面相同的校验规则；`--doctor` 在项目目录与用户配置目录重合或作用域读取失败时退出码为 1。
- 命令行模式不会启动 GUI；不带这些选项时仍按桌面应用启动。`--version`、`--help` 不需要解析项目目录。

### 无 root / 缺少 WebKitGTK 开发包时的本地构建

若当前机器没有安装 WebKitGTK/GTK 开发包且没有 root 权限，可将发行版 `.deb` 解压到本地 sysroot，再通过脚本设置 `PKG_CONFIG_LIBDIR`、`LIBRARY_PATH`、`C_INCLUDE_PATH` 等变量：

```bash
CCCT_SYSROOT=/path/to/sysroot CCCT_CARGO_HOME=/path/to/cargo-home . scripts/tauri-env.sh
npm run build
```

无显示服务器环境可用 `xvfb-run` 运行二进制；若 WebKit 辅助进程路径不在宿主默认位置，可用 `CCCT_TAURI_SHIM` 指定测试用路径重定向 `LD_PRELOAD`（仅本机测试环境，正常桌面发行版不需要）。

## 第一次修改

1. 顶栏选择作用域。点击路径可核对文件绝对位置。没有用户级配置时，页面会预填一份含 Sonnet、高推理强度、中文回复等 7 个选项的「入门方案」。它是一份示例草稿，打开工具不会创建配置文件。可从「方案管理」新建空白配置。
2. 用左侧分类，或点击侧栏「搜索设置」按钮（也可按 `Ctrl/⌘+K` 或 `/`）打开命令面板，搜索功能页、设置项、环境变量与参考中心内容，用方向键选择、Enter 跳转；选中设置项会打开「全部设置」并按关键字过滤。「全部设置」可按当前范围、已配置、未配置、仅参考和所有范围筛选，并按分类过滤；列表只显示安全的摘要（开启/关闭、数量、枚举值或模型别名，任意字符串一律显示「已配置」而不回显凭据、命令或路径），点击编辑后再展开具体表单。适用于其他作用域的条目显示为「仅参考」并说明原因与跳转按钮。点击字段名查看默认值、适用范围、示例和官方文档。移除一项设置会先确认（含子项时提示「同时移除所有子项？」），移除后可恢复继承行为。
3. 通过表单或 JSON 编辑同一份草稿。右侧显示当前文件的预览、校验和变更。展开后可对比磁盘版本，或查看各设置文件合并后的模拟结果。切换范围时，当前标签页保留各自的草稿。
4. `Ctrl/⌘+S` 将当前范围保存为本地方案。在「方案管理」里可载入、复制、重命名或删除。导入 JSON 时可替换或合并草稿，合并保留其他字段，数组整体替换。导出时可选择隐藏敏感值，并通过系统保存对话框保存文件。**若要完整迁移，取消脱敏并妥善保存文件。**
5. 点击「应用配置」写入当前范围。遇到导入方案、删除、命令或项目级修改等情况，先核对差异再确认。错误会阻止写入（前端即时校验，Rust 后端在写入前再次强制校验），警告需要人工核对。若外部程序更改了文件，本次写入会被拒绝。可以先保存方案，再点标题下方的回转箭头重读磁盘。
6. 「备份记录」可恢复旧版本，也可撤回第一次文件创建。恢复前会再做一次备份。部分修改需新开会话，在 Claude Code 中运行 `/status` 可检查设置来源，`claude doctor` 可检查未加载项。

其他桌面交互：文档等外部链接在系统默认浏览器打开；复制按钮在 WebView 剪贴板不可用时回退到选区复制。侧栏底部提供配置目录检测（显示当前用户配置目录及来源，点击查看配置目录、当前文件、项目目录、策略目录与数据目录，并可切换项目目录）和明暗主题切换（偏好保存在本机 `localStorage`）。配置项、快捷键与 CLI 参数参考仍随包离线提供。

## 用量统计

应用打开后默认进入「概览」页，概览与用量统计已合并在同一页：顶部支持近 7 天 / 30 天 / 90 天 / 12 个月 / 全部时间（默认近 12 个月），展示所选范围的总 Token、请求数、会话数、缓存命中率、按日着色的 Token 热力图（固定显示最近 12 个月，悬停或聚焦可查看当日 token 拆分与请求数，也可展开每日数值表），以及 token 构成、按日（长周期按周）趋势和按模型、项目、最近会话的明细（会话列表最多显示最近 100 条）。

- **数据来源**：只读取用户配置目录下的 `projects/**/*.jsonl` 会话日志（`--home` 模式为 `<home>/.claude/projects`；否则尊重 `CLAUDE_CONFIG_DIR`，默认 `~/.claude/projects`），提取 `assistant` 记录的 `message.usage`（输入、输出、缓存写入、缓存读取 token）与时间、模型、会话、项目路径。
- **去重与缓存**：同一响应按内容块重复写入的行按 `message.id`（其次 `requestId`、`uuid`）去重，一次响应只计一次请求；解析结果只缓存元数据与 token 数字到 `~/.ccct/ccct.db`（schema v2 的 `usage_files` / `usage_events` 表），并按文件大小、mtime、前缀哈希与读取偏移做增量扫描。
- **磁盘对账**：每次扫描会清理已不存在或不再位于当前 `projects/` 下的缓存记录；删除会话日志或切换 `CLAUDE_CONFIG_DIR` 后，统计随之反映当前日志，不残留旧元数据。
- **边界**：不读取、不保存、不显示对话正文与工具输入输出；不估算费用（不同模型与供应商定价不在本地离线快照内）；损坏/超长行、无法读取的文件会被跳过并提示；`projects/` 不存在时显示空状态。界面与后端均只提供中文文案。

## 配置覆盖

根据 [官方文档汇编](https://code.claude.com/docs/llms-full.txt) 的本地快照整理。具体来源、生成方式及计数见 [目录说明](data/SOURCES.md) 和 [快照摘要](data/coverage.json)。

| 功能 | 范围 |
| --- | --- |
| 设置 | [设置索引](https://code.claude.com/docs/en/settings-reference) 的 262 项记录，包括 196 个顶层键、66 个子项或数组值。含 12 个全局偏好和 6 个已弃用或移除的条目。表单中另有结构容器和兼容字段，因此显示的顶层控件数不同 |
| 环境变量与 Hooks | [439 个环境变量](https://code.claude.com/docs/en/env-vars) 和自定义变量，[35 个钩子事件](https://code.claude.com/docs/en/hooks) 与对应处理程序 |
| 模型与行为 | 模型、推理强度、备用模型、会话、自动压缩、权限规则、沙箱、插件、工作树、界面、Git 署名、远程连接、身份验证和更新等 |
| MCP 与指令 | [MCP 服务](https://code.claude.com/docs/en/mcp)、[托管 MCP](https://code.claude.com/docs/en/managed-mcp)、[CLAUDE.md 指令与加载偏好](https://code.claude.com/docs/en/memory)。Markdown 按原文保存，不跟随文件引用 |
| 快捷键 | [28 个上下文、142 个动作](https://code.claude.com/docs/en/keybindings)。支持按键序列和解除绑定，检查按键格式、保留键与重复映射 |
| 启动参数 | [CLI 参数表](https://code.claude.com/docs/en/cli-reference#cli-flags) 的 83 个主选项，含旧选项提示。生成 PowerShell 或 Bash 命令，检查常见依赖和冲突。不会执行命令或保存终端参数 |
| 参考中心 | 侧栏「参考中心」离线浏览 227 个文档主题、130 条会话命令、37 条终端命令、83 个 CLI 参数、35 个 Hook 事件和 439 个环境变量；支持按名称/描述搜索与主题筛选、一键复制示例、危险命令警示、分步操作指南，以及带预设的启动命令生成器（Bash / PowerShell） |
| 扩展文件 | 侧栏「扩展文件」管理用户级与项目级的技能 `skills/<名称>/SKILL.md`、自定义命令 `commands/`、子代理 `agents/`、路径规则 `rules/`、动态工作流 `workflows/`、输出风格 `output-styles/`、终端主题 `themes/`（仅用户级），以及项目补充文件 `AGENTS.md`、`.claude/AGENTS.md`、`.worktreeinclude`。支持新建草稿、模板、`/命令` 文件头与 JSON 校验、文件列表与冲突检测，写入前同样自动备份 |
| 专用构建器 | 「权限管理」提供默认权限模式说明、项目/本地作用域禁用、跳过权限确认二次确认、`disableBypassPermissionsMode` 联动、规则分类编辑与多类匹配提示、额外目录与读取限制；「插件与技能」提供插件启用开关、8 种市场来源表单与校验、兼容的 `additionalMarketplaces` 键，以及 `claude plugin <命令> <插件> --scope <范围>` 终端命令；「模型与响应」提供按模型设置思考强度，保留其他 `modelSettings` 字段。环境变量目录把仅启动环境可用或已弃用的变量标为「仅参考」，并在项目/本地范围提示受限变量与凭据风险 |

### 文件位置

| 作用域 | 对应位置 |
| --- | --- |
| 用户、项目、项目本地 | `~/.claude/settings.json`、`.claude/settings.json`、`.claude/settings.local.json` |
| 全局偏好、用户 MCP、本地 MCP | 分别编辑 `~/.claude.json` 中公开的偏好、`mcpServers`、`projects[项目路径].mcpServers`。保留其他字段 |
| 项目 MCP、快捷键 | `.mcp.json`、`~/.claude/keybindings.json` |
| 用户、项目、目录和本地指令 | `~/.claude/CLAUDE.md`、`./CLAUDE.md`、`./.claude/CLAUDE.md`、`./CLAUDE.local.md` |
| 托管策略、托管 MCP、托管指令 | 系统策略目录中的 `managed-settings.json`、`managed-settings.d/*.json`、`managed-mcp.json`、`CLAUDE.md`。支持查看、制作草稿和导出，由组织管理员部署 |

共 15 个配置范围；扩展文件页面另按白名单管理上述目录中的扩展文件。项目路径严格取所选目录，不自动沿 Git 父目录查找或跳转主工作树。使用子目录或 worktree 时，请先按 [官方文件位置说明](https://code.claude.com/docs/en/settings) 选择正确目录。工具不会修改 Git 忽略规则，请避免提交个人配置和指令。

## 数据、安全与校验边界

- **纯桌面 IPC**：页面只通过 Tauri 命令访问 Rust 后端；capabilities 仅开放 `core:default`、`dialog:default`、`opener:default`，CSP 限制脚本与连接来源。不监听本地端口，不上传配置、不调用模型、不执行导入的钩子或连接 MCP 服务；外部链接由 `open_external` 校验 `http/https/mailto` 后交给系统浏览器。自动更新仅在用户点击托盘「检查更新…」时访问 GitHub Releases 上的更新清单，下载的更新包必须通过配置的签名公钥校验。
- **SQLite 数据目录**：方案、备份与用量缓存（`usage_files`/`usage_events`，仅文件元数据与 token 数字，不含对话正文）保存在 `<home>/.ccct/ccct.db`（SQLite WAL，权限 `0600`），设备设置保存在 `<home>/.ccct/device-settings.json`（`lastProject`、`closeBehavior`）。首次启动若数据库为空，会自动迁移旧版 `~/.ccct/profiles/*.json` 与 `~/.ccct/backups/*.json`（校验旧 SHA-256 checksum，损坏条目跳过；原文件保留不删）。JSON 编辑器显示原始值；预览与导出可隐藏环境变量、请求头和常见凭据，无法识别任意命令、Markdown 或文本中的所有密钥。分享前请自行复核。
- **校验体系**：共用同一份 `data/` 目录与 `src/reference.json`。前端用 JS 模块做即时字段提示，Rust 后端移植同一套规则，在写入前和 Markdown 方案保存时强制校验；错误阻止写入，警告仅提示。目录元数据、项目自带 JSON Schema、权限规则、Hooks、环境变量、托管 MCP、CIDR、OIDC、路径与版本号等均有覆盖。Hooks 表单按事件限制可用的处理类型与选项（`Setup` 仅命令、`SessionStart` 仅命令或 MCP 工具并提示启动时尚未连接、`if` 仅过滤类事件、`Interrupt` 不提供后台运行、填写 `args` 后隐藏 `shell`），`FileChanged` 的匹配条件按文件名列表校验且必填。扩展文件按类型校验 YAML 文件头（子代理必填 `name`/`description`）、工作流 `meta` 声明与主题 JSON，名称拒绝路径分隔符、Windows 保留名和保留目录，并限制嵌套深度。
- **文件安全与原子性**：拒绝直接读写符号链接形式的目录/目标文件与硬链接（扩展文件逐级检查父目录）；严格 UTF-8 解码并保留 BOM 以便逐字节备份/恢复；Unix 下读取先以 `O_NOFOLLOW` 打开，再复核打开后的 inode/dev/nlink 与大小，防止检查后被替换（TOCTOU）；写入前记录 revision，若磁盘被外部修改则拒绝（冲突返回 409）并在替换前再次核对；更新已有文件使用同目录临时文件 + `fsync` + `rename`，新建文件使用硬链接（不支持时回退独占创建）避免覆盖并发创建的同名文件，新文件权限 `0600`，保留已有权限；一般文件/读取上限为 2 MiB，`.claude.json` 可读到 64 MiB。`.claude.json` 的部分更新保留不相关字段，并保持大整数/高精度小数原字面量不丢失。项目目录若为主目录或与用户配置目录（含 `CLAUDE_CONFIG_DIR`）重合，项目级作用域会标记为只读并给出原因，选择项目时也会拒绝这类目录。
- **全局视图与隐私**：`~/.claude.json` 的全局偏好、用户 MCP、本地 MCP 三个视图只读取/备份公开字段，账户、信任与其他项目数据不会返回给页面或写入备份；损坏的 `.claude.json` 只显示错误不暴露原文。全局偏好只允许文档列出的 12 个键。
- **托管只读**：系统策略目录中的 `managed-settings.json`（含 `managed-settings.d/*.json` 按文件名合并）、`managed-mcp.json`、`CLAUDE.md` 只读，仅可保存草稿或导出；写入/恢复返回 403。模拟用户目录（`--home`）下策略目录为 `<home>/ClaudeCode`。
- **备份与恢复**：每次应用、恢复、MCP/键位或指令写入前保存上一版本快照（含文件是否存在的状态）；恢复前还会校验 SHA-256，若备份被篡改则拒绝；恢复会先为当前状态再建备份，并支持删除新建文件、逐字节恢复 BOM/CRLF。备份不会自动清理，可手动清理 `<home>/.ccct/ccct.db` 中旧记录。
- **验证边界**：目录覆盖以随包快照为准。允许保留未知设置并提示，避免因 CLI 版本差异丢失新键。合并预览仅对本地文件和当前草稿建模，不解析 MDM、系统注册表、在线策略、账户授权、项目可信度、Shell 环境或实时会话覆盖。是否生效以本机 Claude Code 为准。
- 本工具管理配置参数和固定位置的文件，不安装插件、不部署组织策略，也不代写或运行扩展程序。

## 开发与测试

```bash
npm run test:unit      # Node 前端规则、文档站与发布脚本测试
npm run test:rust      # Rust 集成测试（cargo test）：校验、存储/迁移、托盘策略、更新与用量统计
npm test               # 先前端测试再 Rust 测试
npm run test:ui        # 构建前端并在无头 Chromium 中运行 UI 流程测试（可用 CHROMIUM 指定浏览器）
npm run check:release  # 校验当前平台发布产物并运行 Linux Xvfb 桌面冒烟（--no-gui 跳过桌面启动）
npm run build:renderer # 构建前端
npm run build:icons    # 生成 src-tauri/icons 下 4 种尺寸图标
npm run version:check  # 校验各版本号文件是否一致
npm run docs:build     # 构建双语文档站到 docs-site/dist
```

- **Node 测试**：目录完整性、文档示例、前端即时校验规则、合并预览、CLI 参数构建器、复杂表单渲染、自绘窗口控件渲染、用量统计格式化/热力图网格/趋势聚合/范围缓存失效与合并后的概览统计页渲染（`tests/catalog.test.mjs`、`tests/core.test.mjs`、`tests/editors.test.mjs`、`tests/usage.test.mjs`、`tests/window.test.mjs`），以及文档站构建与链接校验、发布配置/更新清单/包管理器清单生成（`tests/docs.test.mjs`、`tests/release.test.mjs`）。
- **Rust 测试**（`src-tauri/tests/`，使用临时目录隔离）：Schema 与行为校验（权限、Hooks、环境变量、托管 MCP、CIDR、OIDC、键位、MCP、指令）、15 作用域读取、原子写入与 stale revision、BOM/CRLF 精确恢复、`.claude.json` 三视图与隐私、无损数字、托管策略合并与只读、符号链接拒绝、方案 CRUD、备份 checksum 篡改、跨项目备份隔离、旧 JSON 迁移、设备设置与项目切换、托盘关闭/点击/菜单策略，以及用量日志解析、去重、增量扫描、磁盘对账、schema v1→v2 迁移与范围聚合（`usage_tests.rs`）。
- **UI 流程测试**（`tests/ui.mjs`）：用 Node 内置 `fetch`/`WebSocket` 通过 Chrome DevTools Protocol 驱动无头 Chromium，无需额外 npm 依赖；静态服务构建后的 `dist/`，注入模拟的 Tauri IPC（`__TAURI_INTERNALS__`，状态保存在 localStorage 以模拟重载持久化），覆盖首屏用量概览与 `frontend_ready`、常用设置修改与直接应用、重载持久化、JSON 编辑器拒绝无效内容并修正应用、导入替换与合并确认、方案保存与管理、项目作用域切换与确认应用、备份记录列表、外部链接拦截，并断言页面无脚本错误或未处理 Promise。可设置 `CHROMIUM` 指向浏览器可执行文件、`SHOTS` 目录保存截图。
- **发布产物校验**（`scripts/check-release.mjs`）：检查当前平台的可执行文件与安装包结构（Linux ELF、`.deb` 内容/版本、`.rpm`、AppImage，macOS Mach-O、`.dmg`、更新归档，Windows PE、MSI/NSIS 与更新签名），Linux 下还会在 Xvfb 中启动编译后的 Tauri 二进制（`--home`/`--project` 指向临时目录，设置 `CCCT_SMOKE_REPORT`），确认首屏通过 IPC 加载 15 个作用域并生成 SQLite 与 `device-settings.json`；发布工作流在构建后自动执行。签名、自动更新与包管理器分发配置见 [packaging/README.md](packaging/README.md)。

如需手动试用而不触碰真实用户与项目配置，可同时指定两个隔离目录：

```bash
./src-tauri/target/debug/ccct --home /tmp/ccct-demo-home --project /tmp/ccct-demo-project
```

生成配置目录的脚本为 `scripts/catalog.mjs`，快捷键与 CLI 参数来自 `scripts/reference.mjs`。第三方许可见 [依赖许可](THIRD-PARTY.txt) 与 [SchemaStore 许可](data/SchemaStore-LICENSE.txt)。

## 目录结构

```
package.json / vite.config.mjs / index.html / README.md / THIRD-PARTY.txt
src/                    React 19 前端（main.jsx、core.mjs、fields.jsx、secondary.jsx、ui.jsx、editors/、keybindings.mjs、cli.mjs、reference.json、styles.css）
shared/catalog.mjs      目录数据与前端即时校验
server/mcp.mjs          MCP 前端即时校验（浏览器安全模块）
server/instructions.mjs 指令前端即时校验
data/                   官方文档快照与 schema/entries/envVars/coverage（Vite 与 Rust include_str! 共用）
public/                 mark.svg、dunes.svg、字体等静态资源
scripts/                catalog.mjs、reference.mjs、guide.mjs、build-docs.mjs、check-release.mjs、version.mjs、release-config.mjs、updater-manifest.mjs、package-manifests.mjs、tauri-env.sh
tests/                  Node 前端规则、文档与发布脚本测试，以及 tests/ui.mjs 无头浏览器 UI 流程测试
src-tauri/              Tauri 2 + Rust 后端
  Cargo.toml / build.rs / tauri.conf.json / capabilities/default.json / icons/
  src/                  commands, cli, store, database, validation, locations, fsutil, state, models, error, tray, update, usage
  tests/                validation_tests.rs、store_tests.rs、tray_tests.rs、usage_tests.rs
docs/                   preview.png、设计与计划文档
docs-site/              双语文档站源码与资源（用户手册、FAQ、架构图、数据流图）；输出到 docs-site/dist
packaging/              桌面文件、发布与分发说明（签名、自动更新、包管理器清单）
```

## 更新目录快照

配置目录是构建产物，已随仓库提交，运行时离线读取；Rust 通过 `include_str!` 在编译期嵌入 `data/entries.json`、`data/envVars.json`、`data/schema.json` 与 `src/reference.json`，前端由 Vite 直接打包同一批数据。文档基线见 `data/SOURCES.md`。签名、自动更新与包管理器分发配置见 [packaging/README.md](packaging/README.md)。

更新文档后重新生成（需要自行下载最新的 `llms-full.txt`）：

```bash
node scripts/catalog.mjs
npm run test:unit
npm run test:rust      # 重新编译 Rust 以嵌入新数据
npm run build
```

`scripts/catalog.mjs` 解析官方文档并输出 `data/*.json`；`scripts/reference.mjs` 生成快捷键与 CLI 参数参考。生成器在索引、字段说明或翻译缺失时报告错误，文档变化后需要同步更新 `scripts/catalog.zh.txt`、`scripts/catalog.env.zh.txt` 与测试基线。详细贡献流程与翻译格式见 [data/CONTRIBUTING.md](data/CONTRIBUTING.md)。

## 许可

本项目采用 [MIT 许可证](LICENSE)。第三方依赖与 SchemaStore 的许可分别见 [THIRD-PARTY.txt](THIRD-PARTY.txt) 与 [data/SchemaStore-LICENSE.txt](data/SchemaStore-LICENSE.txt)。
