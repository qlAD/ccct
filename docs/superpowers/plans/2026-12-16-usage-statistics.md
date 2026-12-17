# 用量统计与首页 Token 热力图 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 从本机 Claude Code 会话日志增量汇总 token 与请求统计，打开应用即进入带 Token 热力图与核心指标的「概览」首屏，并提供可切换时间范围的「用量统计」明细页。

**Architecture:** Rust 后端新增 `usage.rs`：流式解析 `<claude_dir>/projects/**/*.jsonl` 的 assistant `usage` 记录，按文件增量缓存到 `ccct.db`（schema v2，按文件存事件、查询时按 `event_key` 全局去重），再通过异步 Tauri 命令 `get_usage_stats(days)` 返回聚合结果。React 前端新增 `usage.mjs` 纯函数与 `usage.jsx` 页面组件，主入口改为默认渲染「概览」，侧栏新增「概览」「用量统计」两项；热力图与趋势图用 CSS/SVG 实现。

**Tech Stack:** Tauri 2、Rust 2021（rusqlite、serde、chrono、sha2）、React 19、Vite 7、node:test + esbuild + react-dom/server 渲染测试。

**Spec:** `docs/superpowers/specs/2026-12-16-usage-statistics-design.md`

## Global Constraints

- 不联网、不监听端口、不新增运行时依赖（不加图表库或日期库）；统计只读取并缓存元数据与 token 数字，不读取/展示/存储对话正文。
- 不改动现有 15 个配置作用域的读写协议、校验、备份与方案逻辑；`ccct.db` 迁移必须保留已有 `profiles`、`backups` 与 `meta`，`SCHEMA_VERSION = 2`。
- 路径语义：`--home` 模式下用户目录为 `<home>/.claude` 且忽略 `CLAUDE_CONFIG_DIR`；否则尊重 `CLAUDE_CONFIG_DIR`，默认 `<home>/.claude`。会话日志位于 `<user_dir>/projects/`。
- 安全与健壮性：跳过符号链接目录/文件与非普通文件；单行上限 8 MiB；非法 UTF-8/JSON、缺失字段、`projects/` 不存在均不报错；单个坏文件跳过并计入 `warnings`。
- 增量缓存规则：文件大小/前缀哈希变化或截断则整文件重解析；仅追加且前缀一致则从偏移继续；只消费完整换行结尾的行；已消失或切换配置目录后不在当前 `projects/` 下的缓存文件与事件必须删除（磁盘对账）。
- 去重规则：`event_key` 依次取 `message.id`、`requestId`、行内 `uuid`；同一文件同一 key 取 token 总和更大的记录；查询时跨文件按 `event_key` 全局去重取 total 最大行（并列按 `file_path` 升序）。
- 统计口径：总 token = input + output + cache_creation + cache_read；缓存命中率 = cache_read / (input + cache_creation + cache_read)，分母 0 为 `null`；请求数 = 去重后事件数；会话数 = 不同 `session_id` 数；热力图固定截止今天的最近 371 个本地日期；`sessions` 明细最多 100 条按 `last_at` 降序。
- 界面全中文，沿用 `styles.css` 的暖色变量与卡片风格，窄屏可用，支持 `prefers-reduced-motion`。
- 遵循用户全局 Git 规则：工作分支为 `feature/usage-statistics`（已从 `origin/develop` 切出）；未经用户明确要求**不执行 git commit / push / PR / tag**，因此下列任务的收尾步骤只运行测试验证，不包含提交命令。

## Review Focus

- 正在追加写入的日志尾行没有换行时不能被吞掉，补全后下次扫描能计入且不重复。
- 同一响应多内容块（同 `message.id` 多行）或跨文件同 `event_key` 只计为一次请求，且删除其中一个文件不误删另一文件仍存在的事件。
- 超长行、非法 JSON、缺失 `usage`/时间戳、`projects/` 不存在或符号链接不能导致扫描报错或计入脏数据。
- 删除日志或切换 `CLAUDE_CONFIG_DIR` 后统计不再包含旧缓存文件的数据。
- 首次扫描中、空数据、后端错误时界面显示明确状态（加载/空引导/可重试错误），不渲染 NaN、undefined 或崩溃。

---

### Task 1: Locations 暴露用户配置目录 + SQLite schema v2 迁移

**Files:**
- Modify: `src-tauri/src/locations.rs:41-118`
- Modify: `src-tauri/src/database.rs:8`、`src-tauri/src/database.rs:40-77`
- Create: `src-tauri/tests/usage_tests.rs`（后续任务继续追加测试）

**Interfaces:**
- Produces: `Locations.user_dir: PathBuf`（`CLAUDE_CONFIG_DIR` 或 `<home>/.claude`）；`database::open` 自动把 schema 从 v1 迁到 v2，创建 `usage_files`、`usage_events` 表与 `idx_usage_events_day` 索引。

- [ ] **Step 1: 写失败测试**

在 `src-tauri/tests/usage_tests.rs` 创建：

