# CCCT 侧栏重构、主题与命令面板搜索 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 CCCT 侧栏改成 claude-config 风格的五组固定导航、底部配置目录检测与明暗切换、全局暖色深色主题和命令面板搜索，并保持现有 15 作用域与写入协议不变。

**Architecture:** Rust 端在 `StateResponse` 增加只读的 `environment` 检测结构；前端新增纯数据模块 `navigation.mjs` 与 `search.mjs`（可 Node 测试）、`navIcons.jsx`、`search.jsx`，改造 `main.jsx` 的侧栏、主题状态与搜索面板接线，`guide.jsx` 支持初始分页/查询，`secondary.jsx` 升级「配置目录」弹窗；`styles.css` 与 `editors/editors.css` 全部色值收敛为浅/深两套 CSS 变量并重排侧栏样式。

**Tech Stack:** React 19 + Vite 7 + lucide-react；Tauri 2 + Rust（serde）；CSS 自定义属性；Node `node:test` 与 `tests/ui.mjs`（CDP/Chromium）。

**Spec:** `docs/superpowers/specs/2026-12-17-sidebar-redesign-design.md`

## Global Constraints

- 所有新增界面与错误文案使用简体中文；不引入 TypeScript；不新增 npm/cargo 依赖。
- 不修改 `data/`、`src/reference.json`、校验规则、作用域模型、SQLite schema 或写入/备份协议。
- Rust 检测只读：用 `std::fs::symlink_metadata`，不跟随符号链接，任何检测失败都归为 `exists=false`，不得让 `get_state` 报错。
- `StateResponse` 新增字段为 `environment`；前端对缺失 `environment` 必须兜底（`configEnvironment`）。
- 主题状态：`localStorage` 键名 `theme`（`'dark' | 'light'`），默认浅色，`document.documentElement.dataset.theme` 同步；`localStorage` 读写用 `try/catch`。
- 保留侧栏宽度断点 236px → ≤1270px 212px → ≤1110px 198px → ≤920px 0（移动抽屉 235px）；旧媒体查询中与侧栏无关的工作区规则留在原块与原阈值。
- 不执行 `git commit`、`git push` 或创建 PR（用户未明确要求提交；本计划替代 skill 模板里的 commit 步骤）。
- 验证命令：`npm run test:unit`、`cargo test --manifest-path src-tauri/Cargo.toml`、`npm test`、`npm run build:renderer`、`npm run test:ui`。

## Review Focus

- `CLAUDE_CONFIG_DIR` 为空字符串或带末尾斜杠、以及 `--home` 同时存在时：空值应忽略、路径应规范化、`--home` 应忽略环境变量并标记 `home`。→ Task 1 的 `resolve_config` 单测。
- 旧 mock / 旧持久化 state 缺少 `environment` 字段时页面不崩溃且底部仍显示 `~/.claude`。→ Task 5 的 `configEnvironment` / `configDirLabel` 单测。
- 搜索查询包含正则元字符（`[`、`\`、`--`）或只有空白时不抛异常、不误匹配。→ Task 3 的 `searchItems` 单测。
- 已在参考中心时重复搜索同一个环境变量/命令仍应重新应用初始分页与查询；点侧栏「参考中心」应回到默认「文档目录」空查询。→ Task 4 e2e 步骤。
- 媒体查询或 `editors.css` 里残留字面色值会在暗色下露馅；`localStorage.theme` 为非法值时默认浅色。→ Task 6 CSS 静态测试 + Task 5 e2e 步骤。

---

### Task 1: Rust 端配置目录检测与环境字段

**Files:**
- Modify: `src-tauri/src/models.rs`
- Modify: `src-tauri/src/locations.rs`
- Modify: `src-tauri/src/store.rs`
- Test: `src-tauri/src/locations.rs`（`#[cfg(test)]` 模块）+ `src-tauri/tests/store_tests.rs`

**Interfaces:**
- Consumes: 现有 `Locations::new(project, home_override)`、`Locations::project_conflicts_with_user()`、`Store::state()`。
- Produces:
  - `models::PathInfo { path: String, exists: bool }`（`Serialize`，camelCase）
  - `models::EnvironmentInfo { config_dir: PathInfo, config_source: String, project: PathInfo, project_conflict: bool, policy_dir: PathInfo, data_dir: PathInfo }`（`Serialize`，camelCase：`configDir/configSource/project/projectConflict/policyDir/dataDir`）
  - `StateResponse` 新增 `pub environment: EnvironmentInfo`，序列化为第 6 个字段 `"environment"`。
  - `Locations` 新增字段 `pub config_source: &'static str`（值只能是 `"default"`、`"env"`、`"home"`）。
  - `locations.rs` 内部 `fn resolve_config(home_override: Option<&Path>, env_value: Option<String>) -> (Option<PathBuf>, &'static str)`。
  - `Locations::environment(&self) -> EnvironmentInfo`。

- [ ] **Step 1: 写失败的 Rust 测试**

在 `src-tauri/src/locations.rs` 末尾加 `#[cfg(test)] mod tests`（包含 `resolve_config` 与 `environment` 两个测试）。测试使用 `tempfile::tempdir()`、`std::fs`、`normalize_path`。断言：

```rust
#[test]
fn resolve_config_classifies_default_env_and_home() {
    let (custom, source) = resolve_config(None, None);
    assert_eq!(source, "default");
    assert!(custom.is_none());
    let (custom, source) = resolve_config(None, Some(String::new()));
    assert_eq!(source, "default");
    assert!(custom.is_none());
    let (custom, source) = resolve_config(None, Some("/tmp/custom-claude/".into()));
    assert_eq!(source, "env");
    assert_eq!(custom.unwrap(), normalize_path(Path::new("/tmp/custom-claude/")));
    let (custom, source) = resolve_config(Some(Path::new("/tmp/home")), Some("/tmp/ignored".into()));
    assert_eq!(source, "home");
    assert!(custom.is_none());
}

#[test]
fn environment_reports_paths_existence_and_conflict() {
    let dir = tempfile::tempdir().unwrap();
    let home = dir.path().join("home");
    let project = dir.path().join("work");
    std::fs::create_dir_all(&home).unwrap();
    std::fs::create_dir_all(&project).unwrap();
    let loc = Locations::new(&project, Some(&home));
    let env = loc.environment();
    assert_eq!(env.config_source, "home");
    assert_eq!(PathBuf::from(&env.config_dir.path), home.join(".claude"));
    assert!(!env.config_dir.exists);
    assert_eq!(PathBuf::from(&env.project.path), project);
    assert!(env.project.exists);
    assert!(!env.project_conflict);
    assert_eq!(PathBuf::from(&env.policy_dir.path), home.join("ClaudeCode"));
    assert_eq!(PathBuf::from(&env.data_dir.path), home.join(".ccct"));
    std::fs::create_dir(home.join(".claude")).unwrap();
    assert!(loc.environment().config_dir.exists);
    assert!(Locations::new(&home, Some(&home)).environment().project_conflict);
}
```

在 `src-tauri/tests/store_tests.rs` 末尾加：

```rust
#[test]
fn state_exposes_detected_config_environment() {
    let env = Env::new();
    let st = env.state();
    let e = &st["environment"];
    assert_eq!(e["configSource"], "home");
    assert_eq!(e["configDir"]["path"].as_str().unwrap(), env.home.join(".claude").to_str().unwrap());
    assert_eq!(e["configDir"]["exists"], false);
    assert_eq!(e["project"]["path"].as_str().unwrap(), env.project.to_str().unwrap());
    assert_eq!(e["project"]["exists"], true);
    assert_eq!(e["projectConflict"], false);
    assert_eq!(e["policyDir"]["path"].as_str().unwrap(), env.home.join("ClaudeCode").to_str().unwrap());
    assert_eq!(e["dataDir"]["path"].as_str().unwrap(), env.home.join(".ccct").to_str().unwrap());
    assert_eq!(e["dataDir"]["exists"], true);
    fs::create_dir_all(env.home.join(".claude")).unwrap();
    assert_eq!(env.state()["environment"]["configDir"]["exists"], true);
    let conflicting = env.state_for(&env.home);
    assert_eq!(conflicting["environment"]["projectConflict"], true);
}
```

