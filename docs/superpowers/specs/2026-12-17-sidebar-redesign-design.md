# CCCT 侧栏重构：分组、配置目录检测、明暗主题与命令面板搜索

日期：2026-12-17
状态：待确认

## 意图与原因

用户对比同机另一个项目 `claude-config` 的侧栏后，希望 CCCT 参考它的设计：固定分组全部展开、紧凑的无衬线品牌区与浅暖底色、底部放运行环境检测与明暗切换、搜索改成命令面板。

当前 CCCT 侧栏虽然有相近的宽度、行高和选中色，但品牌区占 93px 且使用衬线大字，侧栏底色偏灰（`#f5f5f1`），24 个入口里 11 个收在“更多配置”折叠中，底部 4 个工具入口与 claude-config 的底部形态不同；搜索是内联输入框实时过滤；没有暗色主题，也没有配置目录检测。

已与用户确认采用「1A + 2A」：
- 导航固定分为 5 组、全部展开，原底部 4 项并入「工具与参考」组；底部只保留配置目录检测与明暗切换。
- 配置目录检测由 Rust 端返回结构化数据，前端展示并可在弹窗中查看明细。

## 目标

1. 侧栏视觉与密度对齐 claude-config：紧凑品牌区、带 `Ctrl K` 的搜索按钮、分组标题、导航项、底部栏；保留 CCCT 的 logo、产品名与中文文案。
2. 导航改为 5 个固定分组，去掉“更多配置”折叠；原有 `go()` 行为、作用域切换与快捷键保持可用。
3. 底部栏包含：
   - 「配置目录检测」按钮：状态点 + 目录标签 + 右箭头；点击打开「配置目录」弹窗（吸收并升级现有「配置文件位置」弹窗）。
   - 明暗切换图标按钮。
4. Rust `get_state`（及所有返回 `StateResponse` 的命令）新增 `environment` 字段：用户配置目录及其来源、是否存在，项目目录与冲突状态，策略目录与数据目录。
5. 整个应用支持明/暗主题：CSS 变量定义两套调色板，`html[data-theme]` 切换，偏好保存到 `localStorage` 的 `theme`，默认浅色。
6. 搜索改为 claude-config 风格命令面板：侧栏按钮 / `Ctrl(⌘)+K` / `/` 打开；搜索功能页、设置项、环境变量、参考中心内容与操作；方向键与 Enter 跳转。
7. 原有 15 个作用域、校验、应用/备份协议、扩展文件、概览用量等功能不变。

## 非目标与反目标

- 不改作用域模型、文件读写协议、SQLite 结构、备份格式、校验规则或 `data/` 生成物。
- 不引入新的运行时或开发依赖。
- 不重做 `claude-config` 项目，只改 CCCT。
- 不做桌面端侧栏整体收起按钮（claude-config 的 collapsed 模式）；保留 CCCT 现有 ≤920px 移动抽屉行为。
- 不增加系统主题自动跟随或三态主题（只做浅/深两态切换，默认浅色）。
- 不改变顶部栏（`.top`）的信息架构与按钮；只通过 CSS 变量让它随主题变色。顶部 `.filePath` 仍打开同一个配置目录弹窗。
- 不改侧栏宽度：仍为 236px，≤1270px 时 212px（与 `.workspace` 的 `margin-left` 同步的现有规则不变）。
- 不因为暗色主题重绘 `/mark.svg` 或官方文档插图。

## 约束

- 界面与错误文案保持中文；不引入 TypeScript。
- 前端即时校验与 Rust 权威校验、数据文件契约不动。
- 配置目录检测必须是只读的、不能跟随符号链接（`fs::symlink_metadata`），不能让 `get_state` 因检测失败而报错。
- `StateResponse` 新字段为新增字段；Rust 与 e2e mock 都要提供；前端对缺失 `environment` 需有兜底，避免旧 mock 崩溃。
- 现有测试必须通过：`npm test`、`npm run build:renderer`、`npm run test:ui`（环境有 Chromium 时）。
- 不提交、不推送，除非用户明确要求。