```rust
use ccct_lib::catalog::Catalog;
use ccct_lib::database;
use ccct_lib::locations::Locations;
use ccct_lib::store::Store;
use rusqlite::Connection;
use std::fs;
use std::path::PathBuf;
use tempfile::TempDir;

#[test]
fn locations_expose_claude_user_dir() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path().join("home");
    let project = dir.path().join("proj");
    fs::create_dir_all(&home).unwrap();
    fs::create_dir_all(&project).unwrap();
    let loc = Locations::new(&project, Some(&home));
    assert_eq!(loc.user_dir, home.join(".claude"));
}

#[test]
fn schema_v2_migration_preserves_v1_data_and_is_idempotent() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path().join("home");
    let project = dir.path().join("proj");
    fs::create_dir_all(&home).unwrap();
    fs::create_dir_all(&project).unwrap();
    let loc = Locations::new(&project, Some(&home));
    fs::create_dir_all(&loc.private_dir).unwrap();
    // 手工构造 v1 数据库
    let db = loc.private_dir.join("ccct.db");
    {
        let conn = Connection::open(&db).unwrap();
        conn.execute_batch(
            "CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
             CREATE TABLE profiles (id TEXT PRIMARY KEY, scope TEXT NOT NULL, name TEXT NOT NULL, value_json TEXT NOT NULL, updated_at TEXT NOT NULL, created_at TEXT NOT NULL);
             CREATE TABLE backups (id TEXT PRIMARY KEY, scope TEXT NOT NULL, target_digest TEXT NOT NULL, project_key TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, created_ms INTEGER NOT NULL, existed INTEGER NOT NULL, snapshot_json TEXT NOT NULL, checksum TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'native');
             INSERT INTO meta(key, value) VALUES ('schema_version','1');
             INSERT INTO profiles(id, scope, name, value_json, updated_at, created_at)
               VALUES ('p1','user','旧方案','{}','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z');",
        ).unwrap();
        conn.pragma_update(None, "user_version", 1).unwrap();
    }
    let conn = database::open(&loc.private_dir).unwrap();
    let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
    assert_eq!(version, 2);
    let profiles = database::query_profiles(&conn).unwrap();
    assert_eq!(profiles.len(), 1);
    assert_eq!(profiles[0].name, "旧方案");
    let has_tables: i64 = conn
        .query_row("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name IN ('usage_files','usage_events')", [], |r| r.get(0))
        .unwrap();
    assert_eq!(has_tables, 2);
    drop(conn);
    let reopened = database::open(&loc.private_dir).unwrap();
    assert_eq!(database::query_profiles(&reopened).unwrap().len(), 1);
    // 新库也直接是 v2 且可被 Store 初始化
    let fresh_home = dir.path().join("fresh-home");
    fs::create_dir_all(&fresh_home).unwrap();
    let fres = Locations::new(&project, Some(&fresh_home));
    let fresh = database::open(&fres.private_dir).unwrap();
    let fresh_version: i64 = fresh.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
    assert_eq!(fresh_version, 2);
    let catalog = Catalog::load();
    Store::new(&fresh, &fres, &catalog).initialize().unwrap();
}
```

此时 `database.rs` 仍为 v1，两个测试会因 `Locations` 无 `user_dir` 字段（编译失败）以及迁移后 `user_version` 仍为 1 / 缺 `usage_*` 表而失败。

- [ ] **Step 2: 运行测试确认失败**

Run: `cargo test --manifest-path src-tauri/Cargo.toml --test usage_tests`
Expected: 编译失败（`Locations` 无 `user_dir` 字段），或迁移断言失败。

- [ ] **Step 3: 实现 Locations.user_dir 与迁移**

`locations.rs`：`Locations` 增加 `pub user_dir: PathBuf`，`Locations::new` 中在计算 `user_dir` 后同时保留该路径（`user_dir` 已是现有局部变量，用于约定 `targets`）。构造 `Self` 时填入。

`database.rs`：
- `pub const SCHEMA_VERSION: i64 = 2;`
- `migrate` 按版本逐级迁移：`if current < 1 { ...现有 v1 建表...; conn.pragma_update(None, "user_version", 1)?; meta_set(conn, "schema_version", "1")?; }`，然后 `if current < 2 { CREATE TABLE IF NOT EXISTS usage_files (...); CREATE TABLE IF NOT EXISTS usage_events (...); CREATE INDEX IF NOT EXISTS idx_usage_events_day ON usage_events(day); conn.pragma_update(None, "user_version", 2)?; meta_set(conn, "schema_version", "2")?; }`。表结构照抄设计文档“SQLite schema v2”，主键为 `(file_path, event_key)`。

- [ ] **Step 4: 运行测试确认通过**

Run: `cargo test --manifest-path src-tauri/Cargo.toml --test usage_tests`
Expected: 两个测试 PASS（移除 dummy 语句后的正式版本）。

---

### Task 2: `usage.rs` 扫描、解析与增量缓存

**Files:**
- Create: `src-tauri/src/usage.rs`
- Modify: `src-tauri/src/lib.rs`（`pub mod usage;`）
- Modify: `src-tauri/tests/usage_tests.rs`（追加扫描测试）

**Interfaces:**
- Produces: `pub fn refresh_cache(conn: &Connection, claude_dir: &Path) -> Vec<String>`：扫描 `claude_dir.join("projects")` 并更新 `usage_files`/`usage_events`，返回 `warnings`（如不可读文件数量的中文提示）；`pub mod usage` 供后续任务与命令使用。

- [ ] **Step 1: 写扫描相关失败测试**

在 `usage_tests.rs` 追加测试辅助与用例（测试过程中会先编译失败，因 `usage` 模块未实现）：

```rust
use ccct_lib::usage;
use chrono::{Local, TimeZone};

fn setup() -> (TempDir, PathBuf, PathBuf, Connection) {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path().join("home");
    let project = dir.path().join("proj");
    fs::create_dir_all(&home).unwrap();
    fs::create_dir_all(&project).unwrap();
    let loc = Locations::new(&project, Some(&home));
    let conn = database::open(&loc.private_dir).unwrap();
    (dir, home.clone(), loc.user_dir.clone(), conn)
}
fn line(id: &str, ts: &str, input: u64, output: u64, cc: u64, cr: u64) -> String {
    serde_json::json!({
        "type": "assistant", "timestamp": ts, "sessionId": "s1", "cwd": "/work/app",
        "message": { "id": id, "model": "claude-sonnet-4", "usage": {
            "input_tokens": input, "output_tokens": output,
            "cache_creation_input_tokens": cc, "cache_read_input_tokens": cr
        }}
    }).to_string()
}
fn day_ms(offset_days: i64) -> String {
    let d = Local::now().date_naive() - chrono::Duration::days(offset_days);
    Local.from_local_datetime(&d.and_hms_opt(12, 0, 0).unwrap()).single().unwrap()
        .to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}
fn events(conn: &Connection) -> Vec<(String, String, i64, i64, i64, i64)> {
    let mut st = conn.prepare("SELECT event_key, session_id, input_tokens, output_tokens, cache_creation_tokens, cache_read_tokens FROM usage_events ORDER BY event_key").unwrap();
    st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?))).unwrap().flatten().collect()
}
```

用例与断言：

