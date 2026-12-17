# 快速开始

本文介绍如何构建、运行和隔离试用 CCCT，以及第一次修改配置的基本流程。

## 环境要求

- **Node.js 22.13+**（仅构建前端与运行 JS 测试需要）
- **Rust stable** 与 Tauri 2 前置依赖：
  - Linux（Debian/Ubuntu 示例）：`sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev`
  - macOS：Xcode Command Line Tools
  - Windows：WebView2 + MSVC 工具链

## 构建与开发

```bash
npm install
npm run dev            # 启动 Vite 渲染进程（127.0.0.1:1420）与 Tauri 开发窗口
npm run build          # 生产构建：Vite 打包 + Rust release + 安装包
npm run build:renderer # 仅构建前端到 dist/
```

- 生产构建产物位于 `src-tauri/target/release/bundle/`（例如 Linux 的 `deb/CCCT_2.2.0_amd64.deb`）。
- 开发二进制位于 `src-tauri/target/debug/ccct`。
- `data/` 目录在 Rust 编译期通过 `include_str!` 嵌入，修改数据后必须重新编译 Rust。

## 隔离试用

不触碰真实用户与项目配置：

```bash
./src-tauri/target/debug/ccct \
  --project /path/to/project \
  --home /tmp/ccct-home \
  --devtools
```

- `--project <目录>`：指定项目根目录。
- `--home <目录>`：使用模拟用户目录（`<home>/.claude`、`<home>/.claude.json`、`<home>/.ccct`、`<home>/ClaudeCode`）。
- `--devtools`：打开 WebView 开发者工具。
- 环境变量 `CLAUDE_CONFIG_DIR`：未指定 `--home` 时覆盖用户配置目录（同时改变 `.claude.json` 位置）；`--home` 模式下忽略。
- `CCCT_SMOKE_REPORT <文件>`：仅用于自动化冒烟测试，首屏状态加载完成后写入就绪报告。

项目目录选择优先级：`--project` > 上次在界面中选择的项目（`<home>/.ccct/device-settings.json` 的 `lastProject`，仍存在时）> 非根目录且非主目录的当前工作目录 > 用户主目录。运行中可点击顶栏文件路径打开「配置文件位置」弹窗，再点击「切换项目目录…」，或按 `Ctrl/⌘+Shift+O` 选择新的项目根目录；切换后状态与草稿会重新载入。

## 命令行模式（Headless）

`ccct` 提供只读的无界面命令，适合 SSH、CI 与排错；不会写入配置、数据库或设备设置，也不会启动 GUI：

```bash
ccct --version                  # 显示版本
ccct --help                     # 查看全部选项
ccct --list-scopes [--json]     # 列出 15 个作用域、路径、读写与存在状态
ccct --check [--json]           # 只读校验当前配置；有错误退出码 1，仅警告为 0
ccct --doctor [--json]          # 检查目录、数据库与作用域读取状态；异常退出码 1
ccct --check --project /path/to/repo --home /tmp/ccct-home --json
```

- `--list-scopes`、`--check`、`--doctor` 支持 `--home` / `--project` 隔离与 `--json` 输出；JSON 错误包含 `ok: false` 与 `error`。
- `--check` 复用与界面相同的校验规则：错误会阻止写入并返回退出码 1，警告不影响退出码。
- `--doctor` 在项目目录与用户配置目录重合、或任一作用域读取失败时返回退出码 1。
- 参数错误（未知选项、重复命令、缺少目录参数）返回退出码 2 并输出到 stderr。

## 第一次修改

1. 顶栏选择作用域，点击路径可核对文件绝对位置。没有用户级配置时，页面会预填一份包含 Sonnet、高推理强度、中文回复等 7 个选项的「入门方案」；它只是示例草稿，打开工具不会创建配置文件。
2. 用左侧分类，或点击侧栏「搜索设置」（也可按 `Ctrl/⌘+K` 或 `/`）打开命令面板，搜索功能页、设置项、环境变量与参考中心内容。「全部设置」支持按当前范围、已配置、未配置、仅参考和所有范围筛选。
3. 通过表单或 JSON 编辑同一份草稿；右侧显示当前文件的预览、校验和变更，可展开对比磁盘版本或查看各设置文件合并后的模拟结果。切换范围时，各标签页保留各自的草稿。
4. `Ctrl/⌘+S` 将当前范围保存为本地方案；在「方案管理」中可载入、复制、重命名或删除。导入 JSON 时可替换或合并草稿（合并保留其他字段，数组整体替换）；导出时可选择隐藏敏感值。
5. 点击「应用配置」写入当前范围。导入方案、删除、命令或项目级修改等情况会先要求核对差异再确认。错误阻止写入，警告需要人工核对；外部程序修改文件后本次写入会被拒绝（409）。
6. 「备份记录」可恢复旧版本或撤回第一次文件创建；恢复前会再备份一次当前状态。部分修改需新开会话，在 Claude Code 中运行 `/status` 可检查设置来源，`claude doctor` 可检查未加载项。