## 方案

### 一、侧栏结构与视觉

#### 分组映射

在 `src/navigation.mjs`（新，纯 JS，便于 Node 测试）集中定义分组元数据：分组标题 + 条目（页面 id、标题、一句话说明、图标名或类型）。`src/main.jsx` 用 lucide 图标组件按 id 映射渲染。去除 `extra` 与“更多配置”折叠，固定分组如下（共 29 项，覆盖现有 14 主入口 + 11 额外入口 + 4 底部入口）：

| 分组 | 条目 |
| --- | --- |
| 基础配置 | 概览 `overview`、常用设置 `common`、模型与响应 `model`、权限管理 `permissions`、沙箱安全 `sandbox`、环境变量 `env` |
| 能力扩展 | MCP 服务 `mcp`、Hooks 钩子 `hooks`、插件与技能 `plugins`、智能体与会话 `agents`、扩展文件 `extensions` |
| 个性化 | 记忆与上下文 `memory`、界面与终端 `interface`、快捷键 `keybindings`、指令文件 `instructions`、全局偏好 `global`、Git 与署名 `git` |
| 账户与系统 | 身份验证与服务商 `auth`、隐私与遥测 `privacy`、远程与通知 `remote`、版本与更新 `updates`、工具 `tools`、组织策略 `enterprise` |
| 工具与参考 | 全部设置 `all`、参考中心 `guide`、方案管理、备份记录、启动参数、官方文档 |

- 页面类条目继续调用现有 `go(p)`；标题沿用当前显示文案（如 `categories` 中的名称与覆盖标题）。
- 动作类条目：
  - 方案管理 → `show({ type: 'profiles' })`，保留 `aria-label="方案管理"`；
  - 备份记录 → `show({ type: 'history' })`；
  - 启动参数 → `show({ type: 'command' })`；
  - 官方文档 → 沿用带 `href="https://code.claude.com/docs/en/settings-reference"` 的 `<a class="navItem" target="_blank" rel="noreferrer">`，由现有外链拦截统一走 `open_external`。
- 选中态：`page === p || (p === 'mcp' && page === 'servers')`（与现行一致）；去掉 `!search` 条件，使按搜索结果跳到「全部设置」时分组项仍高亮。
- 保留移动端：`menu` 遮罩、`aside.opened` 抽屉与品牌区关闭按钮。

#### 视觉规格（对齐 claude-config `app.css`）