- [ ] **Step 2: 运行测试确认失败**

Run: `cargo test --manifest-path src-tauri/Cargo.toml --lib locations`
Expected: 编译失败（缺少 `resolve_config` / `environment` / `config_source` / `EnvironmentInfo` 等）。

- [ ] **Step 3: 实现 Rust 结构与检测**

- `models.rs`：新增 `PathInfo` 与 `EnvironmentInfo`（`#[derive(Debug, Clone, Serialize)]` + `#[serde(rename_all = "camelCase")]` 加在 `EnvironmentInfo` 上）；`StateResponse` 增加 `pub environment: EnvironmentInfo`，手工 `Serialize` 从 5 个字段扩展为 6 个字段并在 `"warnings"` 之后 `serialize_field("environment", &self.environment)`。
- `locations.rs`：
  - `Locations` 增加 `pub config_source: &'static str`。
  - 实现 `resolve_config`：`home_override.is_some()` → `(None, "home")`；否则 `env_value.filter(|v| !v.is_empty())` 为 `Some(v)` → `(Some(normalize_path(Path::new(&v))), "env")`，否则 `(None, "default")`。
  - `Locations::new` 用 `resolve_config(home_override, std::env::var("CLAUDE_CONFIG_DIR").ok())` 取代现有 `custom` 计算，`user_dir/global_file` 逻辑保持不变。
  - `environment(&self)`：内部闭包 `|path: &Path| PathInfo { path: path_string(path), exists: fs::symlink_metadata(path).map(|m| m.is_dir() && !m.file_type().is_symlink()).unwrap_or(false) }`；返回 `EnvironmentInfo`，`config_source: self.config_source.to_string()`，`project_conflict: self.project_conflicts_with_user()`，`policy_dir` 用 `self.policy_dir`，`data_dir` 用 `self.private_dir`。
- `store.rs::state()`：在 `Ok(StateResponse { ... warnings })` 中加 `environment: self.loc.environment()`。

- [ ] **Step 4: 运行测试确认通过**

Run: `cargo test --manifest-path src-tauri/Cargo.toml --lib locations`
Expected: 2 个新单测 PASS。
Run: `cargo test --manifest-path src-tauri/Cargo.toml --test store_tests state_exposes_detected_config_environment`
Expected: PASS。
Run: `cargo test --manifest-path src-tauri/Cargo.toml`
Expected: 全部 Rust 测试 PASS（其余测试不因新增字段失败）。

---

### Task 2: 导航分组元数据与侧栏结构重组

**Files:**
- Create: `src/navigation.mjs`
- Create: `src/navIcons.jsx`
- Create: `tests/navigation.test.mjs`
- Modify: `package.json`（`test:unit` 加入 `tests/navigation.test.mjs`）
- Modify: `src/main.jsx`（删除本地 `nav`/`extra`/`pages` 推导，改写 `Side` 导航区与底部动作入口）

**Interfaces:**
- Consumes: `Side` 现有 `go(p)`、`show(m)`、`profiles`；现有页面 id 与图标。
- Produces:
  - `navigation.mjs` 导出：
    - `navSections: Array<{ label: string, items: Array<NavItem> }>`
    - `navItems: NavItem[]`（所有分组的条目扁平化）
    - `pageTitles: Record<string, string>`（`kind === 'page'` 的 id → title）
    - `NavItem = { id: string, title: string, description: string, kind: 'page' | 'action', href?: string }`
  - `navIcons.jsx` 导出 `navIcons: Record<string, LucideIcon>`，键覆盖 29 个条目 id。
  - 分组与 id 顺序固定为：
    - 基础配置：`overview, common, model, permissions, sandbox, env`
    - 能力扩展：`mcp, hooks, plugins, agents, extensions`
    - 个性化：`memory, interface, keybindings, instructions, global, git`
    - 账户与系统：`auth, privacy, remote, updates, tools, enterprise`
    - 工具与参考：`all, guide, profiles, history, command, docs`
  - 标题沿用现有显示文案：`overview 概览`、`common 常用设置`、`model 模型与响应`、`permissions 权限管理`、`sandbox 沙箱安全`、`env 环境变量`、`mcp MCP 服务`、`hooks Hooks 钩子`、`plugins 插件与技能`、`agents 智能体与会话`、`extensions 扩展文件`、`memory 记忆与上下文`、`interface 界面与终端`、`keybindings 快捷键`、`instructions 指令文件`、`global 全局偏好`、`git Git 与署名`、`auth 身份验证与服务商`、`privacy 隐私与遥测`、`remote 远程与通知`、`updates 版本与更新`、`tools 工具`、`enterprise 组织策略`、`all 全部设置`、`guide 参考中心`、`profiles 方案管理`、`history 备份记录`、`command 启动参数`、`docs 官方文档`。
  - `docs` 条目 `href: 'https://code.claude.com/docs/en/settings-reference'`；其余 action 无 `href`；`kind: 'action'`。

- [ ] **Step 1: 写失败的导航元数据测试**

创建 `tests/navigation.test.mjs`：

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { navItems, navSections, pageTitles } from '../src/navigation.mjs'

test('sidebar keeps the five agreed sections with all 29 entries', () => {
  assert.deepEqual(
    navSections.map((s) => s.label),
    ['基础配置', '能力扩展', '个性化', '账户与系统', '工具与参考'],
  )
  const expected = {
    基础配置: ['overview', 'common', 'model', 'permissions', 'sandbox', 'env'],
    能力扩展: ['mcp', 'hooks', 'plugins', 'agents', 'extensions'],
    个性化: ['memory', 'interface', 'keybindings', 'instructions', 'global', 'git'],
    账户与系统: ['auth', 'privacy', 'remote', 'updates', 'tools', 'enterprise'],
    工具与参考: ['all', 'guide', 'profiles', 'history', 'command', 'docs'],
  }
  for (const section of navSections) {
    assert.deepEqual(section.items.map((i) => i.id), expected[section.label])
    for (const item of section.items) {
      assert.ok(item.title.trim(), item.id)
      assert.ok(item.description.trim(), item.id)
      assert.ok(item.kind === 'page' || item.kind === 'action', item.id)
    }
  }
  assert.equal(navItems.length, 29)
  assert.equal(new Set(navItems.map((i) => i.id)).size, 29)
  assert.equal(pageTitles.model, '模型与响应')
  assert.equal(pageTitles.permissions, '权限管理')
  assert.equal(pageTitles.sandbox, '沙箱安全')
  assert.equal(pageTitles.hooks, 'Hooks 钩子')
  assert.equal(pageTitles.guide, '参考中心')
})

test('action entries carry their destination', () => {
  const actions = Object.fromEntries(
    navItems.filter((i) => i.kind === 'action').map((i) => [i.id, i]),
  )
  assert.deepEqual(Object.keys(actions).sort(), ['command', 'docs', 'history', 'profiles'])
  assert.equal(actions.docs.href, 'https://code.claude.com/docs/en/settings-reference')
  for (const id of ['profiles', 'history', 'command']) assert.equal(actions[id].href, undefined)
})
```

更新 `package.json` 的 `test:unit` 脚本，把 `tests/navigation.test.mjs` 加入列表。

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test tests/navigation.test.mjs`
Expected: FAIL（找不到 `src/navigation.mjs`）。

- [ ] **Step 3: 实现元数据、图标映射与侧栏结构**

