# 配置作用域

CCCT 共管理 **15 个配置作用域**，并在「扩展文件」页面按白名单管理用户级与项目级扩展文件。作用域集合和路径由 Rust 的 `locations.rs::TARGETS` / `Locations::new` 定义，前端在 `src/core.mjs` 与 `src/main.jsx` 中同步维护。

## 作用域与文件位置

| 作用域 | 对应位置 | 读写 |
| --- | --- | --- |
| 用户、项目、项目本地 | `~/.claude/settings.json`、`.claude/settings.json`、`.claude/settings.local.json` | 读写 |
| 全局偏好、用户 MCP、本地 MCP | `~/.claude.json` 中公开的偏好、`mcpServers`、`projects[项目路径].mcpServers` | 读写（仅公开字段，保留其他字段） |
| 项目 MCP、快捷键 | `.mcp.json`、`~/.claude/keybindings.json` | 读写 |
| 用户、项目、目录和本地指令 | `~/.claude/CLAUDE.md`、`./CLAUDE.md`、`./.claude/CLAUDE.md`、`./CLAUDE.local.md` | 读写（Markdown 原样保存） |
| 托管策略、托管 MCP、托管指令 | 系统策略目录中的 `managed-settings.json`、`managed-settings.d/*.json`、`managed-mcp.json`、`CLAUDE.md` | 只读（403），可存草稿/导出 |

- 托管策略中 `managed-settings.d/*.json` 按文件名合并；模拟用户目录（`--home`）下策略目录为 `<home>/ClaudeCode`。
- 项目路径严格取所选目录，不自动沿 Git 父目录查找或跳转主工作树。使用子目录或 worktree 时，请先按官方文件位置说明选择正确目录。
- 工具不会修改 Git 忽略规则，请避免提交个人配置和指令。

## `.claude.json` 三视图与隐私

`~/.claude.json` 的全局偏好、用户 MCP、本地 MCP 三个视图共享同一个文件，但每次只读写各自公开字段并保留其他键与数字原字面量：

- 账户、信任与其他项目数据不会返回给页面，也不会写入备份。
- 损坏的 `.claude.json` 只显示错误，不暴露原文。
- 全局偏好只允许官方文档列出的 12 个键。
- 大整数与高精度小数按原字面量保留，不因 JSON 往返丢失精度。

## 扩展文件白名单

「扩展文件」页面管理以下用户级与项目级文件，支持新建草稿、模板、文件头/JSON 校验、文件列表与冲突检测，写入前同样自动备份：

- 用户级与项目级：`skills/<名称>/SKILL.md`、`commands/`、`agents/`、`rules/`、`workflows/`、`output-styles/`
- 仅用户级：`themes/`
- 项目补充文件：`AGENTS.md`、`.claude/AGENTS.md`、`.worktreeinclude`

名称拒绝路径分隔符、Windows 保留名和保留目录，并限制嵌套深度；子代理 YAML 文件头必填 `name`/`description`，工作流校验 `meta` 声明，主题校验 JSON。

## 用量统计的数据边界

「概览」与「用量统计」合并在同一页，默认读取用户配置目录下 `projects/**/*.jsonl` 会话日志：

- 只提取 `assistant` 记录的 `message.usage`（输入、输出、缓存写入、缓存读取 token）与时间、模型、会话、项目路径；不读取、不保存、不显示对话正文与工具输入输出。
- 同一响应按 `message.id`（其次 `requestId`、`uuid`）去重，一次响应只计一次请求。
- 解析结果只缓存元数据与 token 数字到 `~/.ccct/ccct.db`（`usage_files` / `usage_events`），并按文件大小、mtime、前缀哈希与读取偏移增量扫描；每次扫描会对账清理已不存在或不在当前 `projects/` 下的缓存记录。
- 不估算费用；损坏/超长行、无法读取的文件会被跳过并提示；`projects/` 不存在时显示空状态。
- `--home` 模式读取 `<home>/.claude/projects`；否则尊重 `CLAUDE_CONFIG_DIR`，默认 `~/.claude/projects`。

## 项目目录限制

- 项目目录若为主目录或与用户配置目录（含 `CLAUDE_CONFIG_DIR`）重合，项目级作用域会标记为只读并给出原因，选择项目时也会拒绝这类目录。
- 路径切换入口：顶栏文件路径 →「配置文件位置」→「切换项目目录…」，或快捷键 `Ctrl/⌘+Shift+O`。
- 一般文件/读取上限为 2 MiB，`.claude.json` 可读到 64 MiB。

更多安全与校验细节见 [校验与安全](validation.md)。
