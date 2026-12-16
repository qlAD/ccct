# CCCT 新工程桌面化改造设计（Tauri 2 + Rust）

日期：2026-12-16
状态：已实施（2026-12-16，实施计划见 `docs/superpowers/plans/2026-12-16-ccct-tauri.md`）

## 背景与目标

`feature/ui-refactor` 分支当前是一个浏览器配置工作台：

- 后端：Node HTTP 服务（`server/index.mjs`、`server/store.mjs`、`server/files.mjs`），仅监听 `127.0.0.1`。
- 前端：React 19 + Vite 7（`src/*.jsx`、`src/*.mjs`），直接复用 `shared/catalog.mjs`、`server/mcp.mjs`、`server/instructions.mjs`、`src/keybindings.mjs` 做即时校验，并通过 `src/core.mjs` 的 `request()` 调用 `/api/*`。
- 数据：方案与备份为 `~/.ccct/profiles/*.json`、`~/.ccct/backups/*.json`。

目标：按用户选定的 **Tauri 2 + Rust 重写** 路线，把该工程改造成桌面客户端：

1. 保持现有 React 界面、交互和 15 个配置作用域的能力完整不缩水。
2. 用 Rust 重写 Node 后端（15 个作用域读写、校验守门、方案、备份、恢复、托管策略合并、`.claude.json` 无损字段编辑）。
3. 对齐 cc-switch 架构：Tauri 2 Commands → Services → SQLite/文件系统，前端通过 Tauri invoke 调用；方案与备份以 SQLite 为单一事实来源（旧 JSON 数据自动迁移）。
4. 增加桌面能力：原生项目目录选择与切换、系统保存对话框、按系统默认方式打开外部链接、单实例、窗口位置尺寸记忆、无本地端口监听。

## 非目标

- 不重做 UI / 样式 / 布局，不把现有 JS/JSX 迁移到 TypeScript 或 Tailwind。
- 不实现多语言、自动更新、系统托盘、deep-link。
- 不迁移 CLI 参数构建面板、快捷键参考等纯前端功能到 Rust（它们本来只依赖 `src/reference.json` 与纯 JS 工具）。
- 不保留浏览器 HTTP 服务及其浏览器 E2E 脚本（`tests/server.test.mjs` 的行为移植为 Rust 集成测试）。

## 架构总览

```
Frontend (React 19 + JSX + Vite 7，保持现有 UI)
  src/main.jsx / fields.jsx / secondary.jsx / ui.jsx / editors/*
  src/core.mjs request()  ── Tauri invoke ──▶  src-tauri Commands
  shared/catalog.mjs、server/mcp.mjs、server/instructions.mjs、src/keybindings.mjs（前端即时校验与目录数据，保持不变）
        │
Backend (Tauri 2 + Rust)
  commands/     get_state, apply_change, restore_backup, save_profile, delete_profile,
                choose_project, save_export_file, open_external, frontend_ready …
  services/     state 快照、apply/restore、profiles、backup、项目切换
  validation/   schema 校验器 + 行为校验 + MCP / 指令 / 键位 / 环境变量 / 权限 / Hooks
  database/     SQLite schema + DAO + 旧 ~/.ccct JSON 迁移
  fsutil/       lstat 安全检查、严格 UTF-8 读取、同目录临时文件 + fsync + 校验后 rename
  embedded data include_str! data/entries.json、envVars.json、schema.json、src/reference.json
        │
        ├─▶ SQLite  <home>/.ccct/ccct.db        方案（profiles）、备份快照（backups）、meta
        ├─▶ 设备设置 <home>/.ccct/device-settings.json  lastProject
        └─▶ 15 个 live scope 目标文件（settings.json、.claude.json、.mcp.json、keybindings.json、CLAUDE.md…）
```

### 数据路径

保持与原工程一致的路径语义（`<home>` 为真实用户目录，或 `--home` 指定的模拟目录）：

- `privateDir = <home>/.ccct`
  - `ccct.db`：SQLite（WAL，权限 `0600`）
  - `device-settings.json`：`{ version, lastProject }`（原子写，`0600`）