1. `scan_parses_assistant_usage_dedupes_blocks_and_ignores_noise`
   - 在 `<claude_dir>/projects/demo/s1.jsonl` 写入：`user` 行含 usage（应忽略）；同 `message.id = "m1"` 两行相同 usage `(10,5,2,3)`；同 `m1` 再写一行更大 `(10,8,2,3)`；再写更小 `(10,1,2,3)`；`m2` usage `(20,10,0,100)` 且带 `sessionId:"s2"`、`cwd:"/work/other"`；一行非法 JSON；一行 `{"type":"assistant","message":{"id":"bad","usage":{}}}`（无 timestamp）。
   - 调用 `usage::refresh_cache(&conn, &claude_dir)`。
   - 断言 `events(conn)` 只有 `m1`、`m2` 两行；`m1` 为 `(10,8,2,3)`（取较大值），`m2` 为 session `s2`；`usage_events` 中 `m2` 的 project 为 `/work/other`；无 warning。
2. `scan_handles_partial_tail_then_incremental_append`
   - 写第一行（带 `\n`），`refresh_cache` 后 events 数 1；`usage_files.offset == size`。
   - 追加第二行完整内容 + 第三行 JSON 的前半段（无换行）；`refresh_cache` 后 events 数 2、`offset < size`。
   - 追加第三行剩余部分 + `\n`；`refresh_cache` 后 events 数 3 且无重复；再次调用不改变计数。
3. `scan_reparses_replaced_truncated_and_same_size_files`
   - 写两行扫描得 2；把文件改写为更短的一行不同 id，扫描后只剩该 1 条（旧事件被删）；再把文件改写为与当前等长但不同 event id 的内容（前缀哈希变化），扫描后为新的 1 条；mtime/size 不变时重复扫描不改变结果。
4. `scan_reconciles_removed_files_and_config_switch`
   - 文件 A、B 各写一条相同 `message.id="dup"`、不同 usage；扫描后 `usage_events` 有两行（按文件存储）。
   - 删除文件 A，扫描后只剩 B 的行。
   - 另建 `<dir>/other-claude/projects/demo/x.jsonl` 并调用 `refresh_cache(&conn, &other_claude_dir)`，断言之前 B 的事件被清除，只剩新目录的事件（跨配置目录对账）。
5. `scan_includes_nested_subagents_and_project_fallbacks`
   - `projects/-home-demo/main.jsonl` 一行无 `cwd`/`sessionId`，id `n1`；`projects/-home-demo/main/subagents/agent-1.jsonl` 一行 `cwd:"/work/nested"`, `sessionId:"sub"`，id `n2`。扫描后 `n1` project 为 `-home-demo`、session 为 `main`；`n2` project `/work/nested`、session `sub`。
6. `scan_skips_symlinks_and_missing_projects_dir`
   - 无 `projects` 目录时 `refresh_cache` 返回且无事件；在 `projects/real/s.jsonl` 写一条事件；`projects/link` 为指向外部含 jsonl 目录的符号链接（`#[cfg(unix)]` 用 `std::os::unix::fs::symlink`）；扫描结果只含 `real` 的事件。（跨平台可用 `#[cfg(unix)]` 包住链接断言。）
7. `scan_skips_oversized_lines`
   - 写入一条超过 8 MiB 的合法 JSON 字符串行（用 `"padding":"aaa..."` 使该行 > 8*1024*1024 字节）加一条正常行；扫描后只计正常行，不报错。

- [ ] **Step 2: 运行测试确认失败**

Run: `cargo test --manifest-path src-tauri/Cargo.toml --test usage_tests`
Expected: 编译失败或测试失败（`usage` 模块尚未实现）。

- [ ] **Step 3: 实现 `usage.rs` 扫描与解析**

在 `src-tauri/src/usage.rs` 实现（可拆内部辅助函数，保持文件聚焦）：

- 发现文件：递归遍历 `claude_dir.join("projects")`，深度 ≤ 6；每个条目先 `fs::symlink_metadata`，符号链接跳过；目录递归；普通文件且扩展名（大小写不敏感或精确 `jsonl`）为 `jsonl` 时加入；结果排序。目录不存在直接返回空列表。遍历/元数据读失败的文件跳过并累计 warning（如 `format!("有 {n} 个会话记录文件无法读取，已跳过。")`）。文件读取/打开失败也计入 discovered 以外并从缓存清理（按设计文档：失败文件不算有效发现，避免残留）。
- 前缀哈希：读取文件开头最多 4096 字节做 SHA-256（用已有 `sha2`/`fsutil::hash_hex` 或字节哈希）。
- 读取旧 `usage_files` 到 `HashMap<String, FileRow>`。
- 判定模式：
  - 无旧记录 / `size < old.size` / `prefix_hash != old.prefix_hash` / `size == old.size && mtime != old.mtime` → 全量重解析（先删该文件事件）。
  - `size == old.size && mtime == old.mtime && old.offset == old.size` → 跳过。
  - `size > old.size` 且前缀哈希一致（或旧 `offset < old.size` 需重试尾部）→ 从 `old.offset` 追加解析。
- 流式逐行：用 `BufReader` + `seek(offset)`，按 `\n` 读取；只处理以换行结尾的完整行，未换行的尾行不解析且不推进 `offset`；行长 > 8 MiB（8 * 1024 * 1024 字节）跳过（已带换行则消费掉）；去除行尾 `\r`；非 UTF-8 或 JSON 解析失败忽略。JSON 用只声明所需字段的 `#[derive(Deserialize)]` 结构（未知字段忽略，避免为正文分配大对象）：`type`、`timestamp`、`sessionId`/`session_id`、`cwd`、`requestId`、`uuid`、`message.{id,model,usage.{input_tokens,output_tokens,cache_creation_input_tokens,cache_read_input_tokens}}`。仅 `type == "assistant"` 且 `usage` 存在且 `timestamp` 可按 RFC3339 解析的行计入；token 缺失或负数按 0。`event_key` 依次取非空 `message.id`、`requestId`、`uuid`；都没有则跳过。`model` 默认 `"unknown"`；`project` = 行内非空 `cwd` 否则 `projects/` 下第一层目录名；`session_id` = 行内非空 `sessionId` 或 `session_id` 否则文件名去 `.jsonl`。`day` 用 `chrono::Local` 从时间戳毫秒格式化 `%Y-%m-%d`，`ts_ms` 存 UTC 毫秒。
- 每个文件在单个事务内：删除 `usage_events WHERE file_path=?`；逐条 `INSERT INTO usage_events(...) VALUES(...) ON CONFLICT(file_path, event_key) DO UPDATE SET ts_ms=excluded.ts_ms, day=excluded.day, model=excluded.model, project=excluded.project, session_id=excluded.session_id, input_tokens=excluded.input_tokens, output_tokens=excluded.output_tokens, cache_creation_tokens=excluded.cache_creation_tokens, cache_read_tokens=excluded.cache_read_tokens WHERE (excluded.input_tokens+excluded.output_tokens+excluded.cache_creation_tokens+excluded.cache_read_tokens) >= (usage_events.input_tokens+usage_events.output_tokens+usage_events.cache_creation_tokens+usage_events.cache_read_tokens)`；`INSERT OR REPLACE INTO usage_files(...)` 记录 `path, size, mtime_ms, offset(已消费字节数), prefix_hash, default_project, default_session`。文件扫描中途打开失败也按 warning 计数并跳过。
- 对账：本轮有效发现集合之外的 `usage_files` 记录，在同一事务删除其 `usage_events` 与 `usage_files` 行。
- `mtime_ms`：`metadata.modified()` 转 UNIX 毫秒，出错按 0。
- 在 `lib.rs` 加 `pub mod usage;`。

