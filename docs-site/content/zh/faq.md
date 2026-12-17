# 常见问题

## 修改后为什么不生效？

- 部分设置需要新开 Claude Code 会话才会生效。
- 在 Claude Code 中运行 `/status` 检查当前生效的设置来源，运行 `claude doctor` 检查未加载项。
- 合并预览只建模本地文件与当前草稿，不解析 MDM、系统注册表、在线策略、账户授权、Shell 环境或实时会话覆盖。
- 请确认当前选择的「作用域」与项目目录正确；项目路径严格取所选目录，不自动沿 Git 父目录查找。

## Windows 上出现双标题栏怎么办？

v2.1.1 已修复窗口状态恢复时原生装饰导致 Windows 双标题栏的问题。请升级到最新版本；如果仍然出现，请按 issue 模板附上 CCCT 版本、Windows 版本与复现步骤。

## Linux 上没有托盘图标或托盘相关报错？

Linux 托盘依赖 `libayatana-appindicator3` 运行库。托盘创建失败时不会弹出提示，关闭窗口仍按原行为退出。安装对应运行库后重新启动即可；Debian/Ubuntu 构建依赖中包含 `libayatana-appindicator3-dev`。

## `CLAUDE_CONFIG_DIR` 和 `--home` 有什么区别？

- `CLAUDE_CONFIG_DIR`：未指定 `--home` 时覆盖用户配置目录，同时改变 `.claude.json` 的位置；`--home` 模式下忽略该变量。
- `--home <目录>`：使用完全模拟的用户目录（`<home>/.claude`、`<home>/.claude.json`、`<home>/.ccct`、`<home>/ClaudeCode`），不触碰真实配置，适合试用与测试。策略目录在 `--home` 模式下是 `<home>/ClaudeCode`。

## 为什么项目作用域是只读，或无法选择某个项目目录？

项目目录如果就是用户主目录，或者与用户配置目录（包括 `CLAUDE_CONFIG_DIR` 指定的目录）重合，项目级作用域会标记为只读并给出原因，选择项目时也会拒绝这类目录，以避免把配置写回配置目录自身。请选择具体的项目子目录；使用 worktree 时按官方文件位置说明选择正确目录。

## 托管设置为什么不能写入？

系统策略目录中的 `managed-settings.json`（含 `managed-settings.d/*.json` 按文件名合并）、`managed-mcp.json` 与 `CLAUDE.md` 由组织管理员部署，CCCT 只提供查看、保存草稿和导出；写入或恢复返回 `403`。

## 不认识的设置会被删掉吗？

不会。普通设置文件中不识别的键会保留并给出警告，以兼容较新的 Claude Code 版本。不过 `~/.claude.json` 的全局偏好只允许官方文档列出的 12 个键；账户、信任与其他内部状态不属于可编辑范围。

## 备份在哪里？会占满磁盘吗？

- 备份保存在 `<home>/.ccct/ccct.db` 的 `backups` 表中，带 SHA-256 校验和；跨项目备份按 `target_digest` 隔离。
- 备份**不会自动清理**，长期使用后需要手动清理数据库中的旧记录。
- 恢复前会校验备份校验和，并先为当前状态再建一份备份。

## 用量统计读取哪些数据？会计费吗？

- 只读取用户配置目录下 `projects/**/*.jsonl` 中 `assistant` 记录的 `message.usage`（输入、输出、缓存写入、缓存读取 token）及时间、模型、会话、项目路径。
- 不读取、不保存、不显示对话正文与工具输入输出。
- **不估算费用**：不同模型与供应商的定价不在本地离线快照内。
- 同一响应按 `message.id`（其次 `requestId`、`uuid`）去重；解析结果只缓存元数据与 token 数字；每次扫描会清理已不存在的缓存记录。
- 默认尊重 `CLAUDE_CONFIG_DIR`，否则读取 `~/.claude/projects`；`--home` 模式下读取 `<home>/.claude/projects`。

## 构建失败，提示缺少 WebKitGTK / GTK 开发包怎么办？

按 [快速开始](getting-started.md) 安装对应平台的 Tauri 2 依赖。无 root 权限时，可将发行版 `.deb` 解压到本地 sysroot，再执行 `CCCT_SYSROOT=... CCCT_CARGO_HOME=... . scripts/tauri-env.sh` 后构建。

## 如何在 WSL 中使用？

在 WSL2 中按 Linux 步骤安装依赖并构建/运行；窗口显示需要 WSLg（Windows 11）或额外的 X 服务器。托盘依赖 `libayatana-appindicator3`；项目目录请选择 WSL 内可访问的路径。若使用 `CLAUDE_CONFIG_DIR`，请确保它指向 WSL 内的目录。

## 导出会脱敏吗？能完整迁移配置吗？

导出时可选择隐藏环境变量、请求头和常见凭据，但无法识别任意命令、Markdown 或文本中的所有密钥。**若要完整迁移，请取消脱敏并妥善保存文件**；分享前请自行复核。

## CCCT 会联网、上传配置或执行钩子吗？

除用户在托盘菜单主动点击「检查更新…」时会向 GitHub Releases 获取更新清单并校验更新签名外，CCCT 不联网。它不监听任何本地端口、不上传配置、不调用模型，也不执行导入的钩子或连接 MCP 服务；外部链接经 `open_external` 校验 `http/https/mailto` 后才交给系统浏览器打开。

## 自动更新如何工作？

- 发布构建配置更新公钥与签名后，托盘菜单的「检查更新…」才会可用；应用不会在后台自动轮询更新。
- 下载的更新包必须通过配置的公钥校验签名。Linux 上仅 AppImage 支持应用内更新（`deb` / `rpm` 请通过包管理器更新）；macOS universal 与 Windows NSIS 安装版支持应用内更新。
- 未配置更新源的本地或开发构建点击后会提示未配置，不会访问网络；签名、密钥与包管理器分发步骤见 `packaging/README.md`。

## 怎样切换项目目录？

点击顶栏文件路径打开「配置文件位置」弹窗，再点击「切换项目目录…」，或按 `Ctrl/⌘+Shift+O`。切换优先级为：`--project` > 上次选择的项目（`device-settings.json` 的 `lastProject`，仍存在时）> 非根目录且非主目录的当前工作目录 > 用户主目录。
