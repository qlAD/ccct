import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  extensionOrder,
  extensionKinds,
  fixedInfo,
  validationKind,
  pathFor,
  templateFor,
  validName,
  nameIssue,
  validateExtension,
} from '../server/extensions.mjs'

const errors = (kind, content) =>
  validateExtension(kind, content)
    .filter((issue) => issue.level === 'error')
    .map((issue) => issue.message)

test('every kind template passes validation in both bases', () => {
  for (const kind of extensionOrder) {
    const meta = extensionKinds[kind]
    if (kind === 'projectExtra') {
      for (const file of meta.fixed) {
        assert.equal(validationKind(kind, file.path), file.kind)
        assert.deepEqual(errors(file.kind, templateFor(kind, '', file.path)), [], file.path)
      }
      continue
    }
    for (const base of meta.bases) {
      const target = pathFor(base, kind, meta.example)
      const content = templateFor(kind, meta.example, target)
      assert.deepEqual(errors(kind, content), [], kind + ' ' + base)
    }
  }
})

test('shared content boundaries reject empty, NUL and oversized files', () => {
  assert.deepEqual(errors('skills', '   \n'), ['文件内容为空'])
  assert.deepEqual(errors('skills', '# ok\0bad'), ['文件包含空字符，无法写入。'])
  assert.deepEqual(errors('agentsMd', 'x'.repeat(2 * 1024 * 1024 + 1)), ['文件超过 2 MiB'])
  assert.deepEqual(errors('unknown', '# x'), ['未知扩展文件类型。'])
})

test('sub-agent frontmatter requires name and description', () => {
  assert.deepEqual(errors('agents', '# no header'), ['子代理需要以 --- 开始的 YAML 文件头'])
  assert.deepEqual(errors('agents', '---\nname: a\n'), ['请以单独一行 --- 结束 YAML 文件头'])
  assert.deepEqual(errors('agents', '---\n\tname: a\n---\nbody'), [
    'YAML 文件头不能使用 Tab 缩进',
  ])
  assert.deepEqual(errors('agents', '---\njust a sentence\n---\n'), [
    'YAML 文件头应使用键值对',
  ])
  assert.deepEqual(
    errors('agents', '---\nname: bad:name\ndescription: ok\n---\n'),
    ['请填写 name，不能以 - 开头、包含冒号或超过 256 字符'],
  )
  assert.deepEqual(
    errors(
      'agents',
      '---\nname: "code-reviewer"\ndescription: >\n  检查代码\n  # 注释\n---\n正文',
    ),
    [],
  )
  assert.deepEqual(
    errors('agents', '---\nname: ok\ndescription: "  "\n---\n'),
    ['请在文件头填写 description，说明何时调用这个子代理'],
  )
})

test('markdown frontmatter is optional and validated only when present', () => {
  assert.deepEqual(errors('skills', '# plain markdown'), [])
  assert.deepEqual(errors('commands', '---\ndescription: "引号值"\n---\n正文'), [])
  assert.deepEqual(errors('rules', '---\npaths:\n  - "src/**"\n---\n规则'), [])
  assert.deepEqual(errors('rules', '---\npaths: [a, b]\n---'), [])
  assert.deepEqual(errors('outputStyles', '---\nname: x\ndescription: bad\n'), [
    '请以单独一行 --- 结束 YAML 文件头',
  ])
  assert.deepEqual(errors('rules', '---\n- list item\n---\n'), ['YAML 文件头应使用键值对'])
})

test('workflow scripts must declare meta and themes must be valid JSON objects', () => {
  assert.deepEqual(errors('workflows', 'console.log(1)'), [
    '请在开头声明 export const meta，包含 name 和 description',
  ])
  assert.deepEqual(errors('themes', '{bad'), ['JSON 格式错误'])
  assert.deepEqual(errors('themes', '[]'), ['JSON 顶层应为对象'])
  assert.deepEqual(errors('themes', '{"base":"neon"}'), ['请检查 base 基础主题名称'])
  assert.deepEqual(errors('themes', '{"overrides":{"claude":1}}'), [
    'overrides 需要颜色名称与颜色值的键值对',
  ])
  assert.deepEqual(errors('themes', '\uFEFF{"name":"x","base":"light","overrides":{"claude":"#fff"}}'), [])
})

test('file names follow Unicode, reserved and collision rules', () => {
  assert.equal(validName('summarize-changes'), true)
  assert.equal(validName('接口规范'), true)
  assert.equal(validName('a.md'), true)
  assert.equal(validName('.hidden'), false)
  assert.equal(validName('trailing.'), false)
  assert.equal(validName('a/b'), false)
  assert.equal(validName('a'.repeat(65)), false)
  assert.equal(validName('a'.repeat(64)), true)
  assert.equal(validName('CON'), false)
  assert.equal(validName('com1.txt'), false)
  assert.equal(validName('console'), true)
  assert.match(nameIssue('user', 'skills', 'synced', []), /保留名称/)
  assert.match(nameIssue('user', 'commands', 'Anthropic-Skills', []), /保留名称/)
  assert.match(nameIssue('project', 'agents', '-bad', []), /不能以 - 开头/)
  assert.match(
    nameIssue('project', 'commands', 'explain', ['.claude/commands/explain.md']),
    /同名文件已存在/,
  )
  assert.equal(nameIssue('user', 'skills', 'review', []), '')
  assert.equal(pathFor('project', 'skills', 'review'), '.claude/skills/review/SKILL.md')
  assert.equal(pathFor('user', 'themes', 'sunset'), 'themes/sunset.json')
  assert.equal(pathFor('project', 'rules', 'api'), '.claude/rules/api.md')
  assert.equal(fixedInfo('.worktreeinclude').kind, 'worktreeInclude')
  assert.equal(fixedInfo('AGENTS.md').kind, 'agentsMd')
})

test('extension file page renders its kinds and scopes', async () => {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL('../src/extensions.jsx', import.meta.url))],
    platform: 'node',
    format: 'esm',
    bundle: true,
    write: false,
    loader: { '.css': 'empty' },
    plugins: [
      {
        name: 'external-ui',
        setup(b) {
          b.onResolve({ filter: /^(react|lucide-react|@tauri-apps\/api\/core)$/ }, ({ path }) => ({
            path: import.meta.resolve(path),
            external: true,
          }))
        },
      },
    ],
  })
  const url = 'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
  const { Extensions } = await import(url)
  const html = renderToStaticMarkup(
    createElement(Extensions, { notify: () => {}, mergeState: () => {}, tick: 0 }),
  )
  assert.match(html, /扩展文件/)
  assert.match(html, /技能/)
  assert.match(html, /用户级/)
  assert.match(html, /正在读取扩展文件/)
})