- [ ] **Step 4: 运行测试确认通过**

Run: `cargo test --manifest-path src-tauri/Cargo.toml --test usage_tests`
Expected: Task 1 + Task 2 全部测试 PASS。

---

### Task 3: 聚合查询、`get_usage_stats` 命令与 AppState 接线

**Files:**
- Modify: `src-tauri/src/usage.rs`（追加响应结构与 `load_stats`）
- Modify: `src-tauri/src/state.rs`（`usage_stats` 方法）
- Modify: `src-tauri/src/commands.rs`（`get_usage_stats` 异步命令）
- Modify: `src-tauri/src/lib.rs`（注册命令）
- Modify: `src-tauri/tests/usage_tests.rs`（追加聚合测试）

**Interfaces:**
- Produces: `pub fn load_stats(conn: &Connection, claude_dir: &Path, days: Option<u32>) -> AppResult<UsageStats>`；`AppState::usage_stats(&self, days: Option<u32>) -> AppResult<UsageStats>`；Tauri 命令 `get_usage_stats(days: Option<u32>)`。响应字段与 camelCase 序列化严格按设计文档（`range{days,start,end}`、`summary{requests,sessions,inputTokens,outputTokens,cacheCreationTokens,cacheReadTokens,totalTokens,cacheHitRate}`、`daily[]`、`heatmap{start,end,days[]}`、`models[]`、`projects[]`、`sessions[]`、`warnings[]`）。

- [ ] **Step 1: 写聚合失败测试**

追加测试与断言：

1. `stats_aggregates_totals_breakdowns_heatmap_and_ranges`
   - 构造两个项目/两会话/两模型的事件：今天 `m1` 模型 `model-a`、项目 `/work/a`、会话 `s1`、token `(10,5,2,3)`；今天 `m2` 模型 `model-b`、项目 `/work/b`、会话 `s2`、`(20,10,0,100)`；10 天前 `m3` 模型 `model-a`、项目 `/work/a`、会话 `s3`、`(1,1,0,8)`；在第二个文件重复写一条 `m1` 相同数据（验证跨文件全局去重）。全部用 `day_ms(0)` / `day_ms(10)` 造 timestamp，写入不同文件后 `usage::load_stats(&conn, &claude_dir, None)`。
   - 断言：`summary.requests == 3`、`sessions == 3`、`input_tokens == 31`、`output_tokens == 16`、`cache_creation == 2`、`cache_read == 111`、`total_tokens == 160`；`cache_hit_rate` 为 `Some(111.0 / (31.0 + 2.0 + 111.0))`（浮点用 `(a-b).abs() < 1e-9`）；`range.days == None`、`range.end == Local::now().date_naive().to_string()`、`range.start == 10_calendar_days_ago`；`daily.len() == 11` 且无数据日全 0、`daily.last().unwrap().date == today`；`heatmap.days.len() == 371`、`heatmap.end == today`、`heatmap.start == today - 370 天`、所有无数据日为 0；`models[0].name == "model-b"`（按 total 降序），含 `model-a` 合计 requests 2；`projects` 同名聚合正确；`sessions` 按 `last_at` 降序，`s1` 含 `project == "/work/a"`。
   - 再调用 `load_stats(..., Some(7))`：`range.days == Some(7)`、`range.start == today - 6 天`、`summary.requests == 2`、`total_tokens == 140`、`daily.len() == 7`；`Some(0)` 等价于 `None`（`range.days == None`）。
2. `stats_empty_state`
   - 无 `projects` 目录时 `load_stats(..., None)`：`summary` 全 0 且 `cache_hit_rate == None`、`daily.len() == 1`（今天零值）、`heatmap.days.len() == 371` 全 0、`models/projects/sessions` 为空、`warnings` 为空。
3. `stats_caps_sessions_list_at_100_but_summary_counts_all`
   - 生成 105 个不同 `session_id` 的事件（同一文件、相同或递增时间戳），`load_stats` 后 `summary.sessions == 105`、`sessions.len() == 100`，第一个是最晚 `last_at` 的会话。
4. `stats_excludes_future_dated_events`
   - 一条 `day_ms(-3)`（未来 3 天）事件 + 今天事件；`summary.requests == 1`，`daily`/`heatmap` 不受影响。

- [ ] **Step 2: 运行测试确认失败**

Run: `cargo test --manifest-path src-tauri/Cargo.toml --test usage_tests`
Expected: 编译失败（`load_stats` / 响应类型不存在）。

- [ ] **Step 3: 实现查询与命令接线**

