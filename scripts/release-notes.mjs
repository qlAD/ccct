// Extract a version's release notes from CHANGELOG.md.
//   node scripts/release-notes.mjs <tag> [output-file]
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const args = process.argv.slice(2)
const tag = args[0]

if (!tag || tag === '--help' || tag === '-h') {
  console.log('用法：node scripts/release-notes.mjs <tag> [output-file]')
  process.exit(tag ? 0 : 1)
}

const version = tag.replace(/^v/, '')
const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const heading = new RegExp(`^## \\[${escaped}\\](?:\\s|$)`)
const lines = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8').split(/\r?\n/)

const start = lines.findIndex((line) => heading.test(line))
if (start < 0) {
  console.error(`CHANGELOG.md 缺少版本 ${version} 的条目`)
  process.exit(1)
}

let end = lines.length
for (let index = start + 1; index < lines.length; index += 1) {
  if (/^## \[/.test(lines[index])) {
    end = index
    break
  }
}

const body = lines.slice(start + 1, end).join('\n').trim()
if (!body) {
  console.error(`CHANGELOG.md 中版本 ${version} 的条目为空`)
  process.exit(1)
}

const output = body + '\n'
if (args[1]) {
  fs.writeFileSync(args[1], output)
  console.log(`已写入发布说明：${args[1]}`)
} else {
  process.stdout.write(output)
}