- 侧栏容器：背景 `var(--nav)`（浅色 `#fcfbf9`，深色 `#21201e`），右边框 `1px solid var(--line)`；`aside` 本身不再整体 `padding: 0 15px`，改为子元素内边距。
- 品牌区：高 69px，`padding: 0 22px`，`gap: 10px`；logo 32px；标题「Claude Code」20px / 字重 660 / `letter-spacing: -0.68px` / 无衬线；下方小字「Configure Tool」11.5px / `var(--muted)` / `letter-spacing: .4px`。移除 Georgia 衬线字体。移动端关闭按钮仍隐藏于桌面。
- 搜索按钮 `.quickFind`：外边距 `10px 17px 4px`，高 36px，`1px solid var(--line)` 边框，背景 `var(--surface)`，圆角 8px，`gap: 9px`，`padding: 0 9px 0 11px`，文字 13px `var(--muted)`，左侧 Search 图标 16px；右侧 `kbd` 显示 `Ctrl K`（`margin-left: auto`，边框 `var(--line)`，背景 `var(--paper)`，颜色 `var(--hint)`，圆角 4px，11px）。hover 背景 `var(--hover)`。点击打开搜索面板。
- 导航区：`padding: 0 14px 15px`，`overflow-y: auto`，细滚动条。
- 分组标题 `h3`：11.5px，`letter-spacing: .4px`，`margin: 21px 13px 7px`，颜色 `var(--hint)`，字重 500。
- 导航项 `.navItem`：`min-height: 39px`，`padding: 0 13px`，`gap: 12px`，圆角 8px，`margin: 2px 0`，14px / 字重 500，颜色 `var(--secondary)`；图标 18px、`stroke-width: 1.8`。hover 背景 `var(--hover)`；当前项颜色 `var(--ink)`、背景 `var(--tint)`、字重 600、图标 `stroke-width: 2`。
- 响应式密度沿用 claude-config 阈值：
  - `min-height: 950px`：导航项 42px，分组标题上边距 24px；
  - `max-height: 865px`：导航项 36px、`margin: 1px 0`，分组标题 `margin: 16px 13px 6px`，底部栏 `padding-block: 9px`；
  - `max-height: 800px`：导航项 33px，分组标题上边距 12px，底部栏 `padding-block: 5px`。
  - 只替换旧媒体查询里的**侧栏密度规则**（原 `min-width: 1550px`、`max-height: 900px`、`max-height: 795px and min-width: 921px` 中的 `--sidebar: 254px`、`.navItem`、`.brand`、`.search`、`aside h4`、`aside footer` 等）。这些媒体查询里与侧栏无关的工作区规则（`.setting`、`.columns`、`.group`、`.pageTitle`、`.cardTitle`、`.preview .code` 等）保留原阈值和原位置，不搬家；旧块若只剩工作区规则则保留块头。
  - 宽度断点保持现有值：236px → ≤1270px 212px → ≤1110px 198px → ≤920px 0（移动抽屉 235px，`aside.opened` 显示）。删除与旧侧栏布局绑定的内部覆盖（`aside { padding-inline }`、`.brand { padding-inline / font-size / img width }`、`aside { width }` 视需要保留 mobile 规则），改由新规格统一；`≤1110px` 的 `.navItem { gap: 9px; font-size: 13px }` 可删除（198px 内新规格 14px 文案仍可容纳），其余非侧栏规则保留在各自块中。
- 底部栏 `.navBottom`：`border-top: 1px solid var(--line)`，`padding: 11px 15px`，`gap: 8px`，`display: flex; align-items: center; flex: none`。
  - 检测按钮 `.configSwitch`：`flex: 1`，高 36px，`padding: 0 8px`，圆角 7px，`gap: 9px`，13px `var(--secondary)`，hover `var(--hover)`。状态点 7px 圆点：已检测到（`configDir.exists && !projectConflict`）绿色 `#54a57c` 带光圈；尚未创建（`!exists && !conflict`）琥珀色 `#b99a68`；冲突（`projectConflict`）用 `var(--bad)`。文本显示配置目录标签（见「配置目录检测」），`white-space: nowrap; overflow: hidden; text-overflow: ellipsis`；右侧 ChevronRight 14px、`var(--muted)`、`margin-left: auto`。
  - 主题按钮：32×32 的 `.iconBtn`，浅色显示 Moon、深色显示 Sun（17px），`title`/`aria-label` 为「深色模式」/「浅色模式」，hover `var(--hover)`。

### 二、明暗主题