- `usage.rs`：定义带 `#[serde(rename_all = "camelCase")]` 的 `UsageSummary`、`DailyUsage`、`UsageBreakdown`、`SessionUsage`、`UsageRange`、`HeatmapUsage`、`UsageStats`，整数统计用 `i64`，`cache_hit_rate: Option<f64>`。`load_stats` 先调用 `refresh_cache` 收集 warnings，再定义去重 CTE（设计文档口径：`ROW_NUMBER() OVER (PARTITION BY event_key ORDER BY total DESC, file_path ASC) = 1`）在给定 `day BETWEEN start AND end` 上聚合：
  - `today = Local::now().date_naive()`；`end = today`；`start = days(Some(n) if n>0) ⇒ today - (n-1) 天`；`None/Some(0) ⇒ min(day) from deduped events else today`。日期字符串用 ISO 且用 `chrono::NaiveDate` 计算日期加减。
  - 生成连续日期列表（`start..=end`）并与 SQL 按 `day` 分组的行合并补零，得到 `daily`；`heatmap` 固定 `today-370..=today` 371 天、同结构补零（`heatmap` 的统计不受 `days` 过滤，但受 `day <= today` 限制）。
  - `summary`：total 过滤到 `[start, end]`，`sessions = COUNT(DISTINCT session_id)`，`cache_hit_rate` 分母 `input + cache_creation + cache_read` 为 0 时 `None`。
  - `models`：按 `model` 分组（不按 session 去重，请求数即行数），字段 `name, requests, sessions, inputTokens, outputTokens, cacheCreationTokens, cacheReadTokens, totalTokens`，按 `totalTokens DESC, name ASC`。`projects` 同理按 `project`。
  - `sessions`：按 `session_id` 分组，`project` 取该会话任意行（建议 `MAX(project)`），`first_at = MIN(ts_ms)`、`last_at = MAX(ts_ms)`，字段同设计文档，`ORDER BY last_at DESC, session_id ASC LIMIT 100`。
  - SQL 用参数绑定日期字符串；不要拼接用户输入。
- `state.rs`：添加 `pub fn usage_stats(&self, days: Option<u32>) -> AppResult<UsageStats>`，按现有模式加锁后调用 `usage::load_stats(&guard.conn, &guard.locations.user_dir, days)`。
- `commands.rs`：
  ```rust
  #[tauri::command]
  pub async fn get_usage_stats(app: AppHandle, days: Option<u32>) -> AppResult<UsageStats> {
      tauri::async_runtime::spawn_blocking(move || app.state::<AppState>().usage_stats(days))
          .await
          .map_err(|e| ApiError::new(500, format!("用量统计任务失败：{e}")))?
  }
  ```
  注意 `spawn_blocking` 返回 `Result<AppResult<UsageStats>, JoinError>` 形式，按实际 API 类型展开；`AppHandle::state` 需要 `tauri::Manager`（文件已导入）。
- `lib.rs` 的 `invoke_handler` 注册 `commands::get_usage_stats`。

- [ ] **Step 4: 运行测试确认通过**

Run: `cargo test --manifest-path src-tauri/Cargo.toml --test usage_tests && cargo test --manifest-path src-tauri/Cargo.toml`
Expected: 新增测试与既有 Rust 测试全部 PASS（命令代码随 lib 编译通过）。

---

### Task 4: 前端纯函数 `usage.mjs` 与 `getUsageStats` 封装

**Files:**
- Modify: `src/core.mjs`（末尾附近添加 API）
- Create: `src/usage.mjs`
- Create: `tests/usage.test.mjs`
- Modify: `package.json`（`test:unit` 加入 `tests/usage.test.mjs`）

**Interfaces:**
- Produces:
  - `core.mjs`: `export async function getUsageStats(days)`，`days` 为 `number | null`，调用 `invoke('get_usage_stats', { days: days ?? null })`，错误经 `formatInvokeError` 转为 `Error`。
  - `usage.mjs`:
    - `formatTokens(n)`：`<1000` 取整原样；其余按 1000 进制取 1 位小数并去掉 `.0`，单位 `K`/`M`/`B`，如 `1000→"1K"`、`1234→"1.2K"`、`1234567→"1.2M"`、`1e9→"1B"`。
    - `formatExact(n)`：整数千分位字符串，如 `1234567→"1,234,567"`。
    - `formatPercent(rate)`：`null/undefined→"—"`；否则保留最多 1 位小数去尾 `.0` 加 `%`，如 `0.5→"50%"`、`0.1234→"12.3%"`。
    - `heatLevel(totalTokens, maxTokens)`：`totalTokens<=0 || maxTokens<=0 → 0`；否则 `min(4, ceil(4 * totalTokens / maxTokens))`（1..4）。
    - `buildHeatmapWeeks(days)`：输入连续排序的 `{date:"YYYY-MM-DD", totalTokens, ...}[]`；返回 `{ weeks, monthLabels, max }`。`weeks` 按周一为第 0 行到周日第 6 行分列，首尾补 `null` 使每列 7 项；`monthLabels` 为 `{week, label:"12月"}` 数组：第 0 列用首日月份，后续每个日期为某月 1 日时在其所在列加该月标签（同列去重，保持升序）；`max` 为最大 `totalTokens`（空输入为 0）。
    - `buildTrend(days, maxBars = 92)`：`days.length <= maxBars` 时每天一柱 `{key: date, label: "MM-DD", startDate: date, endDate: date, requests, totalTokens}`；否则按周一为一周聚合连续日期，`key/startDate` 为本周起始日（取该组首日 `date`），`endDate` 为组末日，`label` 为首日 `"MM-DD"`，`requests`/`totalTokens` 求和。返回按时间升序数组。

- [ ] **Step 1: 写失败测试**

`tests/usage.test.mjs`：

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildHeatmapWeeks, buildTrend, formatExact, formatPercent, formatTokens, heatLevel,
} from '../src/usage.mjs'

test('formatTokens / formatExact / formatPercent', () => {
  assert.equal(formatTokens(0), '0')
  assert.equal(formatTokens(999), '999')
  assert.equal(formatTokens(1000), '1K')
  assert.equal(formatTokens(1234), '1.2K')
  assert.equal(formatTokens(1234567), '1.2M')
  assert.equal(formatTokens(1e9), '1B')
  assert.equal(formatExact(1234567), '1,234,567')
  assert.equal(formatPercent(null), '—')
  assert.equal(formatPercent(0.5), '50%')
  assert.equal(formatPercent(0.1234), '12.3%')
})