- 用户配置目录：`CLAUDE_CONFIG_DIR` 或 `<home>/.claude`（设置 `--home` 时忽略环境变量，走 `<home>/.claude`）
- 系统策略目录：Linux `/etc/claude-code`、macOS `/Library/Application Support/ClaudeCode`、Windows `C:\Program Files\ClaudeCode`；指定 `--home` 时为 `<home>/ClaudeCode`
- 15 个作用域目标文件与现有 `server/store.mjs` 的 `locations()` 完全一致（含 `.claude.json` 三个视图、4 个固定位置 Markdown 指令 + 托管指令、managed/MCP/键位）。

## 关键技术决策

### 1. 后端完全 Rust 化，前端校验保留为即时反馈

- 前端继续使用现有 JS 校验模块（`shared/catalog.mjs`、`server/mcp.mjs`、`server/instructions.mjs`、`src/keybindings.mjs`）在渲染时同步计算字段提示/错误，避免把全界面校验状态改成异步。
- Rust 后端在写入前执行同一套规则的权威校验：`apply_change`、`restore_backup` 前校验；Markdown 类方案保存时也校验；校验失败返回 `422` 与 `issues`。
- 两套实现共用同一批数据文件（`data/entries.json`、`data/envVars.json`、`data/schema.json`、`src/reference.json`），Rust 用 `include_str!` 嵌入。新增 Rust 测试覆盖与 JS 版相同的规则用例，并保留 Node 侧 `tests/catalog.test.mjs`、`tests/core.test.mjs`、`tests/editors.test.mjs` 作为前端/规则回归。
- 前端 `src/core.mjs` 的 `request(action, body)` 改为 Tauri invoke 映射，不再访问 HTTP：

| `request` action | Tauri command | 参数 |
| --- | --- | --- |
| `state` | `get_state` | 无 |
| `apply` | `apply_change` | `scope, revision, value` |
| `restore` | `restore_backup` | `scope, revision, id` |
| `profiles` | `save_profile` | `id?, scope, name, value` |
| `delete-profile` | `delete_profile` | `id` |

  命令成功时返回完整的 state JSON（与现 `store.state()` 同结构）；失败时返回结构化错误 `{status, message, issues?}`，前端统一转为 `Error`，消息格式仍为 `error · issues[0].message`。

### 2. SQLite 作为方案与备份的单一事实来源

`<home>/.ccct/ccct.db`，`PRAGMA user_version = 1`：

- `meta(key, value)`：`schema_version`、`last_project` 等
- `profiles(id TEXT PK, scope TEXT, name TEXT, value_json TEXT, updated_at TEXT, created_at TEXT)`；`(scope, lower(name))` 唯一由应用层在事务内校验，重名返回 `409`。
- `backups(id TEXT PK, scope TEXT, target_digest TEXT, project_key TEXT, created_at TEXT, created_ms INTEGER, existed INTEGER, snapshot_json TEXT, checksum TEXT, source TEXT)`
  - `target_digest` = `sha256(JSON.stringify([path, scope, scope==='localMcp' ? project : '']))`，与原 `targetId` 一致。
  - `project_key` 仅记录来源项目（用于 localMcp 隔离；通过 `target_digest` 的路径/项目绑定天然防止跨项目恢复，恢复时必须同时匹配 `id`、`scope`、当前 `target_digest`，否则 `404`）。
  - `snapshot_json` 保存原备份对象（`existed`、`value` 或 `raw`、全局视图的 `hadProject`/`hadProjects`），`checksum` 为 `sha256(digest + JSON.stringify(snapshot))`，恢复前重新校验，失败 `400 备份内容已更改，校验失败。`（与现行为一致）。
- 备份/方案的排序与元数据与当前接口一致：方案按 `updatedAt` 降序；备份按时间降序，仅暴露 `{id, scope, createdAt, existed}`，且只列出当前项目/当前目标集合内的备份。

**旧数据迁移**：首次启动且 `profiles` 与 `backups` 表为空时扫描旧目录：

