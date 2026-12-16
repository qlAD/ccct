# 用量统计与首页 Token 热力图设计

日期：2026-12-16
状态：待批准

## 背景与目标

CCCT 目前只管理配置，不展示 Claude Code 的实际使用情况。本功能从本机 Claude Code 会话记录中汇总 token 与请求数据：

1. 新增侧栏「概览」，作为应用打开后的默认首屏，展示核心指标与最近 12 个月的 token 热力图。
2. 新增侧栏「用量统计」页，展示可切换时间范围的核心指标、token 构成、按日趋势，以及按模型、项目、会话的明细。
3. 所有数据只在本机读取、聚合与展示；不读取或展示对话正文，不联网，不新增运行时依赖。

用户已选择方案 B：打开后进入独立「概览」首屏，常用设置改为侧栏一项。

## 非目标

- 不做费用估算：模型定价随供应商、订阅和第三方网关变化，离线快照不可靠。可后续单独设计。
- 不读取 `~/.claude/stats-cache.json`：它并非所有环境都会生成，字段与时间范围有限。
- 不展示提示词、回复正文、工具输入输出；不提供导出。
- 不引入图表库；热力图与趋势图用 React + CSS/SVG 实现。
- 不改动现有 15 个配置作用域的读写协议、校验与备份逻辑。

## 约束

- 沿用现有栈：Rust 后端聚合与缓存，React 前端渲染；数据来自 Tauri invoke 命令，不监听端口、不联网。
- 遵守 `--home` / `CLAUDE_CONFIG_DIR` 隔离语义：会话记录位于用户配置目录下的 `projects/`（`--home` 模式下为 `<home>/.claude/projects`，且忽略 `CLAUDE_CONFIG_DIR`）。
- 安全边界沿用 `fsutil` 思路：不跟随符号链接目录或文件、只读普通文件、单行长度上限、忽略损坏行、不因单个坏文件中断整体统计。
- 缓存写入现有 `~/.ccct/ccct.db`（`0600`、WAL），需要版本化迁移，不影响已有方案与备份。
- 界面与文案均为中文；风格沿用现有暖色纸张感（`--accent: #cb603f`）与卡片布局；支持窄屏与 `prefers-reduced-motion`。

## 方案对比

### 方案 1：解析 JSONL 转录 + SQLite 增量缓存（采用）

递归读取 `<claude_dir>/projects/**/*.jsonl`，逐行流式解析 `assistant` 记录的 `message.usage`，按 `message.id` 去重后写入 `ccct.db` 的 `usage_events`，同时按文件记录扫描偏移、大小、mtime 与前缀哈希做增量扫描。查询时在 SQLite 中按本地日期聚合。

- 优点：数据完整（可细分输入/输出/缓存写入/缓存读取、模型、项目、会话、时间），不依赖 Claude Code 是否生成额外缓存文件；增量扫描让后续启动只需读取新增字节。
- 代价：需要自己处理大文件、重复记录与增量缓存；首次扫描启动稍慢（放到后台线程，不阻塞首屏）。

### 方案 2：只读 `~/.claude/stats-cache.json`

- 优点：实现最简单。
- 缺点：文件可能不存在（本机当前即不存在），且只含粗粒度日/模型聚合，无法提供请求数、会话数、项目拆分与缓存细分；放弃。

### 方案 3：每次启动全量扫描 JSONL，不落缓存

- 优点：无需 SQLite 迁移。
- 缺点：会话日志可达数十 MB，每次切页/切时间范围都全量解析会很慢；放弃。

## 后端设计

### 模块与路径

新增 `src-tauri/src/usage.rs`（扫描、解析、聚合与响应模型），由 `commands.rs` 暴露命令；`Locations` 增加公开字段 `user_dir: PathBuf`（即 `CLAUDE_CONFIG_DIR` 或 `<home>/.claude`），供扫描器定位 `projects/`。`database.rs` 负责 schema v2 迁移。

### SQLite schema v2

`SCHEMA_VERSION` 从 1 升到 2；迁移在现有 v1 迁移之后单独执行，保留 `profiles`、`backups` 与非空数据库现有内容，并更新 `meta.schema_version`。