test('heatLevel maps to 0..4', () => {
  assert.equal(heatLevel(0, 100), 0)
  assert.equal(heatLevel(10, 0), 0)
  assert.equal(heatLevel(1, 100), 1)
  assert.equal(heatLevel(25, 100), 1)
  assert.equal(heatLevel(26, 100), 2)
  assert.equal(heatLevel(50, 100), 2)
  assert.equal(heatLevel(100, 100), 4)
})

test('buildHeatmapWeeks aligns Monday-first columns and month labels', () => {
  const days = ['2026-12-14', '2026-12-15', '2026-12-16'].map((date, i) => ({
    date, totalTokens: i * 5,
  }))
  const { weeks, monthLabels, max } = buildHeatmapWeeks(days)
  assert.equal(weeks.length, 1)
  assert.equal(weeks[0][0].date, '2026-12-14')
  assert.equal(weeks[0][2].date, '2026-12-16')
  assert.equal(weeks[0][3], null)
  assert.equal(max, 10)
  assert.deepEqual(monthLabels, [{ week: 0, label: '12月' }])
  const single = buildHeatmapWeeks([{ date: '2026-12-16', totalTokens: 3 }])
  assert.equal(single.weeks.length, 1)
  assert.equal(single.weeks[0][2].date, '2026-12-16')
  assert.equal(single.weeks[0][0], null)
})