- 状态与持久化：在 `App` 中 `dark` 状态初始读 `localStorage.getItem('theme') === 'dark'`；模块加载时在渲染前同步设置 `document.documentElement.dataset.theme = dark ? 'dark' : 'light'`，切换时更新属性并写回 `localStorage.theme`（`'dark' | 'light'`）。`try/catch` 包裹存储访问。可选同步 `<meta name="theme-color">`。
- CSS 结构：
  - `:root` 定义浅色 token，并加 `color-scheme: light`；`:root[data-theme='dark']` 覆盖为深色 token，并加 `color-scheme: dark`。
  - 保持现有浅色观感，只把侧栏底色改为 `--nav: #fcfbf9`。新增/整理的语义 token 至少包括：`--paper`（页面背景）、`--nav`（侧栏）、`--surface`（卡片/输入框/弹窗）、`--soft`、`--field`、`--hover`、`--line`、`--faint`、`--text`、`--secondary`、`--muted`、`--hint`、`--accent`、`--accent-strong`、`--accent-border`、`--ink`、`--tint`、`--on-accent`、`--success`、`--bad`、`--overlay`、`--shadow`、`--toast-bg`、`--toast-ink`、`--tooltip-bg`、`--tooltip-ink`、热力图 `--heat-0`…`--heat-4`、正负 diff 背景与文字色。
  - 深色调色板采用 claude-config 的暖色深色：`--text:#f1ede8`、`--secondary:#d0cbc3`、`--muted:#aaa59e`、`--hint:#a29b93`、`--line:#403d39`、`--faint:#393732`、`--accent:#f58562`、`--ink:#ff976f`、`--tint:#4b3128`、`--success:#82d5a4`、`--paper:#1c1b19`、`--nav:#21201e`、`--surface:#272623`、`--soft/--field:#302e2b`、`--hover:#34322f`、`--bad:#ff8a7a`。热力图深色可用 `#302e2b → #4b3128 → #7a4230 → #b5593a → #f58562`。
  - 把 `src/styles.css` 与 `src/editors/editors.css` 所有规则里的字面色值（`styles.css` 约 179 处 hex 及 rgba/box-shadow/渐变；`editors.css` 约 13 处状态色）迁移到 token；规则区不再出现硬编码颜色（`transparent`/`currentColor` 除外）。重点检查：按钮/输入框/下拉、卡片、弹窗与 `::backdrop`、作用域菜单、JSON 编辑器、用量页（进度条、热力图、tooltip、错误/空状态）、参考中心（tabs、卡片、预览框）、扩展文件页、toast、窗口控件（关闭按钮 hover）、滚动条颜色。
  - `editors.css` 的状态提示色（错误/警告/成功药丸与边框）在本次范围内：新增 `--error-*`、`--warn-*`、`--ok-*`（文字、背景、边框）token，浅色保持现有观感，深色使用对应低饱和深底与亮色文字（如错误 `#ff8a7a` / 底 `#4b2a26`、警告 `#e2b56b` / 底 `#4b3b22`、成功 `#82d5a4` / 底 `#243b2d`，可再微调）。
  - `src/editors/*.jsx`、`src/usage.jsx` 没有内联 hex（确认过），只需保证它们用的 class 被 token 化；`src/editors/editors.css` 由 `editors/*.jsx` 引入，需一并检查。
- `index.html` 的 `theme-color` 初始保持浅色值；若在 `App` 中同步，切暗色时更新为深色。

### 三、搜索命令面板

#### 新模块

- `src/search.mjs`（纯 JS，可 Node 测试）：
  - `buildIndex()` 或导出静态索引，条目形如 `{ kind, typeLabel, label, detail, description, iconKey, action }`。
  - 数据来源：
    - **功能**：`navigation.mjs` 中的所有页面条目（含一句话说明），以及 4 个动作（方案管理、备份记录、启动参数、官方文档）。空查询时只列出「功能」与「操作」。
    - **设置**：`fields`（来自 `fields.jsx` 的导出于 `search.jsx` 组装）或 `shared/catalog.mjs` 的 `entries`，类型标签「设置」。为可测试性，`search.mjs` 只依赖纯数据（`navigation.mjs`、`shared/catalog.mjs`、`src/guide.mjs`；`fields` 数据如需拆出则提供纯数据模块）。实现时确保 Node 测试可直接导入 `search.mjs`。
    - **变量**：`envVars` 的每个环境变量只索引一次，类型标签「变量」，不要同时从参考中心的 `envEntries()` 再索引一遍。设置字段里的 `env` 字段本身仍可作为一条「设置」结果（跳到环境变量设置页）。
    - **参考中心**：`guide.json` 的 `docs`（文档）、`commands`（会话命令）、`cli`（终端命令）、`flags`（CLI 参数）、`events`（Hook 事件）；`env` 分页内容已由「变量」覆盖，不重复索引。
  - 匹配与排序（对齐 claude-config）：对 `label`/`detail` 做精确（0）、前缀（1）、包含（2）打分，`description` 包含记 3；支持多词包含；匹配结果按分数排序，限制 80 条；空查询显示功能与操作。
  - 每个结果携带 `action` 描述（由 `search.jsx` / `App` 注入实际回调，或返回 `{type, payload}` 由 App 分派）。