```sql
CREATE TABLE IF NOT EXISTS usage_files (
  path TEXT PRIMARY KEY,
  size INTEGER NOT NULL,
  mtime_ms INTEGER NOT NULL,
  offset INTEGER NOT NULL,
  prefix_hash TEXT NOT NULL,
  default_project TEXT NOT NULL,
  default_session TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS usage_events (
  file_path TEXT NOT NULL,
  event_key TEXT NOT NULL,
  ts_ms INTEGER NOT NULL,
  day TEXT NOT NULL,              -- 本地日期 YYYY-MM-DD，扫描时按系统时区计算
  model TEXT NOT NULL,
  project TEXT NOT NULL,          -- cwd 优先，缺失时用目录名回退
  session_id TEXT NOT NULL,
  input_tokens INTEGER NOT NULL,
  output_tokens INTEGER NOT NULL,
  cache_creation_tokens INTEGER NOT NULL,
  cache_read_tokens INTEGER NOT NULL,
  PRIMARY KEY (file_path, event_key)
);
CREATE INDEX IF NOT EXISTS idx_usage_events_day ON usage_events(day);
```

- `event_key` 优先取 `message.id`，其次 `requestId`，再其次行内 `uuid`；都缺失则跳过该行。
- 事件按文件存储（主键含 `file_path`），每个文件的删除/重扫只影响自己的行；查询时用窗口函数按 `event_key` 全局去重，同一 key 取 token 总和最大的一行（并列时按 `file_path` 稳定排序），保证跨文件重复记录只计一次请求，且删除其中一个文件不会误删另一文件仍存在的事件。
- 同一文件内同一 `event_key` 再次出现且 token 总和更大时覆盖旧行（兼容流式中间态），否则保留原值。
- 每次扫描完成目录遍历后做磁盘对账：当前 `projects/` 下已不存在的文件（被清理、删除、改名或改为符号链接，以及来自先前 `CLAUDE_CONFIG_DIR` 的缓存）会从 `usage_files` 与 `usage_events` 中移除，使统计始终反映当前配置目录的现有日志；用户删除会话日志后统计也随之消失，不残留历史元数据。
- 本地日期 `day` 由 `ts_ms` 用 `chrono::Local` 计算。测试通过本地时间构造时间戳，避免依赖运行环境时区。

### 数据来源与解析规则

- 扫描 `<user_dir>/projects`，递归包含普通子目录（如 `<project>/<session>/subagents/*.jsonl`），最大深度 6；忽略符号链接目录/文件与非 `.jsonl` 文件；根目录不存在视为空统计，不报错。
- 逐文件流式按行读取（`BufReader`），单行超过 8 MiB 跳过并继续；非 UTF-8 或非法 JSON 行忽略；文件不可读时跳过并记入 `warnings` 汇总（不暴露堆栈）。
- 仅处理 `type == "assistant"` 且 `message.usage` 为对象的行；要求 `timestamp` 可解析为 RFC3339。读取字段：`timestamp`、`sessionId`（或 `session_id`）、`cwd`、`message.id`、`message.model`、`message.usage.{input_tokens, output_tokens, cache_creation_input_tokens, cache_read_input_tokens}`、顶层 `requestId`、`uuid`。缺失 token 字段按 0，负数/非数字按 0。
- 项目归属：优先该行 `cwd`；缺失时回退为 `projects/` 下第一层目录名（保持 Claude Code 编码名原样展示即可，不强行解码）。会话归属：该行 `sessionId`，缺失时回退为文件名（去 `.jsonl`）。
- 模型缺失记为 `unknown`。顶层 `cost-state`、`api-request` 等与标准格式无关的记录一律忽略。
- 总 token 定义：`input_tokens + output_tokens + cache_creation_input_tokens + cache_read_input_tokens`。缓存命中率 = `cache_read / (input + cache_creation + cache_read)`，分母为 0 时返回 null。请求数 = 去重后的事件数；会话数 = 区间内不同 `session_id` 数。

### 增量扫描

- 对每个文件 `stat` 得到 `size` 与 `mtime_ms`：
  - 无缓存记录、文件变短或 `prefix_hash`（文件开头最多 4096 字节的 SHA-256）变化：删除该 `file_path` 的旧事件，从偏移 0 全量重解析。
  - `size` 与 `mtime_ms` 都未变：跳过。
  - `size` 变大且前缀哈希一致：从已记录的字节偏移继续解析新增内容。
  - 其他情况（例如大小不变但 mtime 变化）：按全量重解析处理。
