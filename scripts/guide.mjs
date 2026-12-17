// Offline regeneration:
//   node scripts/guide.mjs .research/llms-full.txt
// Chinese titles for docs, commands, flags, CLI commands and hook events live
// in scripts/guide.zh.json. See data/SOURCES.md for update instructions.
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

export const SOURCE = 'https://code.claude.com/docs/en/'

export function clean(s) {
  return s
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replaceAll('`', '')
    .replaceAll('**', '')
    .replaceAll('\\|', '|')
    .trim()
}

export function brief(s, length = 130) {
  s = clean(s).split(/(?<=[a-z0-9)])\. (?=[A-Z])/)[0]
  if (s.length <= length) return s
  const cut = s.slice(0, length)
  const space = cut.lastIndexOf(' ')
  return (space === -1 ? cut : cut.slice(0, space)).replace(/[.,;:]+$/, '') + '…'
}

export function rows(page, heading) {
  const source = page.startsWith(heading + '\n') ? '\n' + page : page
  const parts = source.split('\n' + heading + '\n')
  if (parts.length < 2) throw new Error('Missing documentation section ' + heading)
  const section = parts[1].split(/^##+ /m)[0]
  const out = []
  for (const row of section.split('\n')) {
    if (row.startsWith('| `') || row.startsWith('| [`')) {
      out.push(
        row
          .slice(2, -2)
          .split(' | ')
          .map((v) => v.replaceAll('\\|', '|')),
      )
    }
  }
  return out
}

const dropPrefix = (s, prefix) => (s.startsWith(prefix) ? s.slice(prefix.length) : s)

export function collectCommands(page, key, heading, labels, kind) {
  const entries = []
  for (const [line, desc = '', ...extra] of rows(page, heading)) {
    const syntax = clean(line)
    let name = syntax.split(',')[0]
    if (kind === 'cli') name = syntax
    if ((kind === 'commands' || kind === 'flags') && name !== '/design consent')
      name = name.split(/\s+/)[0]
    const entry = {
      name,
      title: labels[name] || name,
      description: brief(dropPrefix(dropPrefix(clean(desc), 'Skill. '), 'Workflow. ')),
      url:
        SOURCE +
        key +
        '#' +
        (kind === 'events'
          ? name.toLowerCase()
          : heading.slice(3).toLowerCase().replaceAll(' ', '-')),
    }
    if (desc.startsWith('Removed')) {
      if (!entry.title.includes('已移除')) entry.title += '（已移除）'
      entry.readOnly = true
    }
    if (name !== syntax) entry.syntax = syntax
    if (extra[0]?.startsWith('`') && extra[0].endsWith('`')) {
      entry.example = clean(extra[0])
      if (name === '--allowedTools' || name === '--disallowedTools')
        entry.example = 'claude ' + name + ' ' + entry.example
      if (name === '--json-schema')
        entry.example = entry.example.replaceAll('{...}', '{"answer":{"type":"string"}}')
    }
    entries.push(entry)
  }
  return entries
}

export function parseGuide(source, zh) {
  const pages = {}
  const docs = []
  const pageRe =
    /^# ([^\n]+)\nSource: https:\/\/code\.claude\.com\/docs\/en\/([\w/-]+)\n+([\s\S]*?)(?=^# [^\n]+\nSource: |(?![\s\S]))/gm
  for (const match of source.matchAll(pageRe)) {
    const [, title, slug, body] = match
    if (Object.hasOwn(pages, slug)) continue
    pages[slug] = body
    const meta = zh.docs[slug] || { group: '其他', title: clean(title) }
    docs.push({
      name: slug,
      title: meta.title,
      group: meta.group,
      description: brief(body.split('\n')[0]),
      url: SOURCE + slug,
    })
  }
  return {
    docs,
    commands: collectCommands(pages['commands'], 'commands', '## All commands', zh.commands, 'commands'),
    cli: collectCommands(pages['cli-reference'], 'cli-reference', '## CLI commands', zh.cli, 'cli'),
    flags: collectCommands(
      pages['cli-reference'],
      'cli-reference',
      '## CLI flags',
      zh.flags,
      'flags',
    ),
    events: collectCommands(pages['hooks'], 'hooks', '## Hook lifecycle', zh.events, 'events'),
  }
}

if (
  process.argv[1] &&
  fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const source = fs.readFileSync(process.argv[2] || '.research/llms-full.txt', 'utf8')
  const zh = JSON.parse(fs.readFileSync(new URL('./guide.zh.json', import.meta.url), 'utf8'))
  const guide = parseGuide(source, zh)
  for (const [key, items] of Object.entries(guide)) {
    if (new Set(items.map((x) => x.name)).size !== items.length)
      throw new Error('Duplicate names in ' + key)
    console.log(key, items.length)
  }
  fs.writeFileSync('data/guide.json', JSON.stringify(guide, null, 2) + '\n')
}