- `src/search.jsx`：`SearchDialog` 组件，复用 `ui.jsx` 的 `Modal`（title「搜索设置、命令和文档」）。
  - `.find-box` 搜索输入（autoFocus，placeholder「输入功能名称、设置键或命令…」）；`.results` 列表，每项左侧图标、中间主标签 + `<small>` 次标签（设置键/命令名）、右侧类型标签；选中项高亮。
  - 键盘：↑/↓ 循环选择（`preventDefault`），Enter 执行当前项，Esc 关闭（由 `Modal` 的 cancel/外部关闭处理），输入法组合中（`isComposing`）忽略 Enter/方向键；选中项 `scrollIntoView({ block: 'nearest' })`；无结果提示「没有匹配项，试试「模型」或 permissions。」
  - 点击结果项执行动作并关闭面板；移动端同时关闭侧栏抽屉。

#### 触发与跳转

- 侧栏搜索框改为 `.quickFind` 按钮：点击打开面板。
- 全局快捷键（`App` 的 keydown effect）：
  - `Ctrl/⌘+K` 或非输入焦点下的 `/`：阻止默认行为并打开面板（`modal`/`expand` 打开时不触发）。
  - 原 `/` 聚焦侧栏输入框、`Escape` 清空搜索的逻辑移除/调整；保留 `Escape` 在非输入时清空当前过滤词。移动端不再因为 `/` 自动打开侧栏。
- 结果跳转：
  - 功能页 → `go(page)`。
  - 设置项 → 选择目标作用域（当前为 `standard` 则用当前，否则用 `last` 标准作用域），打开页面 `all`，并以该项 `key` 设置 `search`（沿用现有 `queryFields` 过滤与页面标题里的“搜索结果 · 清除”芯片）。模式切回可视化。
  - 变量（环境变量）→ 打开参考中心 `guide` 的 `env` 分页并带入查询（变量名）。
  - 参考中心条目 → `guide` 对应分页（`docs`/`commands`/`cli`/`flags`/`events`）并带入查询（`name` 或 `title`）。
  - 操作 → `show({ type: 'profiles'|'history'|'command' })`；官方文档 → 打开外链（与侧栏同一处理，优先 `openExternal`，浏览器环境回落 `window.open`/location）。
- `Guide` 支持初始状态：`Guide({ notify, initial })`，`initial = { tab, q }`；在 `App` 中增加 `guideInitial` 状态，取值为 `{ tab, q, seq }`，每次从搜索面板跳转时 `seq` 递增，`Guide` 以 `${tab}|${q}|${seq}` 作 key——这样重复搜索同一变量/同一命令仍会重新挂载并应用初始查询。`ReferenceList` 接收 `initialQuery` 初始化本地 `query`；仅首个选中的分页应用 initial（对齐 claude-config 的 `GuideBody` 做法），之后手动切换分页、清空或修改查询都只影响 `Guide` 内部状态，不写回 `App` 的 `guideInitial`。
- 通过侧栏「参考中心」或任何非搜索面板的方式进入 `guide` 时，清空 `guideInitial`（`seq` 清零、传给 `Guide` 的 `initial` 为 `undefined`），因此侧栏点击始终回到默认的「文档目录」空查询；离开 `guide` 或其他 `go()` 导航也会清空。
- 现有 `queryFields` 匹配逻辑不改；`search` 状态仍被 `Form` 使用。

