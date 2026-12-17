// Version consistency helper for release preparation and CI.
//   node scripts/version.mjs check [--tag vX.Y.Z]
//   node scripts/version.mjs set X.Y.Z
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const args = process.argv.slice(2)
const command = args[0]

const files = {
  packageJson: path.join(root, 'package.json'),
  packageLock: path.join(root, 'package-lock.json'),
  cargoToml: path.join(root, 'src-tauri/Cargo.toml'),
  tauriConf: path.join(root, 'src-tauri/tauri.conf.json'),
  cargoLock: path.join(root, 'src-tauri/Cargo.lock'),
}

const semverPattern = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/

function fail(message) {
  console.error('错误：' + message)
  process.exit(1)
}

function read(file) {
  return fs.readFileSync(file, 'utf8')
}

function readJsonVersion(file) {
  return JSON.parse(read(file)).version
}

function readCargoTomlVersion(text) {
  const start = text.indexOf('[package]')
  if (start < 0) return undefined
  const rest = text.slice(start)
  const end = rest.indexOf('\n[')
  const section = end >= 0 ? rest.slice(0, end) : rest
  return section.match(/^version\s*=\s*"([^"]+)"/m)?.[1]
}

function readCargoLockVersion(text) {
  return text.match(/\[\[package\]\]\s*\nname = "ccct"\s*\nversion = "([^"]+)"/)?.[1]
}

function readPackageLockVersions(text) {
  const lock = JSON.parse(text)
  return {
    'package-lock.json version': lock.version,
    'package-lock.json packages[""].version': lock.packages?.['']?.version,
  }
}

function collectVersions() {
  return {
    'package.json': readJsonVersion(files.packageJson),
    ...readPackageLockVersions(read(files.packageLock)),
    'src-tauri/Cargo.toml': readCargoTomlVersion(read(files.cargoToml)),
    'src-tauri/Cargo.lock': readCargoLockVersion(read(files.cargoLock)),
    'src-tauri/tauri.conf.json': readJsonVersion(files.tauriConf),
  }
}

function replaceCargoTomlVersion(text, version) {
  const start = text.indexOf('[package]')
  if (start < 0) fail('src-tauri/Cargo.toml 缺少 [package] 段')
  const rest = text.slice(start)
  const end = rest.indexOf('\n[')
  const section = end >= 0 ? rest.slice(0, end) : rest
  const tail = end >= 0 ? rest.slice(end) : ''
  if (!/^version\s*=\s*"[^"]+"/m.test(section)) {
    fail('src-tauri/Cargo.toml 的 [package] 段缺少 version 字段')
  }
  const updated = section.replace(/^version\s*=\s*"[^"]+"/m, `version = "${version}"`)
  return text.slice(0, start) + updated + tail
}

function replaceCargoLockVersion(text, version) {
  const pattern = /(\[\[package\]\]\s*\nname = "ccct"\s*\nversion = ")([^"]+)(")/
  if (!pattern.test(text)) fail('src-tauri/Cargo.lock 缺少 ccct 包条目')
  return text.replace(pattern, `$1${version}$3`)
}

function parseTag() {
  let tag
  const index = args.indexOf('--tag')
  if (index >= 0) {
    tag = args[index + 1]
    if (!tag) fail('--tag 需要提供版本标签，例如 v2.1.1')
  } else {
    const inline = args.find((item) => item.startsWith('--tag='))
    if (inline) tag = inline.slice('--tag='.length)
  }
  if (tag === undefined) return undefined
  const version = tag.replace(/^v/, '')
  if (!semverPattern.test(version)) fail(`无法识别的 tag：${tag}`)
  return version
}

function runCheck() {
  const tagVersion = parseTag()
  const versions = collectVersions()
  const expected = tagVersion || versions['package.json']
  const problems = []
  if (!expected) problems.push('package.json 缺少 version 字段')
  for (const [name, value] of Object.entries(versions)) {
    if (value !== expected) {
      problems.push(`${name}: ${value || '缺失'}（应为 ${expected}）`)
    }
  }
  if (problems.length) {
    console.error('版本不一致：')
    for (const problem of problems) console.error('- ' + problem)
    process.exit(1)
  }
  console.log(`版本一致：${expected}`)
}

function runSet() {
  const version = args[1]
  if (!version) fail('用法：node scripts/version.mjs set <major.minor.patch>')
  if (!semverPattern.test(version)) fail(`无效的版本号：${version}`)

  const pkgText = read(files.packageJson)
  if (!/"version"\s*:\s*"[^"]+"/.test(pkgText)) fail('package.json 缺少 version 字段')
  fs.writeFileSync(
    files.packageJson,
    pkgText.replace(/("version"\s*:\s*")[^"]+(")/, `$1${version}$2`),
  )

  const lock = JSON.parse(read(files.packageLock))
  lock.version = version
  if (lock.packages?.['']) lock.packages[''].version = version
  fs.writeFileSync(files.packageLock, JSON.stringify(lock, null, 2) + '\n')

  fs.writeFileSync(files.cargoToml, replaceCargoTomlVersion(read(files.cargoToml), version))
  fs.writeFileSync(files.cargoLock, replaceCargoLockVersion(read(files.cargoLock), version))

  const tauriText = read(files.tauriConf)
  if (!/"version"\s*:\s*"[^"]+"/.test(tauriText)) {
    fail('src-tauri/tauri.conf.json 缺少 version 字段')
  }
  fs.writeFileSync(
    files.tauriConf,
    tauriText.replace(/("version"\s*:\s*")[^"]+(")/, `$1${version}$2`),
  )

  console.log(`已更新版本号：${version}`)
}

if (command === 'check') {
  runCheck()
} else if (command === 'set') {
  runSet()
} else {
  console.log('用法：')
  console.log('  node scripts/version.mjs check [--tag vX.Y.Z]')
  console.log('  node scripts/version.mjs set <major.minor.patch>')
  process.exit(command ? 1 : 0)
}
