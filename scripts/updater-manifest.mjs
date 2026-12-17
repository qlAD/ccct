// Build latest.json for the Tauri updater from signed release assets.
//   node scripts/updater-manifest.mjs --tag v2.1.1 --assets assets
//     [--repository qlAD/ccct] [--notes release-notes.md]
//     [--output assets/latest.json] [--pub-date ISO8601]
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

const tag = option('--tag')
if (!tag) {
  console.error(
    '用法：node scripts/updater-manifest.mjs --tag <tag> --assets <dir> [--repository owner/repo] [--notes file] [--output file]',
  )
  process.exit(1)
}
const version = tag.replace(/^v/, '')
const assetsDir = option('--assets') ?? 'assets'
const repository = option('--repository') ?? 'qlAD/ccct'
const urlBase =
  option('--url-base') ?? `https://github.com/${repository}/releases/download/${tag}`
const output = option('--output') ?? path.join(assetsDir, 'latest.json')
const notesFile = option('--notes')
const pubDate = option('--pub-date') ?? new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')

const platforms = {}

function addPlatform(key, artifact, signatureFile) {
  const artifactPath = path.join(assetsDir, artifact)
  const signaturePath = path.join(assetsDir, signatureFile)
  if (!fs.existsSync(artifactPath)) return
  if (!fs.existsSync(signaturePath)) {
    console.error(`警告：找到 ${artifact} 但缺少签名 ${signatureFile}，跳过 ${key}`)
    return
  }
  const signature = fs.readFileSync(signaturePath, 'utf8').trim()
  if (!signature) {
    console.error(`警告：签名文件 ${signatureFile} 为空，跳过 ${key}`)
    return
  }
  platforms[key] = {
    signature,
    url: `${urlBase}/${artifact}`,
  }
}

addPlatform(
  'linux-x86_64',
  `CCCT-${tag}-Linux-x86_64.AppImage`,
  `CCCT-${tag}-Linux-x86_64.AppImage.sig`,
)
addPlatform(
  'linux-aarch64',
  `CCCT-${tag}-Linux-aarch64.AppImage`,
  `CCCT-${tag}-Linux-aarch64.AppImage.sig`,
)
const macOSArtifact = `CCCT-${tag}-macOS-universal.app.tar.gz`
const macOSSignature = `${macOSArtifact}.sig`
addPlatform('darwin-x86_64', macOSArtifact, macOSSignature)
addPlatform('darwin-aarch64', macOSArtifact, macOSSignature)
addPlatform(
  'windows-x86_64',
  `CCCT-${tag}-Windows-x64-setup.exe`,
  `CCCT-${tag}-Windows-x64-setup.exe.sig`,
)

const keys = Object.keys(platforms)
if (keys.length === 0) {
  console.log('未找到更新签名，跳过 latest.json 生成')
  process.exit(0)
}

const notes =
  notesFile && fs.existsSync(notesFile) ? fs.readFileSync(notesFile, 'utf8').trim() : ''
const manifest = {
  version,
  notes,
  pub_date: pubDate,
  platforms,
}
fs.writeFileSync(output, JSON.stringify(manifest, null, 2) + '\n')
console.log(`已生成更新清单：${output}（${keys.join(', ')}）`)
