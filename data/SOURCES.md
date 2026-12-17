# 配置目录与校验依据

贡献流程、翻译文件格式与测试要求见 [CONTRIBUTING.md](./CONTRIBUTING.md)。

目录从 [Claude Code 官方文档汇编](https://code.claude.com/docs/llms-full.txt) 中的以下页面提取字段标识、范围、默认值、结构示例和枚举。中文标签与简述由本项目编写。

- [All settings](https://code.claude.com/docs/en/settings-reference) 的索引共 262 项。其中 196 项是顶层键，含 12 个 `~/.claude.json` 全局偏好。其余 66 项是嵌套设置或数组选项，含 `remote.defaultEnvironmentId` 和 `strictPluginOnlyCustomization` 的四个选项。6 项已标记弃用或移除，保留供迁移旧文件时识别。
- [Environment variables](https://code.claude.com/docs/en/env-vars#variables) 的变量表共 439 项，含已移除、已弃用及只能由启动环境提供的变量。目录可检索这些名称，写入 `env` 时始终使用字符串。文档未列出的自定义变量也可以使用。
- [Hooks](https://code.claude.com/docs/en/hooks) 覆盖 35 个事件以及 command、http、mcp_tool、prompt、agent 五类处理器。各事件支持的处理器有所区别。
- [Settings files and precedence](https://code.claude.com/docs/en/settings) 提供作用域和合并规则。[Managed MCP](https://code.claude.com/docs/en/managed-mcp) 规定组织下发远程服务时的额外限制。
- 同一份文档汇编还用于生成「参考中心」离线目录 `data/guide.json`：227 个文档主题（按页面 `Source:` 链接去重）、130 条[会话命令](https://code.claude.com/docs/en/commands)、37 条[终端命令](https://code.claude.com/docs/en/cli-reference#cli-commands)、83 个 [CLI 参数](https://code.claude.com/docs/en/cli-reference#cli-flags) 和 35 个 [Hook 事件](https://code.claude.com/docs/en/hooks)。标题、分组与危险命令判定由本项目编写，摘要取自官方文档首句。

[SchemaStore 的 Claude Code 配置架构](https://json.schemastore.org/claude-code-settings.json) 由 [SchemaStore 项目](https://github.com/SchemaStore/schemastore) 维护，采用 [Apache License 2.0](./SchemaStore-LICENSE.txt)。本项目的 `schema.json` 基于它修改，删除上游说明与示例，按官方文档补足较新字段、钩子、模型和凭证选项，修正托管 MCP 的对象结构与权限等规则。验证器解释本项目使用的结构关键字；前端即时校验与 Rust 写入前校验共用同一份 `data/` 数据与结构关键字定义，无需下载外部架构。

## 更新目录

在仓库根目录执行以下 PowerShell 命令。发布包已附离线数据，通常无需手动执行。

```powershell
New-Item -ItemType Directory -Force .research
curl.exe -fsSL https://code.claude.com/docs/llms-full.txt -o .research/llms-full.txt
curl.exe -fsSL https://json.schemastore.org/claude-code-settings.json -o .research/schema.json
node scripts/catalog.mjs
node scripts/guide.mjs
node --test tests/catalog.test.mjs tests/guide.test.mjs
npm run build
```

生成器在索引、字段说明或翻译缺失时报告错误。文档发生变化后需要核对新增选项和弃用项，更新 `scripts/catalog.zh.txt`、`scripts/catalog.env.zh.txt`、`scripts/guide.zh.json`、生成规则和相应的测试基线。环境变量翻译表中的名称省略了 `CLAUDE_CODE_` 前缀。生成的 `coverage.json` 记录两段参考文本和上游 Schema 的 SHA-256，以及各类条目计数。

## 验证边界

验证器检查字段结构、常见取值范围和枚举、工具权限规则、钩子、托管服务以及部分跨字段依赖。普通设置文件中不识别的键会保留并提示，以兼容新版本。全局偏好只允许文档列出的键，账户及其他内部状态不在目录内。

本地静态校验无法确认终端版本、组织策略、账户权限、模型实际可用性、路径是否存在、命令执行结果或服务连通性。应用后可在 Claude Code 中使用 `/status` 确认设置来源，并用 `claude doctor` 检查未生效的条目。