- 创建 `src/navigation.mjs`：按上面的分组、id、标题建 `navSections`，为每个条目写一句简短中文 `description`（例如「模型与响应」写默认模型/思考强度用途）；导出 `navItems = navSections.flatMap(s => s.items)` 与 `pageTitles`。
- 创建 `src/navIcons.jsx`：从 `lucide-react` 导入并映射现有图标（可复用 main.jsx 现有图标：概览 `LayoutDashboard`、常用设置 `Star`、模型 `Cpu`、权限 `ShieldCheck`、沙箱 `Boxes`、环境变量 `SquareTerminal`、MCP `Plug`、Hooks `Webhook`、插件 `Blocks`、智能体 `Users`、扩展文件 `FolderCog`、记忆 `Brain`、界面 `Monitor`、快捷键 `Keyboard`、指令文件 `FileText`、全局偏好 `Globe`、Git `GitBranch`、身份验证 `KeyRound`、隐私 `Database`、远程 `Cloud`、更新 `RefreshCw`、工具 `Wrench`、组织策略 `LockKeyhole`、全部设置 `LayoutGrid`、参考中心 `BookOpen`、方案管理 `Layers3`、备份记录 `History`、启动参数 `Terminal`、官方文档 `ExternalLink`）。
- 修改 `src/main.jsx`：
  - 导入 `navSections, pageTitles` 与 `navIcons`；删除本地 `nav`、`extra` 数组与基于 `categories` 的 `pages` 推导，改为 `const pages = { ...pageTitles, servers: 'MCP 服务器' }`（`categories` 若不再使用则从 import 移除）。
  - `Side` 删除 `const [more, toggle] = useState(false)`、`hidden`、`row` 的折叠逻辑；保留 `search`/`setSearch`/`searchBox` 参数给 Task 4 替换。
  - `aside` 内：品牌区与现有搜索框保持不动；`<nav>` 改为遍历 `navSections`：
    ```jsx
    {navSections.map((section) => (
      <section key={section.label}>
        <h3>{section.label}</h3>
        {section.items.map((item) => row(item))}
      </section>
    ))}
    ```
  - `row(item)`：
    - `kind === 'page'`：`<button key={id} className={'navItem ' + ((page === id || (id === 'mcp' && page === 'servers')) && !search ? 'current' : '')} onClick={() => go(id)}><Icon />{title}</button>`（与现有一致）。
    - `kind === 'action'`：
      - `profiles`：button `.navItem`，`aria-label="方案管理"`，`onClick={() => show({ type: 'profiles' })}`，内容 `<Layers3 /> 方案管理 {profiles.length > 0 && <small>{profiles.length}</small>}`。
      - `history`：button `.navItem`，`onClick={() => show({ type: 'history' })}`，`<History /> 备份记录`。
      - `command`：button `.navItem`，`onClick={() => show({ type: 'command' })}`，`<Terminal /> 启动参数`。
      - `docs`：`<a className="navItem" href={item.href} target="_blank" rel="noreferrer"><ArrowUpRight 作为末尾图标 />`，结构与原 footer 官方文档一致（图标来自 `navIcons`，末尾保留 `<div className="spacer" /><ArrowUpRight />`）。
  - 删除 `<footer>` 整块与 `more && <div className="subNav">`；导入图标可只保留仍被使用的（`ChevronRight`/`Ellipsis` 等若不再使用则移除）。
  - 注意：此时底部栏尚未加入（Task 5），侧栏底部暂时为空；现有 `.search` 样式在 Task 7 替换。

- [ ] **Step 4: 运行测试确认通过**

Run: `npm run test:unit`
Expected: 全部 PASS（含新 `navigation.test.mjs`）。
Run: `npm run build:renderer`
Expected: 构建成功。
Run: `npm run test:ui`
Expected: 现有 UI 流程测试全部通过（`方案管理` 通过 `aria-label` 找到，`备份记录` 通过文本找到）。

---

### Task 3: 搜索索引纯模块

**Files:**
- Create: `src/search.mjs`
- Create: `tests/search.test.mjs`
- Modify: `package.json`（`test:unit` 加入 `tests/search.test.mjs`）

**Interfaces:**
- Consumes: `navSections`/`navItems`（Task 2）、`entries`/`envVars`（`shared/catalog.mjs`）、`guideData`（`src/guide.mjs`）。
- Produces:
  - `export const SEARCH_LIMIT = 80`
  - `export function buildSearchIndex(): SearchItem[]`
  - `export function searchItems(index: SearchItem[], query: string): SearchItem[]`
  - `SearchItem = { type: string, label: string, detail: string, description: string, action: SearchAction }`
  - `SearchAction = { type: 'page', page: string } | { type: 'action', action: string, href?: string } | { type: 'setting', key: string } | { type: 'guide', tab: string, q: string }`

**索引规则（精确）：**
- `navSections` 条目：`kind === 'page'` → `type: '功能'`，`label: title`，`detail: ''`，`description`，`action: { type: 'page', page: id }`；`kind === 'action'` → `type: '操作'`，`label: title`，`detail: ''`，`action: id === 'docs' ? { type: 'action', action: 'docs', href } : { type: 'action', action: id }`。
- `shared/catalog.mjs` 的 `entries`（全部 262 条，含带点键）：`type: '设置'`，`label: entry.title`，`detail: entry.key`，`description: entry.description || ''`，`action: { type: 'setting', key: entry.key }`。
- `envVars`（`shared/catalog.mjs`，439 条）：每个变量只索引一次，`type: '变量'`，`label: item.key`，`detail: ''`，`description: item.description`，`action: { type: 'guide', tab: 'env', q: item.key }`。不要把 `guideData`/`envEntries()` 的环境变量再索引一遍。
- `guideData`：对 `docs/commands/cli/flags/events` 五类分别生成：
  - 类型标签：`文档` / `会话命令` / `终端命令` / `CLI 参数` / `Hook 事件`；
  - tab：`docs` / `commands` / `cli` / `flags` / `events`；
  - `label: item.title`，`detail: item.name`，`description: item.description || ''`，`action: { type: 'guide', tab, q: item.name }`。
- `searchItems(index, query)`：
  - `query.trim()` 为空时返回 `index.filter(i => i.type === '功能' || i.type === '操作')`（保持索引顺序）。
  - 否则小写化并按空白切词为 `terms`；候选条件为所有 term 出现在 `[label, detail, description, type].join(' ').toLowerCase()` 中（使用 `includes`，不构造正则）。
  - 打分只看 `label` 与 `detail` 的小写值：任一等于完整 `q` → 0；任一带前缀 `q` → 1；任一包含 `q` → 2；否则（仅描述/类型命中）→ 3。按分数、再按原索引顺序稳定排序，截取前 `SEARCH_LIMIT`（80）条。

- [ ] **Step 1: 写失败的搜索模块测试**

创建 `tests/search.test.mjs`：

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildSearchIndex, searchItems, SEARCH_LIMIT } from '../src/search.mjs'
import { navItems } from '../src/navigation.mjs'
import { entries, envVars } from '../shared/catalog.mjs'

const index = buildSearchIndex()

test('index covers pages, actions, settings, env vars and guide entries', () => {
  const types = new Set(index.map((i) => i.type))
  for (const type of ['功能', '操作', '设置', '变量', '文档', '会话命令', '终端命令', 'CLI 参数', 'Hook 事件']) {
    assert.ok(types.has(type), type)
  }
  assert.equal(index.filter((i) => i.type === '功能').length, navItems.filter((i) => i.kind === 'page').length)
  assert.equal(index.filter((i) => i.type === '操作').length, 4)
  assert.equal(index.filter((i) => i.type === '设置').length, entries.length)
  const vars = index.filter((i) => i.type === '变量')
  assert.equal(vars.length, envVars.length)
  assert.equal(new Set(vars.map((i) => i.label)).size, envVars.length)
  assert.equal(index.filter((i) => i.action.type === 'guide' && i.action.tab === 'env').length, envVars.length)
})

test('empty query lists only pages and actions in section order', () => {
  const result = searchItems(index, '   ')
  assert.equal(result.length, navItems.length)
  assert.deepEqual(result.map((i) => i.label), navItems.map((i) => i.title))
  assert.ok(result.every((i) => i.type === '功能' || i.type === '操作'))
})