- `<privateDir>/profiles/*.json`：校验文件名 UUID、字段、`scope`、`value` 合法后导入 SQLite；无法读取的文件跳过并在 `state.warnings` 中提示（对应原 `profiles()` 的 warning 语义），原文件保留不删。
- `<privateDir>/backups/*.json`：解析 `<digest>.<13位毫秒>.<0|1>.<uuid>.json` 文件名元数据，读取 JSON 并用兼容 JS `JSON.stringify` 的紧凑序列化校验 checksum，校验通过才导入；损坏/不符的跳过，原文件保留。
- 迁移完成后以 SQLite 为准；不删除旧文件（用户可自行清理）。

### 3. 完整保留现有文件语义与安全边界

Rust `fsutil` 与 `services` 逐条复刻 `server/files.mjs` / `server/store.mjs` 的行为：

- **不跟随链接**：读写前用 `lstat`；目标目录必须是普通目录且非符号链接（创建时 `0700`）；目标文件必须是普通文件、非符号链接、硬链接数 `nlink == 1`，否则 `403`。
- **读取**：严格 UTF-8 解码并保留 BOM（用于逐字节备份与 revision 比较）；超限文件（普通 2 MiB、共享 `.claude.json` 64 MiB、方案 16 MiB、备份 128 MiB）返回 `413`。
- **原子替换**：同目录 `.ccct-<uuid>.tmp`（`O_EXCL`，保留已有文件权限或 `0600`）→ 写入 → `fsync` → 再次读取目标并与预期原文比对（防并发改动，`409`）→ `rename`；取消/出错清理临时文件。`next === null` 时先校验再删除。
- **revision**：`sha256(targetId + (raw === null ? 'missing' : 'present:' + raw))`；`apply`/`restore` 携带调用方读到的 revision，不一致返回 `409 磁盘文件已变更，请刷新后再应用。`；替换前还会做二次比对（`409 磁盘文件已被其他程序修改，请刷新后重试。`）。
- **写前备份**：仅当内容确有变化（且全局视图不只是键顺序变化）才备份；备份成功后才替换目标；备份内容为变更前的原始状态。
- **`.claude.json` 三个视图**（`global`/`userMcp`/`localMcp`）：
  - 一次 `state()` 内共享同一份原始读取结果；只返回公开的 `globalKeys`（12 个）或 `mcpServers` 投影，绝不把账户、信任、其他项目等私有字段返回给前端或写入备份/日志/错误。
  - 写入时保留全部其他字段；`global` 只允许官方公开全局键；三个 MCP 相关视图（`userMcp`/`localMcp`/`managedMcp`）只允许 `mcpServers` 与 `$schema`。
  - 使用 `serde_json` 的 `preserve_order` + `arbitrary_precision` 特性，保证 `.claude.json` 中不相关的大整数/高精度小数（如 `12345678901234567890`、`0.12345678901234567890123`）在部分更新与恢复后按原字面量写回，不丢精度。
  - 损坏的 `.claude.json`：只返回错误与 `readonly: true`，不返回 `raw`（防泄露私有内容）；普通文件损坏保留 `raw` 以便修复替换。
  - `localMcp` 写入时维护 `projects[project].mcpServers`；当写入删除 `mcpServers` 且项目条目/`projects` 是本次新建或变为空时，按原逻辑清理；备份恢复时依据快照中的 `hadProject`/`hadProjects` 精确还原到原状态。
- **托管策略**：`managed` 合并 `managed-settings.json` 与按文件名排序的 `managed-settings.d/*.json`（忽略 `.` 开头与非 `.json`）；顶层 `modelPicker`/`fallbackModel` 整体替换；数组去重合并；顶层 `extraKnownMarketplaces`/`managedMcpServers` 浅合并；读失败的文件记入 `error`。`managed*` 作用域始终只读（`403 托管策略仅供预览和导出。`），但允许保存为方案草稿。
- **Markdown 指令**：四个可写位置 + 托管位置固定目标；`raw` 原样写入（保留 BOM、CRLF、`@` 引用文本，不解析引用）；`exists` 与 `value: {content}` 语义与现实现一致；空内容也会创建文件；错误/警告与 JS 校验一致。
- **方案**：`checkValue` 规则与现实现一致（对象、大小、作用域键限制、Markdown 保存时强校验）；方案名 1–80 字符、trim、同作用域大小写不敏感重名 `409`；无效 UUID `400`、不存在 `404`；删除/更新均受影响。

