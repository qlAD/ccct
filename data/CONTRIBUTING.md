# 贡献配置目录与翻译

`data/` 下的 JSON 文件既是构建产物，也是前端 JS 与 Rust 后端共用的契约。**不要手工编辑生成结果**；请修改生成脚本、翻译表或上游快照，再重新生成、编译并运行测试。总体行为与生成依据见 [SOURCES.md](SOURCES.md)。

## 文件与生成脚本

| 生成产物 | 生成脚本 | 输入 |
| --- | --- | --- |
| `data/entries.json`、`data/envVars.json`、`data/schema.json`、`data/coverage.json` | `scripts/catalog.mjs` | `.research/llms-full.txt`、`.research/schema.json`、`scripts/catalog.zh.txt`、`scripts/catalog.env.zh.txt` |
| `data/guide.json` | `scripts/guide.mjs` | `.research/llms-full.txt`、`scripts/guide.zh.json` |
| `src/reference.json` | `scripts/reference.mjs` | `.research/llms-full.txt` |

`catalog.mjs` 可接受两个路径参数覆盖默认位置：`node scripts/catalog.mjs [llms-full.txt] [schema.json]`；`guide.mjs` 与 `reference.mjs` 可接受一个可选的 `llms-full.txt` 路径。

## 准备上游快照

`.research/` 不入库，需要自行下载：

```bash
mkdir -p .research
curl -fsSL https://code.claude.com/docs/llms-full.txt -o .research/llms-full.txt
curl -fsSL https://json.schemastore.org/claude-code-settings.json -o .research/schema.json
```

## 更新流程

```bash
node scripts/catalog.mjs      # 生成 data/entries.json、envVars.json、schema.json、coverage.json
node scripts/guide.mjs        # 生成 data/guide.json
node scripts/reference.mjs    # 生成 src/reference.json
node --test tests/catalog.test.mjs tests/guide.test.mjs
npm test                      # data/ 被 Rust include_str! 编译期嵌入，必须重新编译 Rust
npm run build
```

生成器在索引、字段说明或翻译缺失时会抛出明确错误。上游文档变化后需要核对新增选项与弃用项，同步更新翻译表、生成规则与测试基线。`data/coverage.json` 记录两段参考文本与上游 Schema 的 SHA-256 以及各类条目计数（`settings`、`topLevel`、`global`、`env`、`hooks`）。

## 翻译文件格式

### 设置翻译 `scripts/catalog.zh.txt`

每个设置条目一行，格式为 `<key> <中文标签>|<中文简述>`（空行与 `#` 开头行忽略）：

```text
advisorModel 顾问模型|为顾问工具指定模型。留空时不启用顾问。
```

- 标签与简述以 `|` 分隔，两侧不要留多余空格。
- 与官方设置索引的键一一对应；缺少翻译时 `catalog.mjs` 报错，多余或过期条目也应随上游变更清理。
- 官方文档新增设置后，必须补充对应翻译，否则生成失败。

### 环境变量翻译 `scripts/catalog.env.zh.txt`

每个变量一行，格式为 `<名称> <中文说明>`（名称后第一个空格分隔）：

```text
ANTHROPIC_API_KEY Anthropic API 密钥
```

- 名称省略 `CLAUDE_CODE_` 前缀（脚本生成时自动处理）。
- `VERTEX_REGION_CLAUDE_*` 系列由脚本自动生成说明，无需手写。
- `ANTHROPIC_DEFAULT_{FABLE,HAIKU,OPUS,SONNET}_MODEL` 及其 `_NAME`、`_DESCRIPTION`、`_SUPPORTED_CAPABILITIES` 由 `catalog.mjs` 自动生成。
- 文档未列出的自定义变量不需要翻译，应用仍允许用户使用。

### 参考中心翻译 `scripts/guide.zh.json`

一个 JSON 对象，包含五组映射：

| 键 | 结构 | 说明 |
| --- | --- | --- |
| `docs` | `{ "<页面 slug>": { "group": "...", "title": "..." } }` | 文档主题的分组与中文标题 |
| `commands` | `{ "/命令": "说明" }` | 会话命令 |
| `cli` | `{ "claude ...": "说明" }` | 终端命令 |
| `flags` | `{ "--flag": "说明" }` | CLI 参数 |
| `events` | `{ "EventName": "说明" }` | Hook 事件 |

- 键（名称）必须与官方文档一致；说明为简洁中文。
- `guide.mjs` 会检查重名并输出各分类条目数；新增或移除条目后同步更新翻译与测试基线。

## Schema 与校验规则

`data/schema.json` 基于 [SchemaStore 的 Claude Code 配置架构](https://json.schemastore.org/claude-code-settings.json)（Apache-2.0，许可见 [SchemaStore-LICENSE.txt](SchemaStore-LICENSE.txt)），由 `scripts/catalog.mjs` 在生成时删减上游说明与示例，并按官方文档补足较新字段、钩子、模型、凭证选项，修正托管 MCP 的对象结构与权限规则。

如需调整结构或校验关键字：

1. 修改 `scripts/catalog.mjs` 中的 Schema 处理或 `src-tauri/src/validation/` 的校验逻辑；
2. 同步前端规则（`shared/catalog.mjs`、`server/mcp.mjs`、`server/instructions.mjs`、`src/keybindings.mjs`）与 Rust 规则，保持文案与判定一致；
3. 在 `tests/` 与 `src-tauri/tests/` 两侧补充测试；
4. 重新生成数据并重新编译 Rust（`npm test`）。

未知设置应保留并仅给出警告，不要拒绝；全局偏好只允许官方文档列出的键。

## 提交前检查

- 未直接手改生成的 `data/*.json`、`src/reference.json` 与 `data/coverage.json`（除上游快照变化带来的重新生成结果）。
- `npm test` 通过；涉及构建与打包时运行 `npm run build`。
- 文档与翻译尽量简洁、准确，不泄露个人配置或凭据。
- 遵循 [CONTRIBUTING.md](../CONTRIBUTING.md) 的分支、提交与 PR 规范。