test('ranking prefers exact, then prefix, then contains, then description', () => {
  const items = [
    { type: '设置', label: '其他', detail: 'x', description: '包含 foo 的描述', action: {} },
    { type: '设置', label: '包含 foo', detail: 'y', description: '', action: {} },
    { type: '设置', label: 'foo bar', detail: 'z', description: '', action: {} },
    { type: '设置', label: 'foo', detail: '', description: '', action: {} },
  ]
  assert.deepEqual(searchItems(items, 'foo').map((i) => i.label), ['foo', 'foo bar', '包含 foo', '其他'])
  assert.deepEqual(searchItems(items, '描述 foo').map((i) => i.label), ['其他'])
  assert.deepEqual(searchItems(items, '['), [])
  assert.ok(searchItems(index, 'a').length <= SEARCH_LIMIT)
})

test('real results route to the right targets', () => {
  const env = searchItems(index, 'ANTHROPIC_API_KEY')[0]
  assert.equal(env.type, '变量')
  assert.deepEqual(env.action, { type: 'guide', tab: 'env', q: 'ANTHROPIC_API_KEY' })
  const event = searchItems(index, 'SessionStart')[0]
  assert.equal(event.type, 'Hook 事件')
  assert.deepEqual(event.action, { type: 'guide', tab: 'events', q: 'SessionStart' })
  const model = searchItems(index, 'model').find((i) => i.type === '设置' && i.detail === 'model')
  assert.deepEqual(model.action, { type: 'setting', key: 'model' })
  assert.deepEqual(searchItems(index, '概览')[0].action, { type: 'page', page: 'overview' })
})
```

更新 `package.json` 的 `test:unit` 加入 `tests/search.test.mjs`。

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test tests/search.test.mjs`
Expected: FAIL（找不到 `src/search.mjs`）。

- [ ] **Step 3: 实现 `src/search.mjs`**

按上面的索引规则与打分规则实现 `buildSearchIndex`、`searchItems`、`SEARCH_LIMIT = 80`。只导入纯模块（`navigation.mjs`、`shared/catalog.mjs`、`guide.mjs`），不导入 JSX 或 React。

- [ ] **Step 4: 运行测试确认通过**

Run: `node --test tests/search.test.mjs`
Expected: 全部 PASS。
Run: `npm run test:unit`
Expected: 全部 PASS。

---

### Task 4: 命令面板组件、参考中心初始查询与侧栏接入

**Files:**
- Create: `src/search.jsx`
- Modify: `src/main.jsx`
- Modify: `src/guide.jsx`
- Modify: `tests/guide.test.mjs`
- Modify: `tests/ui.mjs`（新增搜索流程步骤）
- Modify: `README.md`（搜索说明）

**Interfaces:**
- Consumes: Task 2 的 `navSections`/`navIcons`、Task 3 的 `buildSearchIndex`/`searchItems`、`ui.jsx` 的 `Modal`、`core.mjs` 的 `standard`/`openExternal`。
- Produces:
  - `search.jsx`：`export function SearchDialog({ close, run })`，其中 `run(action)` 接收 Task 3 的 `SearchAction`；组件内部选中结果时先 `close()` 再 `run(item.action)`（先关面板，避免 `run` 打开别的弹窗后被随后的关闭覆盖）。
  - `guide.jsx`：`export function Guide({ notify, initial })`，`initial` 形如 `{ tab, q, seq? }`，缺省时默认 `docs` 空查询。
  - `main.jsx`：新增 `guideInitial` 状态 `{ tab, q, seq } | undefined`、`guideSeq` ref、`runSearchAction(action)`、`openDocs(href)`；搜索面板复用 `modal` 状态类型 `'search'`。

**行为规则（精确）：**
- `SearchDialog`：
  - 复用 `Modal`，标题「搜索设置、命令和文档」；模块级 `const INDEX = buildSearchIndex()`。
  - 状态 `query`、`pos`（默认 0）；`results = searchItems(INDEX, query)`；输入变化时 `pos` 归 0。
  - 输入框 `.find-box` 内 `<input>` autoFocus、`aria-label="搜索设置、命令和文档"`、placeholder「输入功能名称、设置键或命令…」。
  - 键盘：`e.nativeEvent.isComposing` 为真直接返回；`ArrowUp`/`ArrowDown` 阻止默认并循环移动；`Enter` 选中当前项。选中项 `useEffect` 调 `document.getElementById('search-res-' + pos)?.scrollIntoView({ block: 'nearest' })`。
  - 结果列表 `.results`，按钮 `id={'search-res-' + i}`、`data-selected={pos === i}`，内容：图标、`<span>{label}{detail && <small>{detail}</small>}</span>`、`<em>{type}</em>`。无结果提示「没有匹配项，试试「模型」或 permissions。」
  - 图标映射：功能 → `navIcons[action.page] || LayoutGrid`；操作 → `navIcons[action.action] || Layers3`；设置 → `SlidersHorizontal`；变量 → `FileCog`；文档 → `BookOpen`；会话命令 → `Command`；终端命令/CLI 参数 → `SquareTerminal`；Hook 事件 → `Webhook`。`Side` 中 `docs` 动作行保留末尾 `ArrowUpRight`，其前导图标用 `navIcons.docs`。
- `main.jsx`：
  - `Side` 新 props：`{ page, go, show, onSearch, menu, close, profiles }`；删除搜索输入框、`search`/`setSearch`/`searchBox` props 与 `searchBox` ref；搜索区改为：
    ```jsx
    <button type="button" className="quickFind" onClick={onSearch}>
      <Search size={16} />
      搜索设置
      <kbd>Ctrl K</kbd>
    </button>
    ```
    `Side` 调用处传 `onSearch: () => show({ type: 'search' })`。
  - 导航高亮去掉 `!search` 条件：当前页始终高亮（跳到「全部设置」搜索时高亮 `all`）。
  - `setSearch(v)` 删除「在特殊页写入搜索时跳回 `common`」逻辑，只保留：`searchText(v); setFocus(''); if (!error) setMode('form'); window.scrollTo(0, 0)`。
  - 快捷键 effect：`(e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k'` 或 `e.key === '/' && !input` → `e.preventDefault(); show({ type: 'search' })`（删掉移动端自动开侧栏与聚焦 `searchBox`）；Escape 行为保留 `openMenu(false); if (!input) setSearch('')`。
  - `runSearchAction(action)`：
    - `page`：`go(action.page)`（`go` 清空 `guideInitial`）。
    - `action`：`docs` → `openDocs(action.href)`；其余 `show({ type: action.action })`。
    - `setting`：`const target = standard.includes(scope) ? scope : last`；`setScope(target)`；若 `standard.includes(target)` 则 `lastScope(target)`；`setPage('all')`；`setFocus('')`；`setSearch(action.key.split('.')[0])`；`setMode('form')`；`openMenu(false)`；`window.scrollTo(0, 0)`。
    - `guide`：`guideSeq.current += 1; setGuideInitial({ tab: action.tab, q: action.q, seq: guideSeq.current }); setPage('guide'); setSearch(''); setFocus(''); openMenu(false); window.scrollTo(0, 0)`。
  - `openDocs(href)`：`if (!href) return; if (window.__TAURI_INTERNALS__) openExternal(href).catch(err => notify(err?.message || String(err))); else window.open(href, '_blank', 'noopener,noreferrer')`。
  - `go(p)` 开头与 `navigate(...)` 开头都加 `setGuideInitial(undefined)`（从侧栏或其他方式进入参考中心/离开参考中心都回到默认）。
  - 渲染：特殊页 `page === 'guide'` 时：
    ```jsx
    <Guide
      key={guideInitial ? `${guideInitial.tab}|${guideInitial.q}|${guideInitial.seq}` : 'default'}
      notify={notify}
      initial={guideInitial}
    />
    ```
  - 弹窗分支：`modal.type === 'search' ? <SearchDialog close={close} run={runSearchAction} /> : modal.type === 'command' ? <Command .../> : <Operations .../>`。