### 四、配置目录检测

#### Rust 端

- `locations.rs`：
  - `Locations` 增加 `config_source: &'static str`（或枚举）字段：构造时按优先级判定——
    - 传入 `home_override` → `"home"`（`--home` 测试模式，忽略 `CLAUDE_CONFIG_DIR`）；
    - 否则设置 `CLAUDE_CONFIG_DIR` → `"env"`；
    - 否则 → `"default"`。
  - 新增只读检测方法（不放错误路径）：用 `fs::symlink_metadata` 判断路径是否存在/是否为普通目录（不跟随符号链接；出错或不存在一律视为 `false`，不返回 Err）。
- `models.rs`：新增序列化结构（camelCase）：
  ```rust
  #[derive(Debug, Clone, Serialize)]
  #[serde(rename_all = "camelCase")]
  pub struct PathInfo {
      pub path: String,
      pub exists: bool,
  }

  #[derive(Debug, Clone, Serialize)]
  #[serde(rename_all = "camelCase")]
  pub struct EnvironmentInfo {
      pub config_dir: PathInfo,
      pub config_source: String, // "default" | "env" | "home"
      pub project: PathInfo,
      pub project_conflict: bool,
      pub policy_dir: PathInfo,
      pub data_dir: PathInfo,
  }
  ```
  `StateResponse` 增加 `environment: EnvironmentInfo` 字段，并更新手工 `Serialize`（从 5 个字段变 6 个字段，字段名 `environment`）。
- `store.rs::state()`：用 `self.loc` 构造 `EnvironmentInfo`：
  - `config_dir` = `user_dir`；
  - `project` = `self.loc.project`；
  - `project_conflict` = `self.loc.project_conflicts_with_user()`；
  - `policy_dir` = `self.loc.policy_dir`；
  - `data_dir` = `self.loc.private_dir`（`.ccct`）。
  每次 `get_state` 及所有返回 state 的命令都会带上最新检测结果，无需新命令。
- 示例 JSON：
  ```json
  "environment": {
    "configDir": { "path": "/home/u/.claude", "exists": true },
    "configSource": "default",
    "project": { "path": "/home/u/work", "exists": true },
    "projectConflict": false,
    "policyDir": { "path": "/etc/claude-code", "exists": true },
    "dataDir": { "path": "/home/u/.ccct", "exists": true }
  }
  ```

#### 前端展示

- 侧栏底部按钮：
  - 显示标签：`configSource === 'default'` 时显示 `~/.claude`；其他来源显示 `environment.configDir.path`（过长省略，`title` 放完整路径与状态说明）。`title`/`aria-label` 至少包含「配置目录检测」。
  - 状态点规则见「视觉规格」；`title` 附来源与状态文案（如「默认位置 · 已检测到」）。
  - 点击 → `show({ type: 'location' })`。
  - 前端兜底：若 `state.environment` 缺失（旧 mock），从 `scopes.user.path` 推导 `configDir`（去掉末尾 `settings.json` / 分隔符），`projectConflict: false`，其余字段为空；保证不崩溃。
- 升级 `secondary.jsx` 的 `case 'location'` 弹窗：
  - 标题改为「配置目录」，副标题保留当前作用域名称。
  - 信息分区（每行路径 + Copy 按钮，可复用现有 `Copy` 组件）：
    1. 用户配置目录：路径、来源说明（「默认位置」/「环境变量 CLAUDE_CONFIG_DIR」/「测试模式（--home）」）、状态（「已检测到」/「尚未创建」）。
    2. 当前目标文件：`disk.path` + 是否存在（沿用现有“目标文件”行，改名「当前配置文件」也可）。
    3. 当前项目目录：`state.project` + `切换项目目录…` 按钮；当 `projectConflict` 为真时显示醒目警告（文案与 `PROJECT_CONFLICT` 一致：「项目目录与用户配置目录重合，请切换项目目录后再编辑项目级配置。」）。
    4. 托管策略目录：`policyDir.path` + 存在状态 + Copy。
    5. 数据目录：`dataDir.path` + 存在状态 + Copy，附一句说明（方案、备份与用量数据存放位置）。
  - 保留原 `chooseProject` 切换行为与提示文案；`Operations` 需接收 `environment` 或从 `state.environment` 读取。
