> **历史归档**：本文描述的是已被取代的早期实现（Web 控制台 / Electron 桌面端）。当前架构与使用说明见 `docs/superpowers/specs/2026-12-16-ccct-tauri-architecture-design.md` 与 `README.md`。

# CCCT 桌面客户端改造设计

日期：2026-12-16
状态：已实施（在既有 Web 控制台 + CLI 基础上升级）

## 意图

把 CCCT 从「终端启动本地 HTTP 服务，再用浏览器打开」的形态，改成可直接启动、带原生窗口与系统菜单的桌面客户端；同时保留原有 CLI 与本地 Web 控制台，便于脚本化和远程/浏览器场景继续使用。

## 目标

1. 双击 / `npm start` / `ccct desktop` 即可打开原生桌面窗口，不依赖手工打开浏览器，也不监听任何本地端口。
2. 完整复用既有工作区、校验、方案、导入导出、预览、应用、回滚能力，行为与 Web 控制台一致。
3. 补齐桌面端专属体验：
   - 原生应用菜单（文件、编辑、视图、窗口、帮助）与快捷键；
   - 原生文件选择/保存对话框（导入配置、导出配置）、原生目录选择器（切换项目目录）；
   - 记住上次打开的项目目录、窗口尺寸与位置；单实例运行，二次启动聚焦已有窗口；
   - 顶部项目路径可点击切换项目，命令面板提供桌面专属操作；
   - 打开配置目录/数据目录的菜单入口。
4. 保持安全边界：关闭 `nodeIntegration`，开启 `contextIsolation` 与渲染进程沙箱；仅通过 preload 暴露白名单 IPC；应用页面通过自定义安全协议 `ccct://app/` 加载，配置 CSP；阻止窗口内任意跳转与新开窗口，外部链接交给系统浏览器。
5. 提供可复现的 Linux 免安装目录打包脚本与桌面端端到端测试。

## 非目标

- 不引入前端框架或构建步骤，界面仍是原生 ES Modules SPA。
- 不支持自动更新、系统托盘常驻、多窗口。
- 不为 macOS / Windows 生成安装包（源码跨平台；打包脚本只处理当前 Linux x64 解压目录）。
- 不改变配置写入、备份、历史、校验语义；托管策略仍只读。

## 方案选择

- **沿用 HTTP 服务 + 浏览器窗口**：改动最小，但桌面端仍需常驻回环端口与端口冲突处理，且不是真正的离线桌面体验；放弃。
- **IPC + 自定义协议（采用）**：主进程直接持有工作区与 API 路由，渲染进程通过 preload 暴露的 IPC 调用同一套 `createApi()` 路由；页面由 `ccct://app/` 自定义协议提供。无端口、无 CSRF 面，能用原生对话框，前端只需替换传输层。
- **Tauri / 其他 WebView 壳**：需 Rust 工具链和系统 WebKit 依赖，当前环境未安装 WebKitGTK，构建链更重；放弃。

## 架构

```
Electron main (desktop/main.js)
├── desktop/core.js            纯 Node 控制器：参数解析、工作区生命周期、IPC 路由、文件读写、状态持久化
│   ├── lib/workspace.js       既有工作区（profiles / backups / history / apply / rollback）
│   └── lib/api.js             既有路由 createApi().handle(ctx)（HTTP 与 IPC 共用）
├── lib/static.js              静态资源解析（HTTP 静态服务与 ccct:// 协议共用）
├── desktop/menu.js            原生菜单模板
├── desktop/preload.cjs        contextBridge -> window.ccct
└── BrowserWindow -> ccct://app/index.html (public/ 原样加载)

Renderer (public/js/api.js)
├── window.ccct 存在 -> IPC {method, path, body}
└── 否则 -> 既有 fetch('/api/...')（Web 控制台模式）
```

### 请求与错误封装

- 渲染进程调用 `window.ccct.request(method, path, body)` → 主进程校验方法/路径/请求体大小（8 MiB），构造 `URLSearchParams` 后调用当前工作区的 `api.handle()`。
- 返回 `{ ok: true, status, body, headers }` 或 `{ ok: false, error: { status, code, message, details } }`；渲染进程 `request()` 将失败封装为既有 `ApiError`，上层视图逻辑无需改动。
- 导出接口继续返回 `Content-Disposition` 头，渲染进程从中解析文件名。

### 项目目录

- 初始项目目录优先级：`--project` 参数 > 启动目录（当它不是主目录或根目录时）> 上次保存的项目目录 > 主目录。
- `~/.claude` 相关路径与方案库、备份、历史目录不随项目变化；切换项目只重建工作区的项目作用域路径。
- 切换项目前渲染进程先 `flushSave()` 草稿；主进程校验目录存在、创建新工作区并 `bootstrap()` 成功后才替换当前工作区与持久化状态，失败保留原工作区；成功后渲染进程刷新页面。
- 桌面状态文件位于 Electron `userData` 目录（可用 `CCCT_DESKTOP_USER_DATA` 指定）：`desktop-state.json`，保存 `lastProject` 与 `window` 边界。

