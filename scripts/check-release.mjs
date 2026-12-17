// Release artifact verification for CI and local checks.
//   node scripts/check-release.mjs [--no-gui]
// Verifies the compiled binary and bundle files for the current platform, then
// runs the Linux desktop binary under Xvfb with a temporary --home/--project
// and CCCT_SMOKE_REPORT to confirm the first screen loads all scopes via IPC.
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const args = process.argv.slice(2)
const noGui = args.includes('--no-gui')
if (args.includes('--help') || args.includes('-h')) {
  console.log('用法：node scripts/check-release.mjs [--no-gui]')
  process.exit(0)
}

const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const failures = []
const check = (label, condition, detail = '') => {
  if (condition) console.log('ok - ' + label)
  else failures.push(label + (detail ? '：' + detail : ''))
}
const exists = (file) => fs.existsSync(file) && fs.statSync(file).isFile() && fs.statSync(file).size > 0
const list = (dir, test) =>
  fs.existsSync(dir)
    ? fs.readdirSync(dir).filter((name) => test(name)).map((name) => path.join(dir, name))
    : []
const header = (file, length = 4) => {
  const fd = fs.openSync(file, 'r')
  try {
    const buffer = Buffer.alloc(length)
    fs.readSync(fd, buffer, 0, length, 0)
    return buffer
  } finally {
    fs.closeSync(fd)
  }
}
const isElf = (file) => header(file).equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46]))
const isRpm = (file) => header(file).equals(Buffer.from([0xed, 0xab, 0xee, 0xdb]))
const isMacho = (file) => {
  const bytes = header(file)
  const magic = bytes.readUInt32BE(0)
  return [0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe, 0xbebafeca].includes(magic)
}
const isMz = (file) => {
  const bytes = header(file, 2)
  return bytes[0] === 0x4d && bytes[1] === 0x5a
}