- 顶部栏 `.filePath` 按钮继续打开该弹窗，行为不变。

## 测试与验证

- **Node 单元测试**（新增 `tests/search.test.mjs`，并加入 `package.json` 的 `test:unit`）：
  - 搜索索引包含功能/设置/参考中心/变量/操作条目；环境变量在索引中只出现一次；精确、前缀、包含排序；空查询只返回功能与操作；限制上限与无结果。
  - `navigation.mjs` 分组覆盖全部 29 项且无重复。
  - `Guide` 初始分页与初始查询（可用 `react-dom/server` 渲染检查，或对 `filterEntries` 与 initial 处理做单测）；重复相同搜索因 `seq` 变化能重新应用初始查询；无 initial 时默认「文档目录」。
- **Rust 测试**（`src-tauri/tests/store_tests.rs` 或 `validation_tests` 邻近）：
  - `environment` 字段出现在 `state()` 序列化结果中，路径与当前 `Locations` 一致；
  - 默认、`CLAUDE_CONFIG_DIR`、`--home` 三种来源的 `configSource` 与 `configDir` 路径正确（`--home` 忽略环境变量）；
  - 临时目录创建/删除后 `exists` 准确；项目与用户目录冲突时 `projectConflict` 为真；
  - 检测不跟随符号链接造成崩溃或错误。
- **UI 流程测试**（`tests/ui.mjs`）：
  - mock `initial()` 增加 `environment` 对象。
  - 新增步骤：点击侧栏搜索按钮或发送 Ctrl+K，输入设置名/命令，断言结果列表与 Enter 跳转（设置跳到「全部设置」并显示过滤芯片；参考内容跳到参考中心对应分页并带入查询）；Esc 关闭。
  - 新增步骤：主题切换按钮切换 `document.documentElement.dataset.theme` 为 `dark`，`localStorage.theme === 'dark'`，重载后仍为 dark，可切回 light。
  - 新增步骤：底部配置目录检测按钮显示 `~/.claude`（mock 的 default 来源），点击打开「配置目录」弹窗，包含用户配置目录/项目目录/数据目录，复制与切换项目按钮存在。
  - 既有步骤（常用设置、方案管理、备份记录、导入导出、作用域切换、外部链接拦截）继续通过；`window.__t.click('备份记录')` 等文本查找保持可用。
- **手动验证**：`npm run dev:renderer` 与 `./src-tauri/target/debug/ccct --home ... --project ...`（隔离目录）检查浅/深两套主题下表单、弹窗、JSON 编辑器、概览图表、参考中心、扩展文件、侧栏窄高度断点。
- **完成前必须运行**：`npm test`、`npm run build:renderer`、`npm run test:ui`（若环境有 Chromium）。

## 文档

- 更新 `README.md` 的功能说明：侧栏分组与命令面板搜索（`Ctrl/⌘+K`、`/`）、明暗主题切换、底部配置目录检测。
- 更新 `CLAUDE.md` 中关于前端结构/搜索/侧栏的描述（如涉及「前端结构」段落）。
- 不需要更新 `data/`、`scripts/` 或 `src/reference.json`。

## 留给实现者的决定

- token 的具体命名与组织（满足两套主题与无规则内字面色值即可）。
- 搜索索引的字段拆分与 `fields` 数据的纯模块导出方式（保证 Node 可直接测试）。
- 弹窗行的具体排版、空/加载状态细节与复制反馈文案。
- 状态点三种颜色在深色主题下的最终取值与过渡细节。
- 搜索面板结果项的辅助说明文案（每个功能页的一句话说明可自行拟定）。
