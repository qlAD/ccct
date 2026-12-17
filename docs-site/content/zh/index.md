# CCCT 文档

Claude Code Configure Tool（CCCT）是一个纯本地桌面应用，用于可视化管理本机 Claude Code 的 15 个配置作用域：设置、`.claude.json` 三视图、MCP、快捷键、CLAUDE.md 指令、托管策略与扩展文件，并在首屏「概览」显示本机 Token 热力图与用量统计。

![CCCT 架构](assets/architecture.svg)

## 主要能力

- **完整配置目录**：262 项设置记录（196 个顶层键 + 66 个子项或数组值）、439 个环境变量、35 个 Hook 事件、28 个上下文 / 142 个快捷键动作、83 个 CLI 参数。
- **双端一致校验**：前端 JS 即时提示，Rust 在写入前再次强制校验；错误阻止写入，警告仅提示，未知设置保留并警告。
- **纯本地写入协议**：revision 冲突检测、写前快照备份、SHA-256 恢复校验、同目录临时文件 + fsync + rename 原子写入、BOM/CRLF 逐字节还原。
- **15 个配置作用域**：user/project/local 设置、`.claude.json` 全局偏好 / 用户 MCP / 本地 MCP、项目 MCP、快捷键、5 类 CLAUDE.md、托管设置 / MCP / 指令（只读）。
- **扩展文件管理**：技能、命令、子代理、规则、工作流、输出风格、终端主题，以及项目补充文件。
- **离线参考中心与 CLI 参数构建**：227 个文档主题、130 条会话命令、37 条终端命令、83 个 CLI 参数、35 个 Hook 事件、439 个环境变量。
- **方案、备份与用量统计**：方案保存在 SQLite；用量统计只读 `projects/**/*.jsonl` 的 `message.usage`，不读取对话正文，不估算费用。
- **安全边界**：不监听任何本地端口、不调用模型、不执行导入的钩子或连接 MCP 服务；仅当用户主动点击托盘「检查更新…」时访问 GitHub Releases 并校验更新签名。Tauri capabilities 仅开放 `core`、`dialog`、`opener`，CSP 禁止外部脚本与连接。

![常用设置与实时预览](assets/preview.png)

## 文档导航

- [快速开始](getting-started.md)：环境要求、构建、隔离试用与第一次修改。
- [配置作用域](scopes.md)：15 个作用域的路径、读写边界与扩展文件。
- [校验与安全](validation.md)：校验体系、写入协议、备份恢复与数据流。
- [常见问题](faq.md)：平台差异、环境变量、备份与用量统计等。
- [贡献与目录数据](contributing.md)：开发、校验同步、目录数据与翻译贡献流程。

## 设计原则

- **纯本地**：配置目录、校验规则和界面随包提供；运行时不监听端口，除用户主动点击托盘「检查更新…」外不联网。
- **不替用户执行**：CCCT 只管理配置参数和固定位置的文件，不安装插件、不部署组织策略、不执行导入的钩子。
- **可核对、可回滚**：每次写入前保存上一版本快照，恢复前再次校验并备份；外部修改会导致写入被拒绝。
- **以官方文档为准**：目录覆盖以随包离线快照为准，是否生效以本机 Claude Code 为准。

## 项目信息

- 源码：[github.com/qlAD/ccct](https://github.com/qlAD/ccct)
- 许可：[MIT](https://github.com/qlAD/ccct/blob/main/LICENSE)
- 技术栈：Tauri 2 + Rust + React 19 + Vite + SQLite
- 文档站源码：`docs-site/`，构建命令 `npm run docs:build`