- 只消费到最后一个完整换行符，未写完的尾行不推进 `offset`，下次再读，避免追加过程中丢行或重复。
- 每个文件的「删除旧事件 + 插入新事件 + 更新 `usage_files`」在一个 SQLite 事务内完成；插入事件用 `INSERT ... ON CONFLICT(file_path, event_key) DO UPDATE ... WHERE 新总token >= 旧总token`。目录遍历后对已消失文件执行同样的删除事务。
- 扫描与聚合放到 `tauri::async_runtime::spawn_blocking`（通过 `AppHandle` 获取 `AppState`），不阻塞窗口主线程；数据库访问仍走 `AppState` 现有互斥锁。

### 命令与响应

新增 Tauri 命令 `get_usage_stats(days: Option<u32>) -> UsageStats`；`days` 为 `None` 或 0 表示全部时间，正数表示含今天在内的最近 N 天。`core.mjs` 增加 `getUsageStats(days)` 封装。每次调用都先做一次增量扫描再查询（文件未变时很快），刷新按钮只是重新调用。

响应（camelCase JSON）：

```jsonc
{
  "range": { "days": 30, "start": "2026-11-17", "end": "2026-12-16" }, // days=null 表示全部
  "summary": {
    "requests": 0, "sessions": 0,
    "inputTokens": 0, "outputTokens": 0,
    "cacheCreationTokens": 0, "cacheReadTokens": 0,
    "totalTokens": 0, "cacheHitRate": 0.42 // 分母为 0 时为 null
  },
  "daily": [
    // 区间内每个本地日期连续一条（含零值日），至少包含今天
    { "date": "2026-12-16", "requests": 0, "sessions": 0,
      "inputTokens": 0, "outputTokens": 0,
      "cacheCreationTokens": 0, "cacheReadTokens": 0, "totalTokens": 0 }
  ],
  "heatmap": {
    "start": "2025-12-11", "end": "2026-12-16", // 连续 371 天（53 周），含今天；未来无日期
    "days": [ /* 与 daily 相同结构，无数据日期补零 */ ]
  },
  "models": [ /* { name, requests, sessions, ...token 字段, totalTokens } 按 totalTokens 降序 */ ],
  "projects": [ /* { name, requests, sessions, ...token 字段, totalTokens } 按 totalTokens 降序 */ ],
  "sessions": [
    // 最近活跃优先，最多 100 条；summary.sessions 为区间内真实会话总数
    { "sessionId": "...", "project": "...", "firstAt": 0, "lastAt": 0,
      "requests": 0, "inputTokens": 0, "outputTokens": 0,
      "cacheCreationTokens": 0, "cacheReadTokens": 0, "totalTokens": 0 }
  ],
  "warnings": []
}
```

- `daily` 在 `days=None` 时从最早事件当天到今天；没有任何事件时返回仅含今天的单日零值。
- `heatmap` 固定为截止今天的最近 371 个本地日期，与所选 `days` 无关，供首屏热力图直接使用。
- 聚合 SQL 只返回统计数字，不返回正文或文件路径；`sessions` 仅返回会话 ID、项目与数字。

## 前端设计

### 导航与首屏

- `main.jsx` 的 `nav` 顶部新增两项：`overview`（图标 `LayoutDashboard`，标题「概览」）与 `usage`（图标 `ChartColumn`，标题「用量统计」）。默认 `page` 从 `common` 改为 `overview`；进入应用后立即请求 `getUsageStats(365)`（最近 12 个月）。
- 概览与用量页不绑定配置作用域：顶栏只保留移动端菜单按钮、页面上下文与刷新按钮，隐藏作用域选择器、文件路径与导入/导出/保存/应用按钮；配置页顶栏保持原样。
- 侧栏搜索框仍保留；在概览/用量页开始输入搜索词时，自动切回当前/上次配置作用域并沿用现有搜索结果视图，避免标题显示「搜索结果」却渲染统计页。
- 点击侧栏配置分类或顶栏作用域选择器仍按现有逻辑进入配置页，草稿状态不受影响。

### 概览页（`Overview`）

- 标题「概览」，副标题说明数据来自本机 Claude Code 会话记录。
- 四张核心指标卡（对应最近 12 个月）：总 Token（附输入/输出/缓存写入/缓存读取拆分）、请求数、会话数、缓存命中率。数字用紧凑格式（`<1000` 原样，其余 `1.2K` / `3.4M` / `1.1B`，悬停或标题显示精确值）。
- Token 热力图卡片：
  - 按周一至周日 7 行、约 53 列排列，列为周；日期范围使用后端 `heatmap` 字段，末列只绘制到今天。月份标签标在每月首日所在周上方；左侧显示「一 / 三 / 五」等星期提示。
  - 色阶按当日总 token 分 5 档（0 为浅灰，其余使用现有 accent 暖橙色由浅到深）；按区间内最大值分档，全空时全部为 0 档。
  - 悬停或键盘聚焦单元格显示浮层：日期、总 Token、请求数、输入/输出/缓存写入/缓存读取明细；图例标注「少 → 多」。
  - 卡片头部提供刷新按钮与「查看用量明细」入口（跳到用量统计页）；空数据显示空白网格与引导文案（说明扫描路径与尚无记录）。
  - 窄屏时热力图区域横向滚动，不挤压主布局。
