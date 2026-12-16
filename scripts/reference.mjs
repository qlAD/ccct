import fs from 'node:fs'
const text = fs.readFileSync(process.argv[2] || '.research/llms-full.txt', 'utf8').replace(/\r\n/g, '\n')
function section(source, from, to) {
  if (!source.includes(from) || !source.includes(to)) throw Error('文档标题已变化 ' + from)
  return source.split(from)[1].split(to)[0]
}
const keys = section(text, '# Customize keyboard shortcuts\nSource:', '## Keystroke syntax')
const contexts = [
  ...section(keys, '## Contexts', '## Available actions').matchAll(/^\| *\x60(\w+)\x60/gm),
].map((m) => m[1])
const actions = [...new Set([...keys.matchAll(/^\| *\x60([\w]+:[\w.-]+)\x60/gm)].map((m) => m[1]))]
const table = section(text, '\n## CLI flags\n', '## System prompt')
const flags = [...new Set([...table.matchAll(/^\| *\x60(--[\w-]+)/gm)].map((m) => m[1]))]
if (!contexts.includes('Global') || actions.length < 90 || !flags.includes('--worktree'))
  throw Error('请核对参考表的格式')
fs.writeFileSync('src/reference.json', JSON.stringify({ contexts, actions, flags }, null, 2) + '\n')
console.log(contexts.length + ' contexts, ' + actions.length + ' actions, ' + flags.length + ' flags')
