# 发布、签名与分发

本目录说明 CCCT 的发布产物、自动更新、代码签名与包管理器分发配置。发布由 `.github/workflows/release.yml` 在推送 `v*` tag 或手动触发时执行；**未配置任何密钥时仍可正常构建未签名产物**，配置密钥后会启用对应的签名与自动更新能力。

## 发布流程与构建矩阵

1. `verify`：校验 tag 与版本号一致（`scripts/version.mjs`）、`CHANGELOG.md` 存在对应条目（`scripts/release-notes.mjs`），并运行 `npm test`。
2. `build`：
   - `ubuntu-22.04`（x64）与 `ubuntu-22.04-arm`（arm64，仅公共仓库可用）：`deb`、`rpm`、`AppImage`
   - `macos-latest`：universal `app`、`dmg`
   - `windows-latest`：`msi`、NSIS `setup.exe`
3. 产物结构校验 `scripts/check-release.mjs`（启用更新签名时同时校验 `.sig`）。
4. `publish`：生成 Release Notes、`latest.json`（存在更新签名时）、包管理器清单、`SHA256SUMS` 并上传 GitHub Release；包管理器清单另作为 `packaging-manifests` workflow artifact 上传。

## 发布产物命名

| 平台 | 产物 |
| --- | --- |
| Linux x86_64 | `CCCT_<version>_amd64.deb`、`CCCT-<tag>-Linux-x86_64.tar.gz`、`CCCT-<tag>-Linux-x86_64.AppImage`（+ `.sig`）以及 `.rpm` |
| Linux aarch64 | `CCCT_<version>_arm64.deb`、`CCCT-<tag>-Linux-aarch64.tar.gz`、`CCCT-<tag>-Linux-aarch64.AppImage`（+ `.sig`）以及 `.rpm` |
| macOS universal | `CCCT-<tag>-macOS-universal.dmg`、`CCCT-<tag>-macOS-universal.tar.gz`、`CCCT-<tag>-macOS-universal.app.tar.gz`（+ `.sig`） |
| Windows x64 | `CCCT-<tag>-Windows-x64.msi`、`CCCT-<tag>-Windows-x64-setup.exe`（+ `.sig`）、`CCCT-<tag>-Windows-x64-portable.zip` |
| 更新清单 | `latest.json`（仅在存在 `.sig` 时生成） |
| 校验与清单 | `SHA256SUMS`；workflow artifact `packaging-manifests` |

Linux 压缩包内包含 `ccct`、`README.md`、`LICENSE`、`ccct.desktop` 与 `ccct.png`，供 AUR 等手工打包使用。

## 自动更新（Tauri Updater）

应用在托盘菜单提供「检查更新…」。**只有用户主动点击时**才会请求更新清单；默认构建未配置更新源时点击会提示未配置，不会访问网络。

### 1. 生成签名密钥

```bash
npm run tauri signer generate -- -w ~/.tauri/ccct.key
```

妥善保管私钥与密码。将生成的两个文件内容配置到 GitHub Actions Secrets：

| Secret | 内容 |
| --- | --- |
| `TAURI_UPDATER_PUBKEY` | `.pub` 公钥文件的内容（`tauri signer generate` 生成的公钥） |
| `TAURI_SIGNING_PRIVATE_KEY` | 私钥文件内容 |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | 私钥密码（若设置） |

配置后，发布构建会通过 `scripts/release-config.mjs` 生成的配置片段启用 `bundle.createUpdaterArtifacts`，更新地址默认为：

```text
https://github.com/qlAD/ccct/releases/latest/download/latest.json
```

### 2. 签名产物与 latest.json

- Linux：自动更新复用 AppImage，构建生成 `*.AppImage.sig`；`deb`、`rpm` 用户应通过系统包管理器更新。更新仅在以 AppImage 方式运行时生效。
- macOS：生成 `CCCT.app.tar.gz` 与 `.sig`，`latest.json` 同时写入 `darwin-x86_64` 与 `darwin-aarch64` 两个平台键（universal 包共用同一归档）。
- Windows：更新使用 NSIS 安装包 `*-setup.exe` 与 `.sig`，对应 `windows-x86_64`；MSI 与便携版不参与自动更新。
- `scripts/updater-manifest.mjs` 从下载的产物中读取 `.sig` 内容、写入 Release Notes 与 `pub_date`，输出 `latest.json`；缺少签名时跳过生成而不使发布失败。
- 未配置签名密钥的发布不会生成 `.sig` 与 `latest.json`，已安装的正式版不应指向未签名版本。

### 3. 本地验证更新构建