> 若要完整迁移配置，导出时请取消脱敏并妥善保存文件；脱敏无法识别任意命令、Markdown 或文本中的所有密钥。

## 数据与备份位置

- `<home>/.ccct/ccct.db`：SQLite（WAL，权限 `0600`），保存方案、备份与用量缓存（`usage_files` / `usage_events`，仅文件元数据与 token 数字，不含对话正文）。首次启动若数据库为空，会自动迁移旧版 `~/.ccct/profiles/*.json` 与 `~/.ccct/backups/*.json`（校验旧 SHA-256，损坏条目跳过，原文件保留）。
- `<home>/.ccct/device-settings.json`：`lastProject`、`closeBehavior` 等设备设置。
- 备份不会自动清理，旧记录需手动清理数据库。

## 系统托盘与窗口行为

- 首次关闭主窗口时会询问「最小化到托盘」或「退出应用」，选择会被记住并写入 `closeBehavior`；可随时在托盘菜单「关闭按钮行为…」中更改。
- 最小化到托盘后，点击托盘图标（Windows/macOS）或选择托盘菜单「显示主窗口」恢复；托盘菜单「退出 CCCT」随时结束进程。
- 托盘菜单还提供「检查更新…」：仅在发布构建配置了更新公钥与更新清单后可用，需用户主动点击才会访问 GitHub Releases 并校验更新签名；应用不会后台轮询更新。
- Linux 托盘依赖 `libayatana-appindicator3` 运行库；托盘创建失败时不弹出提示，关闭窗口仍按原行为退出。
- 应用单实例运行，再次启动会聚焦已有窗口（包括从托盘恢复）；窗口位置与尺寸由系统自动记忆。

## 无 root 或缺少 WebKitGTK 开发包

可将发行版 `.deb` 解压到本地 sysroot，再通过脚本设置 `PKG_CONFIG_LIBDIR`、`LIBRARY_PATH`、`C_INCLUDE_PATH` 等变量：

```bash
CCCT_SYSROOT=/path/to/sysroot CCCT_CARGO_HOME=/path/to/cargo-home . scripts/tauri-env.sh
npm run build
```

无显示服务器时可用 `xvfb-run` 运行二进制；WebKit 辅助进程路径不在宿主默认位置时，可用 `CCCT_TAURI_SHIM` 指定测试用路径重定向 `LD_PRELOAD`（仅本机测试环境，正常桌面发行版不需要）。

## 发布产物

发布工作流在 `v*` tag 或手动触发时跨平台构建：

| 平台 | 产物 |
| --- | --- |
| Linux x86_64 | `.deb`、`.rpm`、`CCCT-<tag>-Linux-x86_64.tar.gz`、`CCCT-<tag>-Linux-x86_64.AppImage`（启用更新签名时附 `.sig`） |
| Linux aarch64 | `.deb`、`.rpm`、`CCCT-<tag>-Linux-aarch64.tar.gz`、`CCCT-<tag>-Linux-aarch64.AppImage`（启用更新签名时附 `.sig`） |
| macOS universal | `CCCT-<tag>-macOS-universal.dmg`、`CCCT-<tag>-macOS-universal.tar.gz`、`CCCT-<tag>-macOS-universal.app.tar.gz`（+ `.sig`） |
| Windows x64 | `CCCT-<tag>-Windows-x64.msi`、`CCCT-<tag>-Windows-x64-setup.exe`（+ `.sig`）、`CCCT-<tag>-Windows-x64-portable.zip` |
| 其他 | `latest.json`（存在更新签名时）、`SHA256SUMS`；签名与包管理器分发见 `packaging/README.md` |