- `guide.jsx`：
  - `Guide({ notify, initial })`：`const first = tabs.find(([key]) => key === initial?.tab)?.[0] || 'docs'`；`const [tab, setTab] = useState(first)`；`ReferenceList` 增加 `initialQuery={tab === first && initial?.q ? initial.q : ''}`（并保留 `key={tab}` 使切换分页重置）。
  - `ReferenceList({ tab, notify, initialQuery = '' })`：`const [query, setQuery] = useState(initialQuery)`；其余逻辑不变。

- [ ] **Step 1: 写失败/回归测试**

1. 在 `tests/guide.test.mjs` 末尾追加（沿用现有 esbuild 打包 + `renderToStaticMarkup` 方式）：

```js
test('guide applies initial tab and query from search', async () => {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL('../src/guide.jsx', import.meta.url))],
    platform: 'node',
    format: 'esm',
    bundle: true,
    write: false,
    loader: { '.css': 'empty' },
    plugins: [
      {
        name: 'external-ui',
        setup(b) {
          b.onResolve({ filter: /^(react|lucide-react)$/ }, ({ path }) => ({
            path: import.meta.resolve(path),
            external: true,
          }))
        },
      },
    ],
  })
  const url = 'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
  const { Guide } = await import(url)
  const html = renderToStaticMarkup(createElement(Guide, { notify: () => {}, initial: { tab: 'env', q: 'ANTHROPIC_API_KEY' } }))
  assert.match(html, /环境变量/)
  assert.match(html, /ANTHROPIC_API_KEY/)
  assert.match(html, /aria-pressed="true"[^>]*>环境变量/)
  const flags = renderToStaticMarkup(createElement(Guide, { notify: () => {}, initial: { tab: 'flags', q: '--model' } }))
  assert.match(flags, /--model/)
})
```

2. 在 `tests/ui.mjs` 的「页面无脚本错误」步骤之前插入搜索流程步骤（注意此时 mock 尚无 `environment`，不要依赖底部栏）：

