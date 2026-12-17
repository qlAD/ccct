# 校验与安全

CCCT 的核心目标是「改得对、改得安全、能回滚」。本页说明校验体系、写入协议、文件安全边界与数据流。

## 数据流总览

![应用配置与备份恢复数据流](assets/data-flow.svg)

## 前后端两套校验

前端校验用于渲染时即时提示；Rust 后端在写入（`apply_change`、`restore_backup`）和 Markdown 方案保存前再次强制校验。两侧共用同一份 `data/` 目录与 `src/reference.json`，规则与文案保持一致：

- **错误**：`level: "error"`，阻止写入，Tauri 命令返回 `422` 与 `issues`。
- **警告**：仅提示，由用户人工核对后决定是否继续。
- **未知设置**：保留并只给警告，避免因 CLI 版本差异丢失新键。

| 规则范围 | 前端位置 | Rust 位置 |
| --- | --- | --- |
| 设置目录与通用校验 | `shared/catalog.mjs` | `src-tauri/src/validation/` |
| MCP 校验 | `server/mcp.mjs` | `src-tauri/src/validation/` |
| 指令校验 | `server/instructions.mjs` | `src-tauri/src/validation/` |
| 快捷键校验 | `src/keybindings.mjs` | `src-tauri/src/validation/` |

修改规则时必须在两侧同步修改并补充两侧测试，详见 [贡献与目录数据](contributing.md)。

## 校验覆盖范围

- **目录与结构**：随包 JSON Schema 与 `data/entries.json` 元数据，覆盖设置、默认值、范围、枚举与子项结构；Schema 基于 SchemaStore 的 Apache-2.0 架构修改并补足官方文档中的较新字段。
- **权限规则**：权限模式说明、规则分类、多类匹配提示、额外目录、读取限制、`disableBypassPermissionsMode` 联动、项目/本地作用域禁用与跳过确认二次确认。
- **Hooks**：35 个事件与 command、http、mcp_tool、prompt、agent 处理器；表单按事件限制可用类型与选项——`Setup` 仅命令，`SessionStart` 仅命令或 MCP 工具（并提示启动时尚未连接），`if` 仅过滤类事件，`Interrupt` 不提供后台运行，填写 `args` 后隐藏 `shell`，`FileChanged` 匹配条件按文件名列表校验且必填。
- **环境变量**：439 个官方变量与自定义变量；写入 `env` 时使用字符串；仅启动环境可用或已弃用的变量标记为「仅参考」，项目/本地范围提示受限变量与凭据风险。
- **MCP 与托管 MCP**：服务名称、命令/URL、传输类型、托管策略限制与 CIDR/OIDC 等。
- **快捷键**：28 个上下文、142 个动作；支持按键序列与解除绑定，校验按键格式、保留键与重复映射。
- **指令与扩展文件**：CLAUDE.md 原样保存；扩展文件按类型校验 YAML 文件头（子代理必填 `name`/`description`）、工作流 `meta` 声明与主题 JSON；名称拒绝路径分隔符、Windows 保留名与保留目录，并限制嵌套深度。
- **其他**：路径、版本号、端口、数组长度与跨字段依赖等。

## 写入协议

1. 前端提交时携带当前 `revision`，由路径、scope、项目与磁盘原文计算。
2. Rust 重算 `revision`，不一致返回 `409`（外部修改冲突），拒绝覆盖。
3. 写入前校验；错误返回 `422` 阻止写入。
4. 保存上一版本快照到 SQLite `backups` 表（包括「文件原本不存在」这一状态），快照带 SHA-256 校验和。
5. 更新已有文件使用同目录临时文件 + `fsync` + `rename`；新建文件使用硬链接（不支持时回退独占创建）避免覆盖并发创建的同名文件；新文件权限 `0600`，保留已有权限。
6. 返回完整 state（含 `project`、`scopes`、`profiles`、`backups`、`warnings`），前端直接以返回值替换本地状态。

### 恢复与备份

- 恢复前先校验备份的 SHA-256，被篡改则拒绝。
- 恢复前会为当前状态再建一份备份，避免恢复本身造成不可逆丢失。
- 支持删除新建文件、逐字节恢复 BOM/CRLF，以及撤回「第一次文件创建」。
- 备份不会自动清理，可手动清理 `<home>/.ccct/ccct.db` 中的旧记录。
- `localMcp` 备份按 `target_digest`（含项目路径）隔离，跨项目不会串用。

## 文件安全

- **防符号链接/硬链接**：拒绝直接读写符号链接形式的目录/目标文件与硬链接；扩展文件逐级检查父目录。
- **防 TOCTOU**：Unix 下读取先以 `O_NOFOLLOW` 打开，再复核打开后的 inode/dev/nlink 与大小，防止检查后被替换。
- **严格 UTF-8 与 BOM**：严格 UTF-8 解码并保留 BOM，以便逐字节备份/恢复。
- **无损数字**：`.claude.json` 的部分更新保留不相关字段，并保持大整数/高精度小数原字面量不丢失。
- **大小上限**：一般文件/读取上限 2 MiB，`.claude.json` 可读到 64 MiB。
- **项目重叠保护**：项目目录为主目录或与用户配置目录（含 `CLAUDE_CONFIG_DIR`）重合时，项目级作用域只读并拒绝选择。

## 桌面安全边界

- 页面只通过 Tauri 命令访问 Rust 后端；`src-tauri/capabilities/default.json` 仅开放 `core:default`、`dialog:default`、`opener:default`。
- CSP 禁止外部脚本与连接；不监听本地端口、不上传配置、不调用模型、不执行导入的钩子或连接 MCP 服务。
- 自动更新仅在用户点击托盘「检查更新…」时主动触发，请求 GitHub Releases 上的 `latest.json`，且下载的更新包必须通过配置的签名公钥校验；未配置更新公钥的构建不会访问网络。
- 外部链接由 `open_external` 校验 `http/https/mailto` 后交给系统浏览器。
- 托管作用域（`managed-settings.json` 与 `managed-settings.d/*.json`、`managed-mcp.json`、托管 `CLAUDE.md`）只读，写入/恢复返回 `403`。

## 验证边界

目录覆盖以随包离线快照为准。合并预览仅对本地文件和当前草稿建模，不解析 MDM、系统注册表、在线策略、账户授权、项目可信度、Shell 环境或实时会话覆盖；是否生效以本机 Claude Code 为准。应用后可在 Claude Code 中使用 `/status` 检查设置来源，用 `claude doctor` 检查未加载项。