if (process.platform === 'linux') {
  const binary = path.join(root, 'src-tauri/target/release/ccct')
  check('Linux 可执行文件存在且为 ELF', exists(binary) && isElf(binary), binary)
  const debDir = path.join(root, 'src-tauri/target/release/bundle/deb')
  const debs = list(debDir, (name) => name.endsWith('.deb'))
  check('生成 .deb 安装包', debs.length > 0, debDir)
  if (debs.length) {
    check(
      '.deb 文件名包含版本号',
      path.basename(debs[0]).includes(pkg.version),
      path.basename(debs[0]),
    )
    const listing = spawnSync('dpkg-deb', ['-c', debs[0]], { encoding: 'utf8' })
    check(
      '.deb 包含 usr/bin/ccct',
      listing.status === 0 && /usr\/bin\/ccct/.test(listing.stdout),
      listing.stderr,
    )
    const version = spawnSync('dpkg-deb', ['-f', debs[0], 'Version'], { encoding: 'utf8' })
    check(
      '.deb 版本与 package.json 一致',
      version.status === 0 && version.stdout.trim() === pkg.version,
      version.stdout.trim(),
    )
  }
  const rpmDir = path.join(root, 'src-tauri/target/release/bundle/rpm')
  const rpms = list(rpmDir, (name) => name.endsWith('.rpm'))
  if (rpms.length) {
    check('.rpm 安装包为 RPM 格式', isRpm(rpms[0]), rpms[0])
    check(
      '.rpm 文件名包含版本号',
      path.basename(rpms[0]).includes(pkg.version),
      path.basename(rpms[0]),
    )
  }
  const appImageDir = path.join(root, 'src-tauri/target/release/bundle/appimage')
  const appImages = list(appImageDir, (name) => name.endsWith('.AppImage'))
  const updaterEnabled = process.env.UPDATER_ENABLED === 'true'
  if (updaterEnabled) {
    check('生成 AppImage（Linux 自动更新依赖 AppImage）', appImages.length > 0, appImageDir)
  }
  if (appImages.length) {
    check('AppImage 为 ELF 可执行文件', isElf(appImages[0]), appImages[0])
    if (updaterEnabled) {
      check('AppImage 生成 .sig 更新签名', exists(appImages[0] + '.sig'), appImages[0] + '.sig')
    }
  }
  if (!noGui && fs.existsSync(binary)) {
    const wrapper = process.env.DISPLAY ? null : 'xvfb-run'
    const which = wrapper
      ? spawnSync('sh', ['-c', 'command -v xvfb-run'], { encoding: 'utf8' })
      : { status: 0 }
    if (which.status !== 0) {
      failures.push('缺少 xvfb-run，无法运行桌面冒烟（可安装 xvfb 或传入 --no-gui）')
    } else {
      const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ccct-release-smoke-'))
      const home = path.join(temp, 'home')
      const project = path.join(temp, 'project')
      const report = path.join(temp, 'report.json')
      fs.mkdirSync(home)
      fs.mkdirSync(project)
      // 隔离会话总线：无桌面会话的 CI 环境在启动时可能等待门户/无障碍总线激活超时（约 30 秒）。
      const env = {
        ...process.env,
        CCCT_SMOKE_REPORT: report,
        WEBKIT_DISABLE_COMPOSITING_MODE: '1',
        WEBKIT_DISABLE_DMABUF_RENDERER: '1',
        NO_AT_BRIDGE: '1',
        DBUS_SESSION_BUS_ADDRESS: 'disabled:',
      }
      delete env.CLAUDE_CONFIG_DIR
      const command = wrapper || binary
      const commandArgs = wrapper
        ? ['-a', binary, '--home', home, '--project', project]
        : ['--home', home, '--project', project]
      const child = spawn(command, commandArgs, {
        env,
        detached: process.platform !== 'win32',
        stdio: ['ignore', 'ignore', 'pipe'],
      })
      let stderr = ''
      child.stderr.on('data', (chunk) => {
        if (stderr.length < 4000) stderr += chunk.toString()
      })
      const stop = () => {
        if (child.exitCode !== null) return
        try {
          if (process.platform !== 'win32') process.kill(-child.pid, 'SIGTERM')
          else child.kill()
        } catch {
          child.kill()
        }
      }
      try {
        const deadline = Date.now() + 30000
        let payload = null
        while (Date.now() < deadline) {
          if (fs.existsSync(report)) {
            try {
              payload = JSON.parse(fs.readFileSync(report, 'utf8'))
              break
            } catch {}
          }
          if (child.exitCode !== null) break
          await new Promise((resolve) => setTimeout(resolve, 150))
        }
        check('桌面冒烟生成就绪报告', !!payload?.ready, stderr.slice(0, 400))
        if (payload?.ready) {
          const info = payload.info || {}
          check('就绪报告包含项目目录', info.project === project, JSON.stringify(info))
          check('就绪报告列出 15 个作用域', info.scopes === 15, String(info.scopes))
          check('就绪报告无预置方案', info.profiles === 0, String(info.profiles))
        }
        check(
          '冒烟生成 SQLite 数据库',
          fs.existsSync(path.join(home, '.ccct', 'ccct.db')),
          path.join(home, '.ccct'),
        )
        check(
          '冒烟生成设备设置',
          fs.existsSync(path.join(home, '.ccct', 'device-settings.json')),
        )
        check('冒烟不创建项目配置', !fs.existsSync(path.join(project, '.claude')))
      } finally {
        stop()
        await new Promise((resolve) => {
          if (child.exitCode !== null) resolve()
          else {
            child.once('exit', resolve)
            setTimeout(() => {
              try {
                if (process.platform !== 'win32') process.kill(-child.pid, 'SIGKILL')
                else child.kill('SIGKILL')
              } catch {}
              resolve()
            }, 3000)
          }
        })
        fs.rmSync(temp, { recursive: true, force: true })
      }
    }
  }
} else if (process.platform === 'darwin') {
  const base = path.join(root, 'src-tauri/target/universal-apple-darwin/release')
  const dmgDir = path.join(base, 'bundle/dmg')
  const dmgs = list(dmgDir, (name) => name.endsWith('.dmg'))
  check('生成 macOS .dmg', dmgs.length > 0, dmgDir)
  const binary = path.join(base, 'bundle/macos/CCCT.app/Contents/MacOS/ccct')
  check('CCCT.app 可执行文件为 Mach-O', exists(binary) && isMacho(binary), binary)
  if (process.env.UPDATER_ENABLED === 'true') {
    const archive = path.join(base, 'bundle/macos/CCCT.app.tar.gz')
    check('生成 macOS 更新归档 CCCT.app.tar.gz', exists(archive), archive)
    check('macOS 更新归档生成 .sig 签名', exists(archive + '.sig'), archive + '.sig')
  }
  if (!noGui) {
    console.log('ok - macOS 仅校验产物结构（桌面冒烟在 Linux Xvfb 执行）')
  }
} else if (process.platform === 'win32') {
  const binary = path.join(root, 'src-tauri/target/release/ccct.exe')
  check('Windows 可执行文件存在且为 PE', exists(binary) && isMz(binary), binary)
  const msiDir = path.join(root, 'src-tauri/target/release/bundle/msi')
  const nsisDir = path.join(root, 'src-tauri/target/release/bundle/nsis')
  const msis = list(msiDir, (name) => name.endsWith('.msi'))
  const installers = list(nsisDir, (name) => name.endsWith('.exe'))
  check('生成 .msi 安装包', msis.length > 0, msiDir)
  check('生成 NSIS 安装包', installers.length > 0, nsisDir)
  if (process.env.UPDATER_ENABLED === 'true') {
    const signatures = installers.filter((file) => exists(file + '.sig'))
    check('NSIS 安装包生成 .sig 更新签名', signatures.length > 0, nsisDir + '/*.exe.sig')
  }
  if (!noGui) {
    console.log('ok - Windows 仅校验产物结构（桌面冒烟在 Linux Xvfb 执行）')
  }
} else {
  failures.push('不支持的平台：' + process.platform)
}

if (failures.length) {
  console.error('\n发布产物校验失败：')
  for (const failure of failures) console.error(' - ' + failure)
  process.exit(1)
}
console.log('\n发布产物校验通过')