### 桌面端 UI 差异

- 导入弹窗「选择文件…」：桌面端调用原生打开对话框；仍支持粘贴与拖放。
- 导出弹窗主按钮：「保存文件…」走原生保存对话框并写入所选路径；Web 端保持浏览器下载。
- 顶部「当前项目」在桌面端变成可点击按钮（带文件夹图标），点击切换项目目录。
- 命令面板增加「切换项目目录…」。
- 菜单命令通过 `webContents.send('ccct:command', name)` 发给渲染进程：`import`、`export`、`apply`、`validate`、`palette`、`choose-project`、`open-config`、`open-data` 等；`open-*` 目录类在主导航直接调用 `shell.openPath`。

### 菜单

- 文件：导入配置…（Ctrl/⌘+O）、导出配置…（Ctrl/⌘+Shift+E）、切换项目目录…、打开配置目录、打开数据目录、退出。
- 编辑：撤销/重做/剪切/复制/粘贴/全选（原生 role，保证输入框快捷键正常）。
- 视图：命令面板（Ctrl/⌘+K）、校验结果、重新加载、切换开发者工具（仅非打包或显式参数？保持可用）、缩放、全屏。
- 窗口：最小化/缩放/关闭。
- 帮助：关于 CCCT（版本与 Electron/Chromium/Node 版本）。

### 自定义协议与安全

- `protocol.registerSchemesAsPrivileged` 将 `ccct` 注册为 standard + secure + supportFetchAPI。
- `protocol.handle('ccct', ...)` 只服务 `public/` 下的静态文件，复用 `lib/static.js` 的目录穿越防护与 MIME；响应附带与 HTTP 服务一致的 CSP 等安全头。
- `webPreferences`: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `preload: desktop/preload.cjs`。
- `setWindowOpenHandler` 拒绝新窗口，仅 http/https/mailto 交给 `shell.openExternal`；`will-navigate` 仅允许 `ccct://app/` 内部导航。
- `session.setPermissionRequestHandler` 只允许 `clipboard-sanitized-write`（复制按钮），其余拒绝。
- IPC handler 校验调用方是主窗口且 frame URL 以 `ccct://app/` 开头；preload 仅暴露固定通道。

### 原生文件与导出

- 选择导入文件：`dialog.showOpenDialog`（JSON 过滤器），主进程读取 UTF-8 文本（上限 8 MiB）返回 `{filename, text}`。
- 保存导出文件：`dialog.showSaveDialog`，主进程以 0600 权限写入文件，返回保存路径；取消时返回 `{saved:false}`。
- 切换项目：`dialog.showOpenDialog({properties:['openDirectory']})`。

## 兼容与脚本

- `package.json`：`main: desktop/main.js`；`start` 启动桌面端；`start:web` 保留本地 Web 控制台；保留 `test`、`test:browser`；新增 `test:desktop`、`package:linux`、`build:icon`。
- CLI 增加 `ccct desktop`（默认仍为 `serve` 以避免破坏既有脚本；`npm start` 直接进桌面端）。若 Electron 未安装则给出清晰提示。
- 版本统一由 `lib/version.js` 提供。

## 测试

- 单元/集成：`tests/desktop.test.js` 覆盖参数解析、初始项目优先级、IPC 请求封装与错误、导出头、请求体上限、项目切换与状态持久化、导入读取与导出写入、静态解析与协议安全。
- 端到端：`scripts/desktop-e2e.mjs` 使用 Playwright `_electron` 启动真实 Electron 窗口（临时 home/project/managed/userData，不触碰真实配置），验证页面加载、IPC 编辑与草稿落盘、应用/回滚、原生导入/导出对话框（测试内替换 dialog 返回路径）、菜单命令、项目切换、窗口安全属性、无页面错误。
- 既有测试与 Web 浏览器冒烟测试保持通过（改造后 `npm test` 90/90、`npm run test:browser` 24/24、`npm run test:desktop` 38/38）。

## 已知边界

- 打包脚本 `scripts/package-linux.mjs` 只在当前平台生成免安装目录；其他系统需换平台重新安装依赖后运行（或改用 electron-builder 等工具）。
- Linux 下若系统禁用非特权用户命名空间且 `chrome-sandbox` 未 setuid root，可能需以 `--no-sandbox` 启动（开发容器/CI 常见）；正常桌面发行版通常无需。
- 桌面端不执行 Hooks、不连接 MCP、不修改 Markdown 类配置，与 Web 端边界一致。