### 4. Rust 校验引擎（移植 JS 规则）

在 `src-tauri/src/validation/` 完整移植并测试：

- **Schema 校验器**（`shared/catalog.mjs::verify`）：`$ref` 解析到 `$defs`、`anyOf/oneOf` 候选排序与判别合并规则、`type/enum/const/minLength/maxLength/pattern/format(uri,uuid)/minimum/maximum/exclusiveMinimum/minItems/maxItems/uniqueItems/items/required/properties/propertyNames/additionalProperties`、`env.*` 枚举警告、未知键警告、路径拼接规则；错误/警告中文文案与 JS 完全一致。
- **目录元数据校验**：262 条 entries 的 `scopes` 适用性提示（`global` 与全局类别错误、其余警告）、弃用提示、`global` 作用域只允许已收录键。
- **行为校验**：权限规则语法与警告/冲突、Hooks 事件/handler 类型/`if`/`matcher` 正则/footerLinksRegexes、环境变量（已弃用、host-only、项目/本地忽略及关闭值例外、疑似凭证、禁用变量取值）、托管 MCP 规则与 `managedMcpServers` 内容检查、`gatewayInternalNetworks` CIDR 与保留地址重叠、`pluginConfigs` 指令模式、`autoMode`、模型冲突、远程环境 ID、spinnerTipsOverride 项目限制、OIDC、路径/版本号/TLS/凭证 mask 规则。
- **MCP**（`server/mcp.mjs`）：服务名与保留名、五种传输、URL/变量展开校验、args/env/headers/timeout/alwaysLoad/bareElicitationCapability/headersHelper/oauth 全部规则与警告。
- **指令 Markdown**（`server/instructions.mjs`）：唯一 `content` 字段、空字符/非法 Unicode/2 MiB 上限、200 行提示、`localMd` gitignore 提示。
- **键位**（`src/keybindings.mjs`）：`bindings` 结构、`$docs/$schema`、上下文、按键组合规一化与语法、保留键、重复映射警告、动作集合（未知 `x:y` 警告、其他错误）、`null` 解绑。
- 正则差异处理：`permissionSyntax` 中的负向前瞻改为等价显式判断（内部非全空白）；其余模式均兼容 Rust `regex`；CIDR/数字范围按 JS 语义实现（字符串长度按 UTF-16 码元）。

### 5. 桌面能力与前端改动（保持 UI 最小改动）

- **窗口与插件**：`tauri.conf.json`（窗口 1440×940、最小 980×640、居中、CSP 严格不含外部脚本）、capabilities 仅 `core:default`、`dialog:default`、`opener:default`；插件 `dialog`、`opener`、`single-instance`（聚焦主窗口）、`window-state`。
- **项目目录**：
  - 启动优先级：`--project <dir>` > `device-settings.json` 中仍存在的 `lastProject` > 当前工作目录（非根目录且非 home 时）> home；启动目录必须存在，否则启动失败并记录错误。
  - 新命令 `choose_project`：打开系统目录选择框，校验后切换 Rust 状态中的项目路径（所有 scope 路径、`.claude.json` 的 localMcp 绑定、备份作用域随之变化），并写入 `device-settings.json`；前端选择成功后调用 `location.reload()` 重置各作用域草稿与状态。
  - 前端入口：配置文件位置弹窗增加「切换项目目录…」按钮；快捷键 `Ctrl/⌘+Shift+O` 同样触发；切换后重新 `request('state')`。
