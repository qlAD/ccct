import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const run = (script, args) =>
  spawnSync(process.execPath, [path.join(root, 'scripts', script), ...args], {
    cwd: root,
    encoding: 'utf8',
  })
const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex')

test('release-config generates updater and optional Windows signing config', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ccct-release-config-'))
  try {
    const output = path.join(dir, 'config.json')
    const result = run('release-config.mjs', [
      '--pubkey',
      'dW50cnVzdGVkIGtleQ==',
      '--windows-thumbprint',
      'ABC123',
      '--output',
      output,
    ])
    assert.equal(result.status, 0, result.stderr)
    const config = JSON.parse(fs.readFileSync(output, 'utf8'))
    assert.equal(config.bundle.createUpdaterArtifacts, true)
    assert.equal(config.plugins.updater.pubkey, 'dW50cnVzdGVkIGtleQ==')
    assert.deepEqual(config.plugins.updater.endpoints, [
      'https://github.com/qlAD/ccct/releases/latest/download/latest.json',
    ])
    assert.deepEqual(config.bundle.windows, {
      certificateThumbprint: 'ABC123',
      digestAlgorithm: 'sha256',
      timestampUrl: 'http://timestamp.digicert.com',
    })

    const updaterOnly = run('release-config.mjs', [
      '--pubkey',
      'dW50cnVzdGVkIGtleQ==',
      '--output',
      output,
    ])
    assert.equal(updaterOnly.status, 0, updaterOnly.stderr)
    const only = JSON.parse(fs.readFileSync(output, 'utf8'))
    assert.equal(only.bundle.windows, undefined)
    assert.equal(only.bundle.createUpdaterArtifacts, true)

    assert.notEqual(run('release-config.mjs', ['--output', output]).status, 0)
    assert.notEqual(
      run('release-config.mjs', ['--pubkey', 'not base64!', '--output', output]).status,
      0,
    )
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('updater-manifest builds latest.json only when signatures exist', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ccct-updater-manifest-'))
  try {
    const assets = path.join(dir, 'assets')
    fs.mkdirSync(assets)
    const tag = 'v2.3.0'
    const signatures = {
      [`CCCT-${tag}-Linux-x86_64.AppImage`]: 'sig-linux-x64',
      [`CCCT-${tag}-Linux-aarch64.AppImage`]: 'sig-linux-arm',
      [`CCCT-${tag}-macOS-universal.app.tar.gz`]: 'sig-macos',
      [`CCCT-${tag}-Windows-x64-setup.exe`]: 'sig-windows',
    }
    for (const [name, signature] of Object.entries(signatures)) {
      fs.writeFileSync(path.join(assets, name), 'artifact')
      fs.writeFileSync(path.join(assets, name + '.sig'), signature)
    }
    const notes = path.join(dir, 'notes.md')
    fs.writeFileSync(notes, '### Fixed\n- 修复问题\n')
    const output = path.join(assets, 'latest.json')
    const result = run('updater-manifest.mjs', [
      '--tag',
      tag,
      '--assets',
      assets,
      '--notes',
      notes,
      '--output',
      output,
      '--pub-date',
      '2026-01-02T03:04:05Z',
    ])
    assert.equal(result.status, 0, result.stderr)
    const manifest = JSON.parse(fs.readFileSync(output, 'utf8'))
    assert.equal(manifest.version, '2.3.0')
    assert.equal(manifest.pub_date, '2026-01-02T03:04:05Z')
    assert.equal(manifest.notes, '### Fixed\n- 修复问题')
    assert.deepEqual(Object.keys(manifest.platforms).sort(), [
      'darwin-aarch64',
      'darwin-x86_64',
      'linux-aarch64',
      'linux-x86_64',
      'windows-x86_64',
    ])
    assert.equal(manifest.platforms['linux-x86_64'].signature, 'sig-linux-x64')
    assert.equal(
      manifest.platforms['linux-x86_64'].url,
      `https://github.com/qlAD/ccct/releases/download/${tag}/CCCT-${tag}-Linux-x86_64.AppImage`,
    )
    assert.equal(manifest.platforms['darwin-x86_64'].url, manifest.platforms['darwin-aarch64'].url)
    assert.equal(manifest.platforms['darwin-aarch64'].signature, 'sig-macos')
    assert.equal(
      manifest.platforms['windows-x86_64'].url,
      `https://github.com/qlAD/ccct/releases/download/${tag}/CCCT-${tag}-Windows-x64-setup.exe`,
    )

    const empty = path.join(dir, 'empty')
    fs.mkdirSync(empty)
    const skipped = run('updater-manifest.mjs', [
      '--tag',
      tag,
      '--assets',
      empty,
      '--output',
      path.join(empty, 'latest.json'),
    ])
    assert.equal(skipped.status, 0, skipped.stderr)
    assert.ok(!fs.existsSync(path.join(empty, 'latest.json')))
    assert.match(skipped.stdout, /跳过 latest\.json/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('package-manifests generates Homebrew, Scoop, WinGet and AUR manifests', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ccct-package-manifests-'))
  try {
    const assets = path.join(dir, 'assets')
    const out = path.join(dir, 'out')
    fs.mkdirSync(assets)
    const tag = 'v2.3.0'
    const files = {
      dmg: `CCCT-${tag}-macOS-universal.dmg`,
      msi: `CCCT-${tag}-Windows-x64.msi`,
      portable: `CCCT-${tag}-Windows-x64-portable.zip`,
      linuxX64: `CCCT-${tag}-Linux-x86_64.tar.gz`,
      linuxArm64: `CCCT-${tag}-Linux-aarch64.tar.gz`,
    }
    for (const [key, name] of Object.entries(files)) {
      fs.writeFileSync(path.join(assets, name), 'content-' + key)
    }
    const result = run('package-manifests.mjs', [
      '--tag',
      tag,
      '--assets',
      assets,
      '--out',
      out,
    ])
    assert.equal(result.status, 0, result.stderr)

    const cask = fs.readFileSync(path.join(out, 'homebrew/ccct.rb'), 'utf8')
    assert.match(cask, /version "2\.3\.0"/)
    assert.ok(cask.includes(sha256('content-dmg')))
    assert.ok(cask.includes(`CCCT-${tag}-macOS-universal.dmg`))
    assert.ok(cask.includes('app "CCCT.app"'))

    const scoop = JSON.parse(fs.readFileSync(path.join(out, 'scoop/ccct.json'), 'utf8'))
    assert.equal(scoop.version, '2.3.0')
    assert.equal(scoop.architecture['64bit'].hash, sha256('content-portable'))
    assert.equal(scoop.bin, 'ccct.exe')

    const wingetBase = path.join(out, 'winget/manifests/q/qlAD/CCCT/2.3.0')
    assert.ok(fs.existsSync(path.join(wingetBase, 'qlAD.CCCT.yaml')))
    const installer = fs.readFileSync(path.join(wingetBase, 'qlAD.CCCT.installer.yaml'), 'utf8')
    assert.ok(installer.includes('PackageIdentifier: qlAD.CCCT'))
    assert.ok(installer.includes(sha256('content-msi').toUpperCase()))
    const locale = fs.readFileSync(path.join(wingetBase, 'qlAD.CCCT.locale.en-US.yaml'), 'utf8')
    assert.ok(locale.includes('PackageName: CCCT'))

    const pkgbuild = fs.readFileSync(path.join(out, 'aur/PKGBUILD'), 'utf8')
    assert.ok(pkgbuild.includes('pkgver=2.3.0'))
    assert.ok(pkgbuild.includes(sha256('content-linuxX64')))
    assert.ok(pkgbuild.includes(sha256('content-linuxArm64')))
    assert.ok(pkgbuild.includes('CCCT-${_tag}-Linux-${CARCH}'))
    const srcinfo = fs.readFileSync(path.join(out, 'aur/.SRCINFO'), 'utf8')
    assert.ok(srcinfo.includes('pkgbase = ccct-bin'))
    assert.ok(srcinfo.includes(`sha256sums_x86_64 = ${sha256('content-linuxX64')}`))

    const missing = path.join(dir, 'missing')
    fs.mkdirSync(missing)
    const failed = run('package-manifests.mjs', [
      '--tag',
      tag,
      '--assets',
      missing,
      '--out',
      path.join(dir, 'out2'),
    ])
    assert.notEqual(failed.status, 0)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
