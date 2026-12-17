// Generate a Tauri configuration fragment for signed updater artifacts and
// optional Windows code signing. Used by the release workflow and for local
// release builds.
//   node scripts/release-config.mjs --pubkey <base64> [--endpoint URL]
//     [--windows-thumbprint <THUMBPRINT>] --output src-tauri/tauri.release.conf.json
import fs from 'node:fs'
import path from 'node:path'

const args = process.argv.slice(2)

function option(name) {
  const index = args.indexOf(name)
  if (index >= 0) {
    const value = args[index + 1]
    if (!value || value.startsWith('--')) {
      console.error(`错误：${name} 需要一个参数`)
      process.exit(1)
    }
    return value
  }
  const inline = args.find((item) => item.startsWith(name + '='))
  return inline ? inline.slice(name.length + 1) : undefined
}

const rawPubkey = option('--pubkey') ?? process.env.TAURI_UPDATER_PUBKEY
const pubkey = rawPubkey ? rawPubkey.replace(/\s+/g, '') : ''
const thumbprint =
  option('--windows-thumbprint') ?? process.env.WINDOWS_CERTIFICATE_THUMBPRINT
const endpoint =
  option('--endpoint') ?? 'https://github.com/qlAD/ccct/releases/latest/download/latest.json'
const timestampUrl = option('--timestamp-url') ?? 'http://timestamp.digicert.com'
const output = option('--output') ?? 'src-tauri/tauri.release.conf.json'

if (!pubkey && !thumbprint) {
  console.error('错误：至少需要 --pubkey 或 --windows-thumbprint 之一')
  process.exit(1)
}
if (pubkey && !/^[A-Za-z0-9+/=]+$/.test(pubkey)) {
  console.error('错误：更新公钥应为 base64 字符串（tauri signer generate 生成的 .pub 内容）')
  process.exit(1)
}
if (!/^https:\/\//.test(endpoint)) {
  console.error('错误：更新地址必须是 https URL')
  process.exit(1)
}

const config = {
  bundle: {},
  plugins: {},
}
if (pubkey) {
  config.bundle.createUpdaterArtifacts = true
  config.plugins.updater = {
    pubkey,
    endpoints: [endpoint],
  }
}
if (thumbprint) {
  config.bundle.windows = {
    certificateThumbprint: thumbprint,
    digestAlgorithm: 'sha256',
    timestampUrl,
  }
}

const parent = path.dirname(output)
if (parent && parent !== '.') fs.mkdirSync(parent, { recursive: true })
fs.writeFileSync(output, JSON.stringify(config, null, 2) + '\n')
console.log(`已写入发布构建配置：${output}`)