```js
await stepRun('命令面板：搜索参考内容与设置并跳转', async () => {
  await evaluate(`window.__t.clickSelector('.quickFind')`)
  await waitFor(`!!document.querySelector('dialog[open] .find-box input')`, '搜索面板')
  await evaluate(`window.__t.setInput('dialog[open] .find-box input', 'ANTHROPIC_API_KEY')`)
  await waitFor(`document.querySelectorAll('dialog[open] .results button').length > 0`, '变量搜索结果')
  assert.match(await evaluate(`document.querySelector('dialog[open] .results button').innerText`), /ANTHROPIC_API_KEY/)
  await evaluate(`(() => { const el = document.querySelector('dialog[open] .find-box input'); el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })()`)
  await waitFor(`!document.querySelector('dialog[open]') && document.querySelector('.guideTabs [aria-pressed="true"]')?.textContent === '环境变量'`, '跳到环境变量分页')
  assert.equal(await evaluate(`document.querySelector('.guideSearch input')?.value`), 'ANTHROPIC_API_KEY')

  await evaluate(`window.__t.click('参考中心')`)
  await waitFor(`document.querySelector('.guideTabs [aria-pressed="true"]')?.textContent === '文档目录'`, '侧栏回到默认参考分页')

  await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }))`)
  await waitFor(`!!document.querySelector('dialog[open] .find-box input')`, 'Ctrl+K 打开')
  await evaluate(`window.__t.setInput('dialog[open] .find-box input', 'ANTHROPIC_API_KEY')`)
  await waitFor(`document.querySelectorAll('dialog[open] .results button').length > 0`, '重复搜索结果')
  await evaluate(`(() => { const el = document.querySelector('dialog[open] .find-box input'); el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })()`)
  await waitFor(`document.querySelector('.guideTabs [aria-pressed="true"]')?.textContent === '环境变量'`, '重复搜索重新应用分页')
  assert.equal(await evaluate(`document.querySelector('.guideSearch input')?.value`), 'ANTHROPIC_API_KEY')

  await evaluate(`window.__t.clickSelector('.quickFind')`)
  await waitFor(`!!document.querySelector('dialog[open] .find-box input')`, '搜索面板')
  await evaluate(`window.__t.setInput('dialog[open] .find-box input', 'cleanupPeriodDays')`)
  await waitFor(`document.querySelectorAll('dialog[open] .results button').length > 0`, '设置搜索结果')
  await evaluate(`(() => { const el = document.querySelector('dialog[open] .find-box input'); el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })()`)
  await waitFor(`document.querySelector('.pageTitle h1')?.textContent === '搜索结果'`, '跳到全部设置并过滤')
  assert.match(await evaluate(`document.body.innerText`), /cleanupPeriodDays/)
  await evaluate(`window.__t.clickSelector('.byline .textBtn')`)
  await waitFor(`document.querySelector('.pageTitle h1')?.textContent !== '搜索结果'`, '清除搜索')
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test tests/guide.test.mjs`
Expected: FAIL（`initial` 未生效，渲染仍是文档目录）。
Run: `npm run test:ui`（如想快速只验证搜索失败可先跳过，完整运行需构建；预期 FAIL：找不到 `.quickFind`）。

- [ ] **Step 3: 实现 search.jsx、guide.jsx 与 main.jsx 接线**

按上面的接口与行为规则实现组件与状态流。`SearchDialog` 的样式类只需用 `.find-box`、`.results` 及子元素选择器；样式在 Task 7 补齐，本任务保持结构正确。

- [ ] **Step 4: 更新 README 搜索说明**

把 `README.md` 中「用左侧分类或按 `/`、`Ctrl/⌘+K` 搜索名称、键或环境变量」的描述改为命令面板说明（侧栏搜索按钮或 `Ctrl/⌘+K`、`/` 打开，可搜功能页、设置项、环境变量与参考中心内容，↑↓/Enter 跳转）。

- [ ] **Step 5: 运行测试确认通过**

Run: `node --test tests/guide.test.mjs`
Expected: PASS。
Run: `npm run build:renderer && npm run test:ui`
Expected: 全部 UI 步骤 PASS（含新增搜索步骤）。

---

### Task 5: 底部检测栏、配置目录弹窗、主题状态与 e2e

**Files:**
- Modify: `src/core.mjs`
- Modify: `tests/core.test.mjs`
- Modify: `src/main.jsx`
- Modify: `src/secondary.jsx`
- Modify: `tests/ui.mjs`
- Modify: `README.md`（明暗主题与配置目录检测）

**Interfaces:**
- Consumes: Task 1 的 `state.environment`；Task 2 的 Side 结构；`core.mjs` 既有导出。
- Produces:
  - `core.mjs` 导出：
    - `export const CONFIG_SOURCE_LABELS = { default: '默认位置', env: '环境变量 CLAUDE_CONFIG_DIR', home: '测试模式（--home）' }`
    - `export function configEnvironment(state)`：存在 `state.environment` 时原样返回；否则由 `state.scopes.user.path` 去掉最后一段路径得到 `configDir.path`，`configDir.exists = !!state.scopes.user.exists`，`configSource: 'default'`，`project: { path: state.project || '', exists: true }`，`projectConflict: false`，`policyDir/dataDir: { path: '', exists: false }`。
    - `export function configDirLabel(environment)`：`environment?.configSource === 'default'` 返回 `'~/.claude'`，否则返回 `environment?.configDir?.path || '~/.claude'`。
  - `main.jsx`：`App` 中 `const environment = configEnvironment(state)`；`Side` 新增 props `{ environment, dark, onTheme }`，底部渲染 `.navBottom`（`.configSwitch` + 主题按钮）。
  - `Operations` 新增 prop `environment`，用于 `case 'location'`。

- [ ] **Step 1: 写失败的 core 帮助函数测试**

在 `tests/core.test.mjs` 末尾追加（按该文件已有 import 补入 `configDirLabel, configEnvironment, CONFIG_SOURCE_LABELS`）：

```js
test('config environment falls back for legacy state and labels the directory', () => {
  const legacy = {
    project: '/home/demo/work',
    scopes: { user: { path: '/home/demo/.claude/settings.json', exists: true } },
  }
  const env = configEnvironment(legacy)
  assert.equal(env.configDir.path, '/home/demo/.claude')
  assert.equal(env.configDir.exists, true)
  assert.equal(env.configSource, 'default')
  assert.equal(env.project.path, '/home/demo/work')
  assert.equal(env.projectConflict, false)
  assert.equal(configDirLabel(env), '~/.claude')
  const modern = {
    environment: {
      configDir: { path: '/custom/claude', exists: false },
      configSource: 'env',
      project: { path: '/p', exists: true },
      projectConflict: false,
      policyDir: { path: '/etc/claude-code', exists: false },
      dataDir: { path: '/home/demo/.ccct', exists: true },
    },
  }
  assert.equal(configEnvironment(modern), modern.environment)
  assert.equal(configDirLabel(modern.environment), '/custom/claude')
  assert.equal(CONFIG_SOURCE_LABELS.env, '环境变量 CLAUDE_CONFIG_DIR')
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test tests/core.test.mjs`
Expected: FAIL（缺少导出）。

- [ ] **Step 3: 实现 core 帮助函数、底部栏、弹窗与主题状态**

- `core.mjs`：按接口实现 `CONFIG_SOURCE_LABELS`、`configEnvironment`、`configDirLabel`（路径去尾用 `replace(/[\\/][^\\/]*$/, '')`）。
- `main.jsx`：
  - 模块顶层在渲染前同步初始主题：读 `localStorage.getItem('theme') === 'dark'`（try/catch，默认 false），写入 `document.documentElement.dataset.theme = dark ? 'dark' : 'light'`。
  - `App` 增加 `const [dark, setDark] = useState(() => { try { return localStorage.getItem('theme') === 'dark' } catch { return false } })`；`useEffect` 在 `dark` 变化时设置 `document.documentElement.dataset.theme` 并写回 `localStorage.theme`（`'dark' | 'light'`，try/catch）。
  - `const environment = configEnvironment(state)`；`Side` 传 `environment`、`dark`、`onTheme={() => setDark((v) => !v)}`；`Operations` 传 `environment`。
  - `Side` 底部（`</nav>` 之后）：
    ```jsx
    <div className="navBottom">
      <button
        type="button"
        className={'configSwitch' + (environment.projectConflict ? ' conflict' : environment.configDir.exists ? ' online' : '')}
        aria-label="配置目录检测"
        title={`${CONFIG_SOURCE_LABELS[environment.configSource] || '配置目录'} · ${environment.configDir.exists ? '已检测到' : '尚未创建'} · ${environment.configDir.path}`}
        onClick={() => show({ type: 'location' })}
      >
        <i />
        <span>{configDirLabel(environment)}</span>
        <ChevronRight size={14} />
      </button>
      <button
        type="button"
        className="iconBtn"
        onClick={onTheme}
        title={dark ? '浅色模式' : '深色模式'}
        aria-label={dark ? '浅色模式' : '深色模式'}
      >
        {dark ? <Sun size={17} /> : <Moon size={17} />}
      </button>
    </div>
    ```
    从 `lucide-react` 引入 `Sun`、`Moon`，从 `core.mjs` 引入 `CONFIG_SOURCE_LABELS, configEnvironment, configDirLabel`。
- `secondary.jsx`：
  - `Operations` 解构新增 `environment`；从 `core.mjs` 引入 `CONFIG_SOURCE_LABELS`。
  - `case 'location'` 改为标题「配置目录」的弹窗，依次展示：
    1. 「用户配置目录」：`environment.configDir.path || '—'` + Copy（路径非空时）；提示行 `{CONFIG_SOURCE_LABELS[environment.configSource] || '配置目录'} · {environment.configDir.exists ? '已检测到' : '尚未创建'}`。
    2. 「当前配置文件{disk.exists ? '' : '（尚未创建）'}」：保留现有 `disk.path` + Copy。
    3. 「当前项目目录」：保留 `state.project` + Copy + 「切换项目目录…」按钮；若 `environment.projectConflict` 为真显示 `<p className="hint bad">项目目录与用户配置目录重合，请切换项目目录后再编辑项目级配置。</p>`；保留现有切换说明提示。
    4. 「托管策略目录」：`environment.policyDir.path || '—'` + Copy + 已检测到/尚未创建。
    5. 「数据目录」：`environment.dataDir.path || '—'` + Copy + `已检测到/尚未创建 · 保存方案、备份与用量数据`。
- `tests/ui.mjs`：
  - mock `initial()` 增加：
    ```js
    environment: {
      configDir: { path: '/home/demo/.claude', exists: true },
      configSource: 'default',
      project: { path: '/home/demo/work', exists: true },
      projectConflict: false,
      policyDir: { path: '/etc/claude-code', exists: true },
      dataDir: { path: '/home/demo/.ccct', exists: true },
    },
    ```
  - 在「页面无脚本错误」前插入步骤（保持结束时主题为浅色）：
    - 主题切换：断言初始 `document.documentElement.dataset.theme === 'light'`；点击 `[aria-label="深色模式"]`；等待 `dataset.theme === 'dark'` 且 `localStorage.getItem('theme') === 'dark'` 且出现 `[aria-label="浅色模式"]`；reload 后等待 `.top` 且 `dataset.theme === 'dark'`；点击 `[aria-label="浅色模式"]` 切回并等待 `dataset.theme === 'light'`；设置 `localStorage.setItem('theme','bogus')` 后 reload，等待 `.top` 且 `dataset.theme === 'light'`（并确保最终 `theme` 回到 light）。
    - 配置目录检测：断言 `.configSwitch` 文本含 `~/.claude`；点击 `.configSwitch`；等待 `dialog[open]` 文本同时包含「配置目录」「用户配置目录」「/home/demo/.claude」「当前项目目录」「/home/demo/work」「数据目录」「/home/demo/.ccct」；点击关闭按钮。
- `README.md`：在功能说明中补充底部配置目录检测与明暗切换（偏好保存在本机 `localStorage`）。

- [ ] **Step 4: 运行测试确认通过**

Run: `node --test tests/core.test.mjs`
Expected: PASS。
Run: `npm run build:renderer && npm run test:ui`
Expected: 全部 UI 步骤 PASS（含主题与配置目录弹窗步骤）。

---

### Task 6: 主题 token 化（styles.css 与 editors.css 全量去硬编码色值）

**Files:**
- Create: `tests/theme.test.mjs`
- Modify: `package.json`（`test:unit` 加入 `tests/theme.test.mjs`）
- Modify: `src/styles.css`
- Modify: `src/editors/editors.css`

**Interfaces:**
- Consumes: Task 5 设置 `html[data-theme='light' | 'dark']`。
- Produces: `:root` 浅色 token 集合与 `:root[data-theme='dark']` 深色覆盖；两文件规则区无字面色值。

**Token 最低集合与深色值（必须与 spec 一致）：**
- 基础语义：`--text`, `--secondary`, `--muted`, `--hint`, `--line`, `--faint`, `--paper`, `--nav`, `--surface`, `--soft`, `--field`, `--hover`, `--accent`, `--accent-strong`, `--accent-border`, `--ink`, `--tint`, `--on-accent`, `--success`, `--bad`。
- 其它（可命名自定，但规则必须引用）：`--focus-ring`、阴影（卡片/浮层/弹窗/toast 等）、`--overlay`、`--toast-bg`、`--toast-ink`、`--tooltip-bg`、`--tooltip-ink`、`--tooltip-muted`、`--heat-0`…`--heat-4`、`--diff-plus-bg`、`--diff-plus-ink`、`--diff-minus-bg`、`--diff-minus-ink`、`--ok-bg`/`--ok-ink`/`--ok-line`、`--warn-bg`/`--warn-ink`/`--warn-line`、`--error-bg`/`--error-ink`/`--error-line`。
- 浅色保持现有观感；`--nav: #fcfbf9`、`--hover: #f4f3ef`、`--field: #f5f5f2`、`--secondary: #53514b`、`--hint: #98968f`、`--faint: #efeee9`（与 claude-config 对齐）；现有 `--accent:#cb603f`、`--ink:#ae492c`、`--tint:#fbece5`、`--text:#252521`、`--muted:#74746e`、`--line:#e5e4de`、`--surface:#fff`、`--soft:#f7f7f4`、`--paper:#fbfbf9`、`--success:#21865c`、`--bad:#b33824` 保留。
- 深色（对齐 claude-config）：`--text:#f1ede8`、`--secondary:#d0cbc3`、`--muted:#aaa59e`、`--hint:#a29b93`、`--line:#403d39`、`--faint:#393732`、`--accent:#f58562`、`--ink:#ff976f`、`--tint:#4b3128`、`--success:#82d5a4`、`--paper:#1c1b19`、`--nav:#21201e`、`--surface:#272623`、`--soft:#302e2b`、`--field:#302e2b`、`--hover:#34322f`、`--bad:#ff8a7a`；热力图 `--heat-0:#302e2b`、`--heat-1:#4b3128`、`--heat-2:#7a4230`、`--heat-3:#b5593a`、`--heat-4:#f58562`；状态色建议 `--error-ink:#ff8a7a`/`--error-bg:#4b2a26`、`--warn-ink:#e2b56b`/`--warn-bg:#4b3b22`、`--ok-ink:#82d5a4`/`--ok-bg:#243b2d`，边框取对应中间色。
- `:root` 加 `color-scheme: light`；`:root[data-theme='dark']` 加 `color-scheme: dark`。

- [ ] **Step 1: 写失败的 CSS 静态测试**

创建 `tests/theme.test.mjs`：

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const css = fs.readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8')
const editors = fs.readFileSync(new URL('../src/editors/editors.css', import.meta.url), 'utf8')
const stripRoot = (text) =>
  text.replace(/:root(?:\[data-theme=['"]?dark['"]?\])?\s*\{[^{}]*\}/g, '')

test('all color literals live inside theme token blocks', () => {
  for (const [name, source] of [['styles.css', css], ['editors.css', editors]]) {
    const rules = stripRoot(source)
    assert.doesNotMatch(rules, /#[0-9a-fA-F]{3,8}\b/, name + ' has a hard-coded hex color')
    assert.doesNotMatch(rules, /\b(?:rgb|rgba|hsl|hsla)\(/, name + ' has a hard-coded color function')
    assert.doesNotMatch(
      rules,
      /\b(?:background|color|border(?:-color)?|fill|stroke)\s*:\s*(?:white|black)\b/i,
      name + ' has a hard-coded keyword color',
    )
  }
})

test('dark theme defines the core palette and color-scheme', () => {
  const dark = css.match(/:root\[data-theme=['"]?dark['"]?\]\s*\{([^{}]*)\}/)
  assert.ok(dark, 'dark token block exists')
  assert.match(css, /color-scheme:\s*light/)
  assert.match(dark[1], /color-scheme:\s*dark/)
  for (const token of [
    '--text', '--secondary', '--muted', '--hint', '--line', '--faint', '--accent', '--ink',
    '--tint', '--success', '--bad', '--paper', '--nav', '--surface', '--soft', '--field',
    '--hover', '--heat-0', '--heat-4',
  ]) {
    assert.match(dark[1], new RegExp(token + '\\s*:'), token)
  }
})
```

更新 `package.json` 的 `test:unit` 加入 `tests/theme.test.mjs`。

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test tests/theme.test.mjs`
Expected: FAIL（现有规则区含大量 hex；无暗色块）。

- [ ] **Step 3: 实现 token 化与暗色块**

- `styles.css`：把上述 token 写入 `:root`，加 `:root[data-theme='dark']`；逐段把规则里的 hex/rgba/渐变/阴影/`white` 改为 token 引用，重点覆盖：侧栏旧样式（Task 7 会重写，但先 token 化避免遗漏）、按钮/输入框/下拉、卡片、弹窗与 `::backdrop`、作用域菜单、JSON 编辑器、用量页（进度条、热力图、tooltip、错误/空状态）、参考中心（tabs、卡片、预览框）、扩展文件页、toast/提示、窗口控件 hover、滚动条颜色。允许将同一颜色的不同阴影/渐变定义为额外 token（如 `--shadow-card`、`--shadow-pop`），只需保证规则区无色值。
- `editors/editors.css`：把 13 处状态色（`#bc403a`、`#fbece8`、`#995e25`、`#a53c36`、`#f0d4cd`、`#fff6e6`、`#8a5a16`、`#f0e0c0`、`#eef7ef`、`#2e6b3a`、`#cfe4d3`）替换为 `--error-*`/`--warn-*`/`--ok-*` token；`color-mix(... var(--accent) ...)` 保留（已依赖 token）。
- 注意 `:root` 媒体查询里的尺寸变量（`--sidebar` 等）不要放颜色 token，保持原样即可。

- [ ] **Step 4: 运行测试确认通过**

Run: `node --test tests/theme.test.mjs`
Expected: PASS。
Run: `npm run test:unit`
Expected: 全部 PASS。
Run: `npm run build:renderer`
Expected: 构建成功。

---

### Task 7: 侧栏视觉规格、搜索面板样式、响应式整理与最终验证

**Files:**
- Modify: `src/styles.css`
- Modify: `tests/ui.mjs`
- Modify: `CLAUDE.md`（`前端结构` 段落补充新增模块与主题机制；该文件当前未纳入 git，只改内容不提交）

**Interfaces:**
- Consumes: Task 2 的 `.navItem`/`<h3>` 分组 DOM、Task 4 的 `.quickFind`/`.find-box`/`.results` DOM、Task 5 的 `.navBottom`/`.configSwitch` DOM 与主题切换、Task 6 的 token 集合。
- Produces: 与 spec「视觉规格」一致的侧栏与搜索面板样式；整理后的旧响应式块。

**视觉规格（均使用 token，不得引入字面色值）：**
- `aside`：`background: var(--nav)`；`padding: 0`（去掉整体 `0 15px`）；其余定位/宽度/边框保留。
- `.brand`：`min-height: 69px; padding: 0 22px; gap: 10px;`；logo `width: 32px`；标题 20px / 字重 660 / `letter-spacing: -0.68px`（无衬线继承）；副标题 11.5px `var(--muted)` `letter-spacing: .4px`；移动端 `.brand .iconBtn` 显示规则保留。
- `.quickFind`：`display: flex; align-items: center; margin: 10px 17px 4px; height: 36px; border: 1px solid var(--line); background: var(--surface); border-radius: 8px; gap: 9px; color: var(--muted); padding: 0 9px 0 11px; font-size: 13px; flex: none;`；`.quickFind:hover { background: var(--hover) }`；`kbd` 在按钮内 `margin-left: auto; border: 1px solid var(--line); font-size: 11px; line-height: 18px; padding: 0 5px; border-radius: 4px; background: var(--paper); color: var(--hint);`（与现有全局 `kbd` 样式协调，可复用/覆盖）。
- `aside nav`：`padding: 0 14px 15px; overflow-y: auto; flex: 1;` 细滚动条；删除旧 `aside footer`、`.subNav`、旧 `.search` 侧栏输入框样式（如无其它引用）。
- `aside h3`（替换原 `aside h4`）：`font-size: 11.5px; letter-spacing: .4px; margin: 21px 13px 7px; color: var(--hint); font-weight: 500;`。
- `.navItem`：`min-height: 39px; padding: 0 13px; gap: 12px; border-radius: 8px; margin: 2px 0; font-size: 14px; font-weight: 500; color: var(--secondary); width: 100%; text-align: left;`；图标 18px、`stroke-width: 1.8`；hover `background: var(--hover)`；`.navItem.current { color: var(--ink); background: var(--tint); font-weight: 600 }` 且图标 `stroke-width: 2`；保留 `.navItem small` 计数样式但用 token（如 `background: var(--faint)`）。原 `.navItem svg` 颜色覆盖按新 token 调整，避免把当前项图标染成旧灰色（当前项图标颜色继承 `currentColor`/`var(--ink)`）。
- `.navBottom`：`display: flex; align-items: center; flex: none; border-top: 1px solid var(--line); padding: 11px 15px; gap: 8px;`。
- `.configSwitch`：`display: flex; align-items: center; flex: 1; min-width: 0; min-height: 36px; padding: 0 8px; border-radius: 7px; gap: 9px; font-size: 13px; color: var(--secondary);`；`i` 7px 圆点，默认琥珀色（token，如 `--dot-idle` 浅色 `#b99a68`，暗色可同色）、`.online` 绿色 `#54a57c` 带光圈、`.conflict` 用 `var(--bad)`；`span` 单行省略；`svg` `margin-left: auto; color: var(--muted)`；hover `background: var(--hover)`。
- `.navBottom .iconBtn`：32×32，图标 17px；hover `var(--hover)`。
- 搜索面板：`.find-box { position: relative }`；`.find-box > svg { position: absolute; left: 12px; top: 13px; width: 18px; height: 18px; color: var(--muted) }`；`.find-box input { width: 100%; height: 44px; padding-left: 40px; font-size: 14px; }`；`.results { margin: 13px -5px -6px; overflow: auto; max-height: 51vh; }`；`.results button { display: flex; align-items: center; gap: 12px; padding: 10px 12px; border-radius: 8px; width: 100%; font-size: 14px; }`；`.results button[data-selected='true'] { background: var(--tint); color: var(--ink); }`；`.results button:hover { background: var(--hover); }`；`.results button > svg { width: 17px; height: 17px; flex: none; }`；`.results span { flex: 1; min-width: 0; overflow-wrap: anywhere; }`；`.results small, .results em { font-size: 12px; color: var(--muted); font-style: normal; display: block; }`；`.results em { margin-left: auto; flex: none; }`。
- 响应式整理（严格按 spec）：
  - 删除 `@media (min-width: 1550px)` 中的 `:root { --sidebar: 254px }` 与 `.navItem` 规则；保留 `.setting`、`.columns`、`.group`。
  - 删除 `@media (max-height: 900px)` 中的 `.navItem`、`.brand`、`.search`、`aside h4`、`aside footer`；保留 `.pageTitle`。
  - 删除 `@media (max-height: 795px) and (min-width: 921px)` 中的 `.navItem, aside footer .navItem`、`.brand`、`aside h4`；保留 `.pageTitle`、`.setting`、`.cardTitle`、`.preview .code` 规则。
  - 删除 `@media (max-width: 1270px)` 中的 `aside { padding-inline }`、`.brand { padding-inline / gap }`、`.brand strong`、`.brand img`；保留 `:root` 的 `--sidebar: 212px`、`--gutter`、`--bar` 与其余工作区规则。
  - 删除 `@media (max-width: 1110px)` 中的 `.navItem { gap: 9px; font-size: 13px }`；保留 `--sidebar: 198px` 与其它规则。
  - 保留 `@media (max-width: 920px)` 的 `--sidebar: 0px`、`aside { width: 235px; visibility: hidden; transform: ... }`、`aside.opened`、`.mobileMenu, .brand .iconBtn { display: flex }` 等移动抽屉规则。
  - 新增（放在导航规则附近）：
    ```css
    @media (min-height: 950px) {
      .navItem { min-height: 42px; }
      aside h3 { margin-top: 24px; }
    }
    @media (max-height: 865px) {
      aside h3 { margin: 16px 13px 6px; }
      .navItem { min-height: 36px; margin: 1px 0; }
      .navBottom { padding-block: 9px; }
      .quickFind { margin-top: 4px; }
    }
    @media (max-height: 800px) {
      aside h3 { margin-top: 12px; }
      .navItem { min-height: 33px; }
      .navBottom { padding-block: 5px; }
    }
    ```
  - 注意新增的 `.configSwitch i` 状态色等若需 hex，放入 `:root`/dark token 块，满足 `tests/theme.test.mjs`。

- [ ] **Step 1: 在 `tests/ui.mjs` 添加侧栏视觉与主题断言步骤**

在「页面无脚本错误」前追加（确保此前的主题步骤最终为浅色）：

```js
await stepRun('侧栏分组、视觉规格与暗色变量', async () => {
  const labels = await evaluate(`[...document.querySelectorAll('aside nav h3')].map((el) => el.textContent)`)
  assert.deepEqual(labels, ['基础配置', '能力扩展', '个性化', '账户与系统', '工具与参考'])
  assert.equal(await evaluate(`document.querySelector('.quickFind kbd')?.textContent`), 'Ctrl K')
  assert.equal(await evaluate(`Math.round(document.querySelector('aside').getBoundingClientRect().width)`), 236)
  assert.equal(await evaluate(`Math.round(document.querySelector('.brand').getBoundingClientRect().height)`), 69)
  assert.equal(
    await evaluate(`getComputedStyle(document.documentElement).getPropertyValue('--nav').trim()`),
    '#fcfbf9',
  )
  assert.equal(await evaluate(`document.querySelectorAll('aside nav .navItem').length`), 29)
  await evaluate(`window.__t.clickSelector('button[aria-label="深色模式"]')`)
  await waitFor(`document.documentElement.dataset.theme === 'dark'`, '切到暗色')
  assert.equal(
    await evaluate(`getComputedStyle(document.documentElement).getPropertyValue('--nav').trim()`),
    '#21201e',
  )
  await evaluate(`window.__t.clickSelector('button[aria-label="浅色模式"]')`)
  await waitFor(`document.documentElement.dataset.theme === 'light'`, '切回浅色')
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npm run build:renderer && npm run test:ui`
Expected: FAIL（侧栏分组标题样式/DOM 计数或 `--nav` 尚未按新规格）。

- [ ] **Step 3: 实现侧栏视觉样式、搜索面板样式与响应式整理**

按上面的视觉规格和响应式整理逐项修改 `src/styles.css`。同步检查旧选择器（`.search`、`aside footer`、`aside h4`、`.subNav`、`@media` 旧规则）是否还有引用；删除不再使用的规则，避免与新规格冲突。若某状态色需要新增 token，同时补进浅色与深色块。更新 `CLAUDE.md` 的「前端结构」段落，提及 `navigation.mjs`、`navIcons.jsx`、`search.mjs`/`search.jsx`、`core.mjs` 的 `configEnvironment` 与 `styles.css` 的 `data-theme` 主题 token。

- [ ] **Step 4: 全量验证**

Run: `npm run test:unit`
Expected: 全部 PASS（含 navigation、search、theme、guide、core 测试）。
Run: `cargo test --manifest-path src-tauri/Cargo.toml`
Expected: 全部 PASS。
Run: `npm test`
Expected: Node 与 Rust 全部 PASS。
Run: `npm run build:renderer`
Expected: 构建成功。
Run: `npm run test:ui`
Expected: 全部 UI 流程步骤 PASS（含搜索、主题、配置目录、侧栏视觉步骤）。
Run: `git diff --stat`（查看工作区改动；不要执行 git commit）。

可选手动检查：用隔离目录启动 `./src-tauri/target/debug/ccct --home /tmp/ccct-demo-home --project /tmp/ccct-demo-project --devtools`（需先构建 Rust 调试版），在浅/深两套主题下检查表单、弹窗、JSON 编辑器、概览图表、参考中心、扩展文件与侧栏高度断点（950/865/800）。
