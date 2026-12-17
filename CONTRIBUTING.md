# 贡献指南

感谢关注 CCCT！欢迎通过 issue 报告问题、提出建议，或提交 Pull Request 改进代码、校验规则、文档与配置目录。

参与本项目即表示同意遵守 [行为准则](CODE_OF_CONDUCT.md)。安全问题请勿公开提交 issue，按 [安全策略](SECURITY.md) 私密报告。

## 开始之前

- 搜索现有 issue，确认问题或建议尚未被讨论。
- 较大的改动（新增作用域、修改数据格式、改变存储协议或界面结构）请先开 issue 说明动机与方案，达成一致后再动手。
- 一个 PR 聚焦一个目的，避免混入无关格式化或重构。

## 开发环境

需要 Node.js 22.13+、Rust stable 及 Tauri 2 对应平台依赖，详见 [README](README.md#开始使用)。无 root 权限或缺少 WebKitGTK 开发包时，按 README 使用 `scripts/tauri-env.sh`。

```bash
git clone https://github.com/qlAD/ccct.git
cd ccct
npm install
npm run dev            # 启动 Vite 渲染进程与 Tauri 开发窗口
npm run test:unit      # 前端规则测试
npm run test:rust      # Rust 集成测试
npm test               # 先 Node 后 Rust
```

## 分支与提交（GitFlow）

- `feature/<slug>`：从最新 `origin/develop` 切出，PR 合入 `develop`。
- `release/<version>`：发布准备，从 `origin/develop` 切出，PR 合入 `main`，随后回合并到 `develop`。
- `hotfix/<slug>`：从最新 `origin/main` 切出，PR 合入 `main`，随后回合并到 `develop`。
- 分支名使用小写英文、数字与连字符；禁止从 feature 分支直接向 `main` 开 PR。
- 合并统一使用 merge commit，不使用 squash 或 rebase；已推送或已开 PR 的分支不要强推或重写历史。
- 提交信息遵循 [Conventional Commits](https://www.conventionalcommits.org/zh-hans/)：`feat:`、`fix:`、`docs:`、`style:`、`refactor:`、`test:`、`ci:`、`chore:` 等；破坏性变更使用 `!` 或 `BREAKING CHANGE:` 说明。

## 本地验证

提交或开 PR 前运行相关检查并确认通过：

```bash
npm test                   # 必须：Node 测试 + Rust 测试
npm run build:renderer     # 前端改动时运行
npm run test:ui            # 涉及界面流程时运行（需要无头 Chromium，可用 CHROMIUM 指定）
npm run check:release      # 涉及打包或发布脚本时运行
npm run format             # Prettier 格式化前端与脚本
```

- 修改 Rust 或 `data/` 数据后必须重新编译 Rust（`npm run test:rust` 会自动编译）。
- 修改依赖或打包配置后确保 `npm run build` 仍可完成。
- PR 中请写明实际运行的验证命令与结果。

## 修改校验规则：前后端必须同步

前端校验用于即时提示，Rust 后端在写入（`apply_change`、`restore_backup`）和 Markdown 方案保存前强制校验；错误会以 422 阻止写入，警告仅提示。修改规则时请同步修改两侧并补充两侧测试：

| 规则范围 | 前端位置 | Rust 位置 |
| --- | --- | --- |
| 设置目录与通用校验 | `shared/catalog.mjs` | `src-tauri/src/validation/` |
| MCP 校验 | `server/mcp.mjs` | `src-tauri/src/validation/` |
| 指令校验 | `server/instructions.mjs` | `src-tauri/src/validation/` |
| 快捷键校验 | `src/keybindings.mjs` | `src-tauri/src/validation/` |

- 保持文案与判定结果一致；未知设置应保留并仅给出警告，不要拒绝。
- 测试：Node 侧在 `tests/*.test.mjs`，Rust 侧在 `src-tauri/tests/validation_tests.rs`。
- 数据文件 `data/entries.json`、`data/envVars.json`、`data/schema.json`、`data/coverage.json` 与 `src/reference.json` 是构建产物也是共享契约，由 `scripts/` 生成，不要手工编辑；改动后需重新生成并重新编译 Rust。

## 更新配置目录快照

需要自行准备 `.research/llms-full.txt` 与 `.research/schema.json`（见 `data/SOURCES.md`）：

```bash
node scripts/catalog.mjs    # 生成 data/*.json；缺翻译/索引会在 scripts/catalog*.zh.txt 报错
node scripts/reference.mjs  # 生成 src/reference.json
npm test && npm run build   # data/ 被 Rust include_str! 编译期嵌入，必须重新编译 Rust
```

文档变化后需要同步更新 `scripts/catalog.zh.txt`、`scripts/catalog.env.zh.txt`、`scripts/guide.zh.json` 与测试基线；详细流程与翻译文件格式见 [data/CONTRIBUTING.md](data/CONTRIBUTING.md)。

## 代码风格与约定

- 前端无路由、无 TypeScript，使用 React 19 函数组件与 hooks；界面与错误文案均使用中文。
- 样式色值统一取自 `:root` / `:root[data-theme='dark']` CSS 变量，不散落硬编码颜色。
- 格式化使用 `npm run format`（Prettier）。
- 新增或修改作用域需同步 Rust 的 `src-tauri/src/locations.rs::TARGETS` / `Locations::new`、前端 `src/core.mjs` 的 scope 列表与标题，以及 `src/main.jsx`。
- 保持离线与最小权限边界：不要引入后台网络请求（自动更新仅在用户主动点击托盘「检查更新…」时访问更新清单并校验签名）、本地监听端口、远程脚本或遥测；`src-tauri/capabilities/default.json` 与 CSP 仅保留必要权限；外部链接只允许 `http/https/mailto` 并经 `open_external` 校验。
- 写入路径必须维持防符号链接/硬链接、原子替换、revision 冲突检测与备份校验和机制。
- 所有测试必须使用临时目录（`tempfile`）或 `--home` / `--project` 隔离，禁止读写真实用户配置目录。

## 版本号与发布

版本号在以下文件中必须保持一致：`package.json`、`package-lock.json`（根包）、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock`（`ccct` 包）、`src-tauri/tauri.conf.json`。

```bash
npm run version:check                  # 校验以上文件版本一致
npm run version:check -- --tag v2.1.1  # 同时校验与发布 tag 一致
npm run version:set -- 2.2.0           # 同步更新全部版本字段
```

- 发布前在 `CHANGELOG.md` 添加对应版本的条目（标题格式 `## [x.y.z] - YYYY-MM-DD`）；发布工作流会据此生成 Release Notes，缺少条目时发布会失败。
- 发布工作流在构建前会重新运行版本检查、变更日志检查与 `npm test`，并要求 tag 与版本号一致；签名、自动更新与包管理器分发配置见 [packaging/README.md](packaging/README.md)。
- CI 在 PR/push 到 `develop`、`main` 时运行版本检查、Node/Rust 测试与无头 Chromium UI 流程测试；CodeQL 与 Dependabot 配置位于 `.github/`。

## Pull Request

- 显式指定目标分支：`gh pr create --base develop`（`release/*` 与 `hotfix/*` 按流程指向 `main`）。
- 标题遵循 Conventional Commits；正文说明变更摘要、影响范围、验证命令与结果、关联 issue（如 `Closes #123`）。
- 创建前确认分支已基于最新目标分支并完成同步（同步使用普通 merge，不重写已推送历史）。
- 等待并确认所有必需的 GitHub Actions 检查通过，处理完 review 意见后再合并。未经维护者确认不要自行合并 PR 或打 tag。
- 不要在 issue、PR、日志或截图中粘贴真实配置、令牌、API Key 或其他敏感信息。