test('buildTrend keeps short ranges daily and aggregates long ranges weekly', () => {
  const daily = Array.from({ length: 10 }, (_, i) => ({
    date: `2026-12-${String(i + 1).padStart(2, '0')}`,
    requests: 1, totalTokens: 10,
  }))
  const short = buildTrend(daily)
  assert.equal(short.length, 10)
  assert.deepEqual(short[0], {
    key: '2026-12-01', label: '12-01', startDate: '2026-12-01', endDate: '2026-12-01',
    requests: 1, totalTokens: 10,
  })
  const long = Array.from({ length: 30 }, (_, i) => ({
    date: new Date(Date.UTC(2026, 11, 1 + i)).toISOString().slice(0, 10),
    requests: 1, totalTokens: 10,
  }))
  const weekly = buildTrend(long, 7)
  assert.ok(weekly.length <= 7 && weekly.length >= 4)
  assert.equal(weekly.reduce((s, b) => s + b.totalTokens, 0), 300)
  assert.equal(weekly.reduce((s, b) => s + b.requests, 0), 30)
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test tests/usage.test.mjs`
Expected: FAIL（`src/usage.mjs` 不存在）。

- [ ] **Step 3: 实现 `usage.mjs` 与 `core.mjs` API**

按 Interfaces 实现（无 DOM/React 依赖，`Date` 解析日期字符串时用 UTC 方式避免时区偏移，如 `new Date(date + 'T00:00:00Z')` 并用 `getUTCDay()`）。`package.json` 的 `test:unit` 改为：

```json
"test:unit": "node --test tests/catalog.test.mjs tests/core.test.mjs tests/editors.test.mjs tests/usage.test.mjs"
```

`core.mjs` 添加：

```js
export async function getUsageStats(days) {
  try {
    return await invoke('get_usage_stats', { days: days ?? null })
  } catch (err) {
    throw Error(formatInvokeError(err))
  }
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `node --test tests/usage.test.mjs`
Expected: 4 个测试 PASS。

---

### Task 5: `usage.jsx` 页面组件与样式

**Files:**
- Create: `src/usage.jsx`
- Modify: `src/styles.css`（追加统计页样式与响应式）
- Modify: `tests/usage.test.mjs`（追加 SSR 渲染测试）

**Interfaces:**
- Consumes: `src/usage.mjs` 的格式化/网格/趋势函数与 `src/core.mjs` 数据结构（设计文档 `UsageStats`）。
- Produces:
  - `export function Overview({ data, loading, error, onRefresh, onOpenDetail })`
  - `export function UsagePage({ data, loading, error, days, onDays, onRefresh })`
  - `days` 取值 `7 | 30 | 90 | 365 | 0`（0 = 全部时间）；`data` 为 `UsageStats | null`。

- [ ] **Step 1: 写 SSR 渲染测试**

在 `tests/usage.test.mjs` 追加（参照 `tests/editors.test.mjs` 用 esbuild 内存打包，external `react`、`react-dom`、`lucide-react`；入口 `src/usage.jsx`，loader `.css: empty`）：

```js
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../src/usage.jsx', import.meta.url))],
  platform: 'node', format: 'esm', bundle: true, write: false,
  loader: { '.css': 'empty' },
  plugins: [{ name: 'external-ui', setup(b) {
    b.onResolve({ filter: /^(react|react-dom|lucide-react)$/ }, ({ path }) => ({
      path: import.meta.resolve(path), external: true,
    }))
  }}],
})
const { Overview, UsagePage } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
)
function dates(count, end = '2026-12-16') {
  const endMs = Date.parse(end + 'T00:00:00Z')
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(endMs - (count - 1 - i) * 86400000).toISOString().slice(0, 10)
    return { date: d, requests: 2, sessions: 1, inputTokens: 10, outputTokens: 5,
      cacheCreationTokens: 1, cacheReadTokens: 4, totalTokens: 20 }
  })
}
function sample(overrides = {}) {
  return {
    range: { days: 30, start: '2026-11-17', end: '2026-12-16' },
    summary: { requests: 7, sessions: 3, inputTokens: 100, outputTokens: 50,
      cacheCreationTokens: 10, cacheReadTokens: 400, totalTokens: 560,
      cacheHitRate: 0.4 },
    daily: dates(30),
    heatmap: { start: '2025-12-11', end: '2026-12-16', days: dates(371) },
    models: [{ name: 'claude-sonnet-4', requests: 4, sessions: 2, inputTokens: 60,
      outputTokens: 30, cacheCreationTokens: 5, cacheReadTokens: 250, totalTokens: 345 }],
    projects: [{ name: '/work/app', requests: 4, sessions: 2, inputTokens: 60,
      outputTokens: 30, cacheCreationTokens: 5, cacheReadTokens: 250, totalTokens: 345 }],
    sessions: [{ sessionId: 'abc12345-0000-4000-8000-000000000000', project: '/work/app',
      firstAt: 1765900000000, lastAt: 1765903600000, requests: 4, inputTokens: 60,
      outputTokens: 30, cacheCreationTokens: 5, cacheReadTokens: 250, totalTokens: 345 }],
    warnings: [],
    ...overrides,
  }
}
```

测试与断言：
1. `Overview renders metrics, heatmap cells, detail entry and empty/loading/error states`
   - `renderToStaticMarkup(createElement(Overview, { data: sample(), loading: false, error: '' }))`：包含 `概览`、`Token 热力图`、`560`（或按 formatTokens 的显示值）、`请求数`、`会话数`、`缓存命中率`、`查看用量明细`；正则 `/class="hmCell/g` 计数等于 371；存在单元格 `aria-label` 含 `2026-12-16` 与该日精确 token `20`；空数据（`summary` 全 0、`daily` 今天零值、`heatmap` 371 零值、空分组）包含 `尚未在本机找到 Claude Code 会话记录`；`loading:true,data:null` 包含 `正在扫描本地会话记录`；`error:"读取失败"` 包含 `读取失败` 和 `重试`。
2. `UsagePage renders range controls and breakdowns; only selected range is aria-pressed`
   - `renderToStaticMarkup(createElement(UsagePage, { data: sample(), loading: false, error: '', days: 30, onDays() {}, onRefresh() {} }))`：包含 `用量统计`、`近 7 天`、`近 30 天`、`近 90 天`、`近 12 个月`、`全部时间`；`aria-pressed="true"` 只出现在 `近 30 天` 按钮；包含 `Token 构成`、`按日趋势`、`按模型`、`按项目`、`最近会话`；包含 `claude-sonnet-4`、`/work/app`、`abc12345` 与会话总数说明；错误/空状态与 Overview 同规则。

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test tests/usage.test.mjs`
Expected: FAIL（`src/usage.jsx` 不存在）。

- [ ] **Step 3: 实现组件与样式**

`src/usage.jsx`：

- 共享内部组件：`MetricCards({ summary })` 渲染四张指标卡（总 Token、请求数、会话数、缓存命中率；紧凑值为主，`title`/aria 提供精确值；总 Token 卡显示四类拆分说明）；`StateBlock({ loading, error, onRetry })` 统一加载（`正在扫描本地会话记录…`）、错误（消息 + `重试` 按钮）、空数据引导（`尚未在本机找到 Claude Code 会话记录` + 提示日志路径）；`Heatmap({ heatmap })` 用 `buildHeatmapWeeks` 渲染 7 行 × N 列网格：`<button type="button" className={`hmCell lvl-${level}`} aria-label="2026-12-16：总 Token 1,234，请求 5 次">`，悬停/聚焦（CSS `:hover`/`:focus-visible` 或简单 focus 状态）显示 `.hmTip` 明细浮层（日期、总 Token、请求数、输入/输出/缓存写入/缓存读取）；图例「少 → 多」；`TrendChart({ days, rangeDays })` 用 `buildTrend` 渲染 CSS 柱状图（含悬停 `title` 或浮层文本）；`BreakdownTable({ title, rows })` 与 `SessionsTable({ sessions, totalSessions })` 表格展示明细；`TokenMix({ summary })` 用水平分段条 + 图例展示四类 token 占比（分母 0 时不渲染除零）。
- `Overview`：根 `<div className="usageOverview">`；页头 `h1 概览` + 副标题（本机 Claude Code 会话记录，最近 12 个月）；标题旁刷新按钮（aria-label `重新扫描本地记录`）调用 `onRefresh`；`MetricCards`；热力图卡片含标题 `Token 热力图`、刷新按钮、`查看用量明细` 按钮（调用 `onOpenDetail`）、`Heatmap`；空状态保留网格与引导文案。
- `UsagePage`：根 `<div className="usagePage">`；页头 `h1 用量统计` + 刷新按钮 + 时间范围 chips（`近 7 天`/`近 30 天`/`近 90 天`/`近 12 个月`/`全部时间`，值 `7/30/90/365/0`，`aria-pressed` 标识当前，点击 `onDays(v)`）；`MetricCards`、`TokenMix`、`按日趋势` 卡片（`TrendChart`）、`按模型`/`按项目` 卡片（`BreakdownTable`）、`最近会话` 卡片（`SessionsTable`，显示 `共 {summary.sessions} 个会话，显示最近 {sessions.length} 个` 仅在有截断或始终显示？始终显示汇总句）；`warnings` 非空时在顶部提示；空/加载/错误用共享状态块（可保留指标卡与空网格）。
- 数据安全：所有字段缺失时用可选链和默认值（数字 `?? 0`、数组 `?? []`），空 heatmap 数组也不崩溃。
- `styles.css` 追加：`.usageOverview/.usagePage` 布局、`.metricGrid` 自适应卡片网格（`repeat(auto-fit, minmax(180px, 1fr))`）、`.hmGrid` 网格与 5 档颜色（0 档浅灰 `#ecebe5`，1-4 档用 accent 暖橙逐步加深，文字对比可读）、hover/focus 浮层、`.trendChart` 柱状图、明细表格（`overflow-x:auto` 防窄屏溢出）、`.usageRange` chips、空/错误状态；在现有 `@media (max-width: 920px/780px/555px)` 附近补充统计页响应式（热力图容器横向滚动、表格横向滚动、指标卡单列/两列）；`prefers-reduced-motion` 下不添加新动画。

- [ ] **Step 4: 运行测试确认通过**

Run: `node --test tests/usage.test.mjs`
Expected: 全部测试 PASS。

---

### Task 6: 主界面接入概览首屏、侧栏入口与数据加载

**Files:**
- Modify: `src/main.jsx`（导航、默认页、数据加载、Top 特殊页、搜索回退）
- Modify: `src/styles.css`（如需要补充顶栏上下文/标题样式）

**Interfaces:**
- Consumes: `getUsageStats`、`Overview`、`UsagePage`、`nav`/`pages`、现有 `go()`/`navigate()`/`setSearch()`。
- Produces: 打开应用默认 `page === 'overview'`；概览与用量页可经侧栏切换并可返回配置页；数据按 range 缓存（`Map`），刷新强制重新调用 `getUsageStats`。

- [ ] **Step 1: 实现导航与默认页**

- `import { LayoutDashboard, ChartColumn } from 'lucide-react'`（已在 lucide-react 0.554 验证存在）；引入 `getUsageStats`、`Overview`、`UsagePage`。
- `nav` 最前面插入 `['overview', LayoutDashboard, '概览']`、`['usage', ChartColumn, '用量统计']`，保持 `common/all` 及后续不变（`Side` 现有 `nav.slice(0,2)` 自然显示两个新页，其余进入「配置分类」）。
- `App` 中 `useState('overview')` 作为默认 `page`；`const special = ['overview', 'usage'].includes(page)`。

- [ ] **Step 2: 实现数据加载与刷新**

在 `App` 中新增：

```js
const [usageDays, setUsageDays] = useState(30)
const [usage, setUsage] = useState({ key: null, data: null, loading: false, error: '' })
const usageCache = useRef(new Map())
const usageSeq = useRef(0)
function loadUsage(days, force = false) {
  const key = days || 0
  const seq = ++usageSeq.current
  if (!force && usageCache.current.has(key)) {
    setUsage({ key, data: usageCache.current.get(key), loading: false, error: '' })
    return
  }
  setUsage((prev) => ({ key, data: prev.key === key ? prev.data : null, loading: true, error: '' }))
  getUsageStats(key === 0 ? null : key)
    .then((data) => {
      usageCache.current.set(key, data)
      if (usageSeq.current === seq) setUsage({ key, data, loading: false, error: '' })
    })
    .catch((err) => {
      if (usageSeq.current === seq)
        setUsage((prev) => ({ key, data: prev.key === key ? prev.data : null, loading: false, error: err.message || String(err) }))
    })
}
useEffect(() => {
  if (page === 'overview') loadUsage(365)
  else if (page === 'usage') loadUsage(usageDays)
}, [page, usageDays])
```

（避免陈旧响应覆盖新范围；概览固定请求 365 天，用量页请求 `usageDays`，`0` 传 `null` 表示全部。）

- [ ] **Step 3: 接入特殊页顶栏、主内容与导航逻辑**

- `Top` 增加 props：`special`、`contextTitle`、`refreshing`、`onRefresh`。`special` 为真时渲染简化顶栏：移动端菜单按钮、页面上下文（图标 + `pages[page]` 或标题）、`spacer`、刷新 `IconBtn`（`RefreshCw` 图标，`aria-label="重新扫描本地记录"`，点击 `onRefresh`，`refreshing` 时加旋转类并禁用）；不渲染作用域选择器、文件路径、导入导出保存应用按钮。配置页渲染路径完全保持现状。
- `App` 渲染中：当 `special` 时跳过现有 `pageTitle` + `columns`，在主区域渲染：
  ```jsx
  {page === 'overview' ? (
    <Overview
      data={usage.key === 365 ? usage.data : null}
      loading={usage.key === 365 && usage.loading}
      error={usage.key === 365 ? usage.error : ''}
      onRefresh={() => loadUsage(365, true)}
      onOpenDetail={() => go('usage')}
    />
  ) : (
    <UsagePage
      data={usage.key === (usageDays || 0) ? usage.data : null}
      loading={usage.key === (usageDays || 0) && usage.loading}
      error={usage.key === (usageDays || 0) ? usage.error : ''}
      days={usageDays}
      onDays={setUsageDays}
      onRefresh={() => loadUsage(usageDays, true)}
    />
  )}
  ```
  `Top` 的 `onRefresh` 按当前页调用 `loadUsage(365, true)` 或 `loadUsage(usageDays, true)`，`refreshing={usage.loading}`。
- `go(p)`：若 `p === 'overview' || p === 'usage'`，设置 `page`、`searchText('')`、`setFocus('')`、`openMenu(false)` 并返回，不改动 `scope` 与草稿。其他分支保持原样。
- 搜索回退：`setSearch(v)` 中，当 `v.trim()` 且当前 `special` 时，先 `setScope(last)`、`setPage('common')`，再写入搜索词，使主区域渲染配置搜索结果视图；搜索框清除/切换导航仍正常。
- 快捷键：特殊页上 `Ctrl/⌘+S` 不打开配置方案保存弹窗（直接返回）；其余快捷键保持。
- 确保 `title`（`pages[page]`）对 `overview`/`usage` 有中文标题（来自 `nav` 项）。

- [ ] **Step 4: 验证前端构建与既有测试**

Run: `npm run build:renderer && npm run test:unit`
Expected: Vite 构建成功；Node 全部测试 PASS。再运行 `npm test` 的 Rust 部分确认命令接线编译（`cargo test --manifest-path src-tauri/Cargo.toml`）。

---

### Task 7: 更新 README 文档并完整验证

**Files:**
- Modify: `README.md`（简介、功能说明、SQLite 数据说明、测试计数）

**Interfaces:**
- 无代码接口变化。

- [ ] **Step 1: 更新文档**

- README 开头简介/特性加上「用量统计」：本地解析 `<claude_dir>/projects/**/*.jsonl`，在首页概览展示近 12 个月 Token 热力图与核心指标，提供时间范围、Token 构成、按日趋势及按模型/项目/会话明细；不做费用估算、不读取对话正文。
- 在「第一次修改」之后新增「用量统计」小节：说明数据来源路径（`--home` 时 `<home>/.claude/projects`，否则尊重 `CLAUDE_CONFIG_DIR`）、同一响应去重、增量缓存与磁盘对账（日志删除后统计随之消失）、刷新按钮、空数据行为。
- 「数据、安全与校验边界」中 SQLite 目录说明补充 `usage_files`/`usage_events` 缓存与仅保存元数据/数字、不读取正文。
- 更新「开发与测试」中的测试数量描述（以实际 `npm test` 输出为准，例如 Node 项数与 Rust 测试项数）。

- [ ] **Step 2: 全量验证**

Run: `npm test`
Expected: Node 测试（catalog/core/editors/usage）与 Rust 全部集成测试 PASS。

Run: `npm run build:renderer`
Expected: Vite 构建成功（dist 生成）。

- [ ] **Step 3: 自查**

- 对照 `docs/superpowers/specs/2026-12-16-usage-statistics-design.md` 逐项核对功能、接口字段、边界条件与测试覆盖。
- `git status --short` 确认只改动/新增计划内文件；不执行任何 git commit/push/PR（遵循用户全局规则）。