- **导出保存**：`src/core.mjs download(name, value)` 在 Tauri 环境下调用 `save_export_file(filename, content)`（Rust 侧打开系统保存对话框，过滤文件名中的路径分隔符与控制字符，写入权限 `0600`，取消返回 `null`）；非 Tauri 环境保留浏览器 Blob 下载回退（便于开发预览）。
- **导入**：保留现有 `<input type="file">`（WebView 会调用系统文件选择器），前端仍做 2 MiB/UTF-8/JSON 校验与草稿导入。
- **外部链接**：全局拦截带 `http/https/mailto` 的 `<a>` 点击（含 `target="_blank"` 与 Markdown 中的链接），`preventDefault` 后调用 `open_external` 命令，由 Rust 再次校验协议后用 `tauri-plugin-opener` 打开；拒绝 `file:`/`javascript:` 等。
- **复制**：`Copy` 组件优先 `navigator.clipboard.writeText`，失败时回退隐藏 textarea + `document.execCommand('copy')`，避免 WebView 剪贴板权限差异。
- **启动与错误页**：现有 `request()` 失败的错误页保留，文案改为适配桌面客户端；再加一个无副作用的环境变量钩子 `CCCT_SMOKE_REPORT`：前端完成首屏 state 加载后调用 `frontend_ready({title, project, scopes, profiles})`，Rust 写报告文件供自动化冒烟验证。
- **前端 API 错误归一化**：兼容 Tauri 拒绝值为 JSON 字符串、对象 `{status, message, issues}` 或 `{error, message, issues}`；统一抛 `Error(message)`，保持现有 `submit`/`notify` 展示。

### 6. 工程、构建与清理

- 新增 `src-tauri/`：`Cargo.toml`（tauri 2、tauri-plugin-{dialog,opener,single-instance,window-state}、serde/serde_json（preserve_order、arbitrary_precision）、rusqlite（bundled）、sha2、uuid、regex、url、base64、chrono、tokio）、`build.rs`、`tauri.conf.json`、`capabilities/default.json`、`icons/`、`src/*`、`tests/*`。
- 图标：`scripts/build-icons.mjs` 用纯 Node/zlib 按 `public/mark.svg` 几何生成 `src-tauri/icons/{32x32,128x128,128x128@2x,icon}.png`，随后删除该一次性脚本或保留为 npm script（`build:icons`）。
- `package.json`：版本升为 2.0.0；脚本改为 `dev`（tauri dev，前端 Vite 1420 端口）、`build`（tauri build）、`build:renderer`、`test`（node:test 前端规则测试 + `cargo test`）、`test:unit`（Node 现有三个前端测试）、`test:rust`、`typecheck` 不需要；依赖新增 `@tauri-apps/api`、`@tauri-apps/cli`；移除 `playwright-core` 与 `test:ui`。
- 删除/替换：`server/index.mjs`、`server/store.mjs`、`server/files.mjs`、`tests/server.test.mjs`（行为迁移到 Rust 测试）、`scripts/browser.mjs`、`scripts/ui-test.mjs`、`scripts/screens.mjs`、`启动工具.cmd`。保留 `server/mcp.mjs`、`server/instructions.mjs` 作为前端浏览器安全的校验模块（或移动到 `shared/` 并同步引用与测试；设计倾向保留原位以减少改动）。
- 保留 `data/`、`src/reference.json`、`scripts/catalog.mjs`、`scripts/reference.mjs`、`public/`、`docs/preview.png`；重写 `README.md` 为桌面客户端使用/构建/测试/边界说明。

## Tauri 命令清单

- `get_state()` → `{ project, scopes, profiles, backups, warnings }`
- `apply_change({ scope, revision, value })` → state
- `restore_backup({ scope, revision, id })` → state
- `save_profile({ id?, scope, name, value })` → state（仅更新 profiles/backups/warnings 也返回完整 state，前端沿用现有合并逻辑）
- `delete_profile({ id })` → state
- `choose_project()` → `{ project }`（取消返回 `null`）
- `save_export_file({ filename, content })` → `{ path } | null`
- `open_external({ url })` → boolean
- `frontend_ready({ info })` → boolean（`CCCT_SMOKE_REPORT` 设置时写 JSON 报告，否则 no-op）

所有命令返回/接收 camelCase 字段（Tauri 2 默认参数规则对应 Rust snake_case）。

## 测试策略

