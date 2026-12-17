# 贡献与目录数据

欢迎通过 issue 与 Pull Request 参与 CCCT。完整协作规范见仓库中的 [CONTRIBUTING.md](https://github.com/qlAD/ccct/blob/develop/CONTRIBUTING.md)、[SECURITY.md](https://github.com/qlAD/ccct/blob/develop/SECURITY.md) 与 [CODE_OF_CONDUCT.md](https://github.com/qlAD/ccct/blob/develop/CODE_OF_CONDUCT.md)。

## 开发与验证

```bash
npm install
npm run test:unit      # Node 规则与文档测试
npm run test:rust      # Rust 集成测试
npm test               # 先 Node 后 Rust
npm run build:renderer # 前端构建
npm run test:ui        # 无头 Chromium UI 流程测试（需先构建前端）
npm run docs:build     # 构建文档站到 docs-site/dist
npm run version:check  # 校验各版本号文件一致
```

分支与提交遵循 GitFlow 与 Conventional Commits：`feature/<slug>` 从最新 `origin/develop` 切出并 PR 到 `develop`；`release/<version>` 与 `hotfix/<slug>` 按流程合入 `main` 后再回合并 `develop`；合并使用 merge commit，不使用 squash 或 rebase。提交前至少运行 `npm test`。

## 修改校验规则

前端与 Rust 各有一套校验，修改规则时必须同步两侧并补充两侧测试：

| 规则范围 | 前端位置 | Rust 位置 |
| --- | --- | --- |
| 设置目录与通用校验 | `shared/catalog.mjs` | `src-tauri/src/validation/` |
| MCP 校验 | `server/mcp.mjs` | `src-tauri/src/validation/` |
| 指令校验 | `server/instructions.mjs` | `src-tauri/src/validation/` |
| 快捷键校验 | `src/keybindings.mjs` | `src-tauri/src/validation/` |

- 文案与判定结果保持一致；未知设置保留并仅警告；错误 `level: "error"` 以 422 阻止写入。
- Node 测试位于 `tests/*.test.mjs`，Rust 测试位于 `src-tauri/tests/validation_tests.rs` 等。
- 安全边界不要放宽：不引入后台网络请求（自动更新仅在用户主动点击托盘「检查更新…」时访问更新清单并校验签名）、本地监听端口、远程脚本或遥测；测试必须使用临时目录与 `--home` / `--project` 隔离，禁止读写真实用户配置。

## 贡献配置目录与翻译

目录数据是构建产物，也是前端与 Rust 共用的契约。**不要手工编辑生成后的 `data/*.json` 或 `src/reference.json`**；请修改生成脚本、翻译表或上游快照后重新生成。详细说明见 [data/CONTRIBUTING.md](https://github.com/qlAD/ccct/blob/develop/data/CONTRIBUTING.md)。

### 准备上游快照

需要自行下载官方文档汇编与 SchemaStore 架构（这些文件不入库）：

```bash
mkdir -p .research
curl -fsSL https://code.claude.com/docs/llms-full.txt -o .research/llms-full.txt
curl -fsSL https://json.schemastore.org/claude-code-settings.json -o .research/schema.json
```

### 重新生成与验证

```bash
node scripts/catalog.mjs    # data/entries.json、envVars.json、schema.json、coverage.json
node scripts/guide.mjs      # data/guide.json（参考中心，也可传入 llms-full.txt 路径）
node scripts/reference.mjs  # src/reference.json（快捷键上下文/动作、CLI flags）
npm test                    # 数据被 Rust include_str! 内嵌，必须重新编译
npm run build
```

生成器在索引、字段说明或翻译缺失时会报错；上游文档变化后需要核对新增选项与弃用项，更新翻译表与测试基线。`data/coverage.json` 记录两段参考文本与上游 Schema 的 SHA-256 以及各类条目计数。

### 翻译文件格式

| 文件 | 格式 | 说明 |
| --- | --- | --- |
| `scripts/catalog.zh.txt` | 每行 `<key> <标签>\|<简述>` | 设置项中文标签与简述；缺少翻译会报错 |
| `scripts/catalog.env.zh.txt` | 每行 `<名称> <说明>` | 环境变量说明；名称省略 `CLAUDE_CODE_` 前缀，`VERTEX_REGION_CLAUDE_*` 与 `ANTHROPIC_DEFAULT_*_MODEL*` 由脚本生成 |
| `scripts/guide.zh.json` | JSON：`docs`（`{group,title}`）、`commands`、`cli`、`flags`、`events`（名称到说明的映射） | 参考中心中文标题与简述 |

修改后重新运行对应生成器；若某个键缺失或重复，生成器会抛出明确错误。翻译应准确对应官方含义，简洁且避免误导。

## 贡献文档站

文档站源码位于 `docs-site/`：

- `docs-site/content/zh/*.md` 与 `docs-site/content/en/*.md`：中英文页面 Markdown，页面集合一致。
- `docs-site/assets/`：样式、架构图、数据流图、预览图与标志。
- `scripts/build-docs.mjs`：零依赖静态生成器，输出到 `docs-site/dist/`（已忽略），支持 `--out <目录>`。

```bash
npm run docs:build
npm run test:unit   # 包含文档站构建与链接校验测试
```

页面内的相对链接可写 `.md`（生成时转为 `.html`）；图片使用 `assets/...`。文档站由 GitHub Actions 从 `main` 分支构建并部署到 GitHub Pages。

## 版本号与发布

版本号在 `package.json`、`package-lock.json`（根包）、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock`（`ccct` 包）与 `src-tauri/tauri.conf.json` 中必须一致：

```bash
npm run version:check                  # 校验以上文件版本一致
npm run version:check -- --tag v2.1.1  # 同时校验与发布 tag 一致
npm run version:set -- 2.2.0           # 同步更新全部版本字段
```

发布前在 `CHANGELOG.md` 添加对应版本条目（标题 `## [x.y.z] - YYYY-MM-DD`）；发布工作流据此生成 Release Notes，并在版本不一致、缺少条目或测试失败时中止。

发布构建矩阵、代码签名、自动更新签名密钥、`latest.json` 生成以及 Homebrew / Scoop / WinGet / AUR 清单见 [packaging/README.md](https://github.com/qlAD/ccct/blob/develop/packaging/README.md)。