```bash
node scripts/release-config.mjs --pubkey "<公钥>" --output src-tauri/tauri.release.conf.json
TAURI_SIGNING_PRIVATE_KEY="<私钥内容>" TAURI_SIGNING_PRIVATE_KEY_PASSWORD="<密码>" \
  npx tauri build --config src-tauri/tauri.release.conf.json --bundles deb,rpm,appimage
node scripts/check-release.mjs   # 设置 UPDATER_ENABLED=true 可同时校验 .sig
```

`src-tauri/tauri.release.conf.json` 是本地生成文件，已加入 `.gitignore`。

## macOS 签名与公证

配置以下 Secrets 后，`Build (macOS universal)` 会自动签名并公证（全部为空时跳过，生成未签名构建）：

| Secret | 说明 |
| --- | --- |
| `APPLE_CERTIFICATE` | Developer ID Application `.p12` 证书的 base64（`openssl base64 -A -in cert.p12 -out cert-base64.txt`） |
| `APPLE_CERTIFICATE_PASSWORD` | `.p12` 导出密码 |
| `APPLE_SIGNING_IDENTITY` | 可选：签名身份名称，留空时从证书推断 |
| `APPLE_ID` | Apple ID 邮箱 |
| `APPLE_PASSWORD` | Apple ID 专用密码（App-specific password） |
| `APPLE_TEAM_ID` | Apple Developer Team ID |

工作流在构建前会清除为空的 `APPLE_*` 环境变量，避免 Tauri 误判为已配置公证凭据。也可改用 App Store Connect API Key（`APPLE_API_ISSUER`、`APPLE_API_KEY`、`APPLE_API_KEY_PATH`）方式，需要在工作流中补充对应变量与私钥文件。

## Windows 代码签名

| Secret | 说明 |
| --- | --- |
| `WINDOWS_CERTIFICATE` | 代码签名 `.pfx` 证书的 base64 |
| `WINDOWS_CERTIFICATE_PASSWORD` | `.pfx` 密码 |

工作流会将证书导入当前用户证书存储并把指纹传给 `scripts/release-config.mjs`，写入 `bundle.windows.certificateThumbprint`（`sha256`、`http://timestamp.digicert.com`）用于 MSI/NSIS 签名。未配置证书时跳过签名，SmartScreen 可能提示未知发布者。

## 包管理器分发

`scripts/package-manifests.mjs` 在发布时生成以下清单（可在 `packaging-manifests` workflow artifact 中下载）：

| 渠道 | 生成文件 | 发布方式（需要账号/仓库） |
| --- | --- | --- |
| Homebrew | `homebrew/ccct.rb` | 新建 `qlAD/homebrew-tap` 仓库，将文件放到 `Casks/ccct.rb` 并提交；用户执行 `brew install --cask qlAD/tap/ccct` |
| Scoop | `scoop/ccct.json` | 放入自建 bucket 仓库或提交到社区 bucket；用户执行 `scoop install ccct` |
| WinGet | `winget/manifests/q/qlAD/CCCT/<version>/qlAD.CCCT*.yaml` | 使用 [wingetcreate](https://github.com/microsoft/winget-create) 或手动向 `microsoft/winget-pkgs` 提交 PR |
| AUR | `aur/PKGBUILD`、`aur/.SRCINFO` | 登录 AUR 账号，将两文件推送到 `aur.archlinux.org/ccct-bin.git`；用户执行 `paru -S ccct-bin` |

本地生成（需要已下载对应发布产物到 `assets/`）：

```bash
node scripts/package-manifests.mjs --tag v2.2.0 --assets assets --out packaging-out
```

脚本需要 `CCCT-<tag>-macOS-universal.dmg`、`CCCT-<tag>-Windows-x64.msi`、`CCCT-<tag>-Windows-x64-portable.zip`、`CCCT-<tag>-Linux-x86_64.tar.gz` 与 `CCCT-<tag>-Linux-aarch64.tar.gz`；缺少任一文件会报错退出。提交清单前请确认对应版本已发布且 `SHA256SUMS` 一致。

## 本地构建与校验

```bash
npm run test:unit          # 包含 tests/release.test.mjs（配置、更新清单、包管理器清单）
npm run test:rust
npm run build              # 本机安装包（Linux 默认 deb）
npm run check:release      # 校验当前平台产物结构；Linux 下可加 --no-gui 跳过桌面冒烟
```

## 尚未包含

- Windows ARM64 构建（目前提供 Windows x64 与 Linux ARM64）。
- 向 Homebrew/Scoop/WinGet/AUR 自动推送（需要相应账号与仓库，可由维护者在下载 `packaging-manifests` 后手动发布，或后续补充 workflow）。
- 仓库尚未配置 `TAURI_*`、`APPLE_*`、`WINDOWS_*` Secrets；未配置时发布产物为未签名构建，且不生成 `latest.json`。