- **Rust 集成测试**（`src-tauri/tests/`，临时目录隔离，不触碰真实配置）：
  - 校验：移植 `tests/catalog.test.mjs` 全部用例到 Rust（schema、权限、Hooks、环境变量、托管 MCP、CIDR、OIDC、路径等）；MCP/指令/键位边界用例（含 `tests/server.test.mjs` 中引用的 bad payload 集合）。
  - 存储/状态：15 scope 初始 state 与默认值、共享 `.claude.json` 视图隔离与无私有字段泄露、Managed 策略合并与只读、Markdown 原文/BOM 保留、损坏 JSON 处理与修复、符号链接/硬链接/目录拒绝、权限与大小上限。
  - 事务/并发：先校验后写入、revision 冲突（`409`）、同时写只有一个成功、写前备份、备份篡改校验失败、恢复删除新建文件与逐字节还原 BOM/CRLF、跨项目/跨 localMcp 备份隔离。
  - `.claude.json` 无损数字保留；三个视图连续写入/恢复往返完全还原。
  - 方案：保存/重命名/复制/删除/重名冲突/无效 id/损坏方案 warning、Markdown 草稿校验。
  - 旧 JSON 方案与备份迁移：正常导入、checksum 兼容、损坏文件保留 skip、幂等。
  - 状态与项目切换：CLI 参数、初始项目优先级、设备设置持久化、切换项目后 targets/revision 更新。
- **Node 测试**（保留）：`tests/catalog.test.mjs`、`tests/core.test.mjs`、`tests/editors.test.mjs` 继续验证前端目录、工具函数、CLI 面板与 ComplexEditor 渲染（`npm run test:unit`）。
- **构建验证**：`npm run build:renderer`、`cargo test`、`npx tauri build --debug --no-bundle`（并用本地 sysroot/`scripts/tauri-env.sh` 辅助，同前）。
- **真实桌面冒烟**：Xvfb 下启动真实 Tauri 二进制（`--home/--project` 临时目录 + `CCCT_SMOKE_REPORT`），验证首屏加载、`get_state` IPC 返回 15 个 scope、SQLite 与 device-settings 创建；可用 Rust 侧测试覆盖 apply/restore 等写入闭环。

## 主要风险与应对

- **JS/Rust 校验漂移**：共用数据文件 + 逐条移植文案；Rust 测试对照 JS 测试用例；保留 JS 测试；对官方示例/环境变量枚举做批量一致性回归（可在测试中对 entries/envVars 全量运行两侧并抽样比对关键字段）。
- **`.claude.json` 精度与顺序**：`serde_json` `preserve_order + arbitrary_precision`，编写专门测试验证大整数/高精度小数与多视图往返。
- **旧备份迁移 checksum 兼容**：实现与 JS `JSON.stringify` 一致的紧凑序列化；对包含中文、布尔、数组、对象、转义字符的备份 fixture 做兼容测试；不兼容文件跳过并保留原件。
- **Tauri IPC 无法传非法代理项**：如 `"\ud800"` 这类字符串在 JSON 解码阶段即被 Rust 拒绝（前端 JS 校验已拦截，正常 UI 不会触发）；在 Rust 测试与设计边界中说明，其余 Markdown 校验（NUL、超长、行数、警告）完整移植。
- **在线/浏览器能力退化**：移除 HTTP 服务后浏览器直接访问不再是支持用法；README 与脚本同步更新，`test:ui` 退场，由 Rust 集成测试与真实 Tauri 冒烟替代。

## 目录结构（改造后）

```
package.json / vite.config.mjs / index.html / README.md / THIRD-PARTY.txt
src/                      React 19 前端（main.jsx、core.mjs、fields.jsx、secondary.jsx、ui.jsx、editors/、keybindings.mjs、cli.mjs、reference.json、styles.css）
shared/catalog.mjs        浏览器安全目录数据与即时校验（Vite 前端使用）
server/mcp.mjs            MCP 前端即时校验（保持原位；server 其余 Node 文件删除）
server/instructions.mjs   指令前端即时校验
data/                     官方文档快照与 schema/entries/envVars/coverage（Rust include_str! + 前端导入）
public/                   mark.svg、dunes.svg
scripts/                  catalog.mjs、reference.mjs、build-icons.mjs、tauri-env.sh
tests/                    Node 前端规则测试（catalog/core/editors）
src-tauri/                Tauri 2 + Rust 后端（commands/services/validation/database/fsutil）+ 集成测试 + 配置/图标
docs/                     preview.png、设计/计划文档
```
