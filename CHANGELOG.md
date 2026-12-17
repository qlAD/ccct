# Changelog

本项目的主要变更记录在此文件中。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [Unreleased]

## [2.2.0] - 2026-12-17

### Added

- 只读命令行与 headless 模式：`--version`、`--help`、`--list-scopes`、`--check`、`--doctor`，支持 `--json` 与 `--home` / `--project` 隔离，不写入配置、数据库或设备设置 (#22)
- 自动更新支持：托盘「检查更新…」、`tauri-plugin-updater`、更新清单 `latest.json` 生成与签名校验（需发布构建配置更新密钥）(#22)
- 中英双语文档站 `docs-site/`：概览、快速开始、配置作用域、校验与安全、常见问题、贡献指南，以及架构图与数据流图；新增零依赖文档生成器与 GitHub Pages 工作流 (#22)
- 目录数据与翻译贡献指南 `data/CONTRIBUTING.md` (#22)
- 仓库治理文件：MIT `LICENSE`、英文 README、`CONTRIBUTING.md`、`SECURITY.md`、`SUPPORT.md`、`CODE_OF_CONDUCT.md` 与 issue / PR 模板 (#22)
- 仓库自动化：CI（Node / Rust / 无头 Chromium UI 测试）、CodeQL、Dependabot 与发布前版本/变更日志/测试校验 (#22)
- 发布分发增强：Linux ARM64、RPM 与 AppImage 构建，macOS / Windows 条件代码签名，`latest.json` 与 Homebrew / Scoop / WinGet / AUR 清单生成 (#22)

### Changed

- README、安全策略与文档站说明：除用户主动点击托盘「检查更新…」外应用不联网 (#22)
- 发布工作流统一产物命名，附加 `SHA256SUMS` 并上传 `packaging-manifests` artifact (#22)

### Fixed

- 修正无头浏览器 UI 测试在较矮视口下的侧栏边距断言，并在清理临时目录前等待浏览器退出 (#22)

## [2.1.1] - 2026-12-17

### Fixed

- 避免窗口状态恢复原生装饰导致 Windows 出现双标题栏 (#20, #21)

## [2.1.0] - 2026-12-17

### Added

- 用量统计与概览 Token 热力图，支持按模型、项目与最近会话查看明细 (#5)
- 离线参考中心：文档主题、会话命令、终端命令、CLI 参数、Hook 事件与环境变量浏览和搜索 (#7)
- 扩展文件管理页：草稿、模板、文件头/JSON 校验与备份 (#6)
- 权限管理、插件与技能、模型与响应专用构建器 (#9)
- Hooks 表单按事件限制可用处理类型与选项 (#8)
- 系统托盘、关闭按钮行为选择，以及自定义窗口边框 (#3, #4)
- 侧边栏重构：命令面板搜索、明暗主题切换与配置目录检测 (#14)
- 全部设置筛选、摘要与移除流程优化 (#10)
- 最近会话分页 (#15)
- 无头浏览器 UI 流程测试与发布产物校验 (#12)
- 多平台发布构建工作流与 Windows 图标支持

### Changed

- 概览与用量统计合并为同一页面 (#13)

### Fixed

- 加固原子写入、读取与项目重叠保护 (#11)
- 恢复指南合并后丢失的样式表片段
- 应用版本改为从 Cargo 包版本派生
- 避免发布冒烟测试中的 D-Bus portal 卡顿

## [2.0.0] - 2026-12-16

### Added

- 初始版本：将 Claude Code Configure Tool 迁移为 Tauri 2 桌面应用，支持 15 个配置作用域的查看、编辑、校验、应用、方案与备份

[Unreleased]: https://github.com/qlAD/ccct/compare/v2.2.0...develop
[2.2.0]: https://github.com/qlAD/ccct/compare/v2.1.1...v2.2.0
[2.1.1]: https://github.com/qlAD/ccct/compare/v2.1.0...v2.1.1
[2.1.0]: https://github.com/qlAD/ccct/compare/v2.0.0...v2.1.0
[2.0.0]: https://github.com/qlAD/ccct/releases/tag/v2.0.0