- 概览页加载中显示占位骨架/加载文案；失败显示错误信息与重试按钮。

### 用量统计页（`UsagePage`）

- 顶部时间范围切换：近 7 天 / 近 30 天 / 近 90 天 / 近 12 个月 / 全部；默认近 30 天。切换时调用 `getUsageStats(days)`，保持上次数据并显示轻量加载状态。
- 核心指标卡与概览一致，按所选范围计算；额外展示 token 构成条（输入 / 输出 / 缓存写入 / 缓存读取的占比与精确数值）。
- 按日趋势：用 CSS/SVG 绘制每日总 token 柱状图（7 天/30 天/90 天显示柱，365 天与全部时间可自动变密或按周聚合——具体由实现决定并在标题注明），悬停显示日期、token 拆分与请求数。
- 明细表格三块：按模型、按项目、按会话。模型与项目每行显示名称、请求数、总 token、占比条与四类 token 拆分（窄屏允许横向滚动或换行）；会话表显示短会话 ID（完整 ID 作 title）、项目、最近活跃时间、请求数、总 token，并注明仅展示最近 100 个会话及区间总会话数。
- 页面顶部也有刷新按钮；空数据、加载、错误状态同概览页。所有数值中文格式化（千分位精确值、紧凑值）。

### 代码组织

- `src/core.mjs`：新增 `getUsageStats(days)`。
- 新增 `src/usage.jsx`：`Overview`、`UsagePage`、热力图、指标卡、趋势图与明细分块组件；纯展示组件接收数据与回调。
- 新增 `src/usage.mjs`：纯函数（`formatTokens`、`formatPercent`、`buildHeatmapWeeks`、颜色分档、按日数据补零/周聚合等），便于 Node 单测。
- `src/styles.css`：追加统计页样式与响应式规则；沿用现有 CSS 变量、卡片圆角与字体，不引入新字库或库。

## 测试与验证

- Rust 新增 `src-tauri/tests/usage_tests.rs`（全部使用临时目录与 `--home` 语义）：
  - 基本聚合：输入/输出/缓存写入/缓存读取、总 token、请求数、会话数、缓存命中率、模型/项目/日/会话分组。
  - 去重：同一 `message.id` 多行只计一次；更新为更大 token 值时覆盖。
  - 增量扫描：追加完整行后二次扫描结果正确且不重复；尾部未换行行不消费；截断或改写文件后重解析；mtime/size 不变跳过；文件消失后再次扫描其事件被移除；同一 `event_key` 出现在两个文件时只计一次，删除其中一个文件后仍保留另一份。
  - 嵌套 subagent 文件、损坏行/非法 JSON 被忽略、`projects/` 不存在返回空统计、符号链接目录/文件被跳过。
  - 时间范围过滤（7/30 天与全部）、heatmap 371 天连续且补零、sessions 最多 100 条但总数正确。
  - schema v1 → v2 迁移保留原有 profiles/backups 并创建用量表；重新打开数据库幂等。
- Node 新增 `tests/usage.test.mjs`（加入 `package.json` 的 `test:unit`）：`formatTokens`、热力图周网格与分档、空状态、概览/用量页渲染（esbuild + `renderToStaticMarkup`，参照 `editors.test.mjs`）。
- 更新 `README.md` 的简介、功能范围与数据/隐私边界说明；不修改 15 个作用域相关文档语义。
- 验证命令：`npm test`、`npm run build:renderer`；Rust/命令改动后编译通过。

## 待实现者决定

- 趋势图在 365 天/全部时间下的具体降采样方式（按周聚合或细柱）与 SVG/CSS 选择。
- 热力图浮层定位实现（纯 CSS 或少量 React 状态），需保证键盘可访问与窄屏不溢出。
- 精确的指标卡排版、表格列宽与断点细节，遵循现有 `styles.css` 的视觉语言。
