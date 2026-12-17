// Zero-dependency static documentation site builder.
//   node scripts/build-docs.mjs [--out docs-site/dist]
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const contentRoot = path.join(root, 'docs-site', 'content')
const assetsRoot = path.join(root, 'docs-site', 'assets')

const args = process.argv.slice(2)
const outIndex = args.indexOf('--out')
let outRoot = path.join(root, 'docs-site', 'dist')
if (outIndex >= 0) {
  const value = args[outIndex + 1]
  if (!value) {
    console.error('错误：--out 需要一个目录参数')
    process.exit(1)
  }
  outRoot = path.resolve(value)
}

const PAGES = [
  { slug: 'index', zh: '概览', en: 'Overview' },
  { slug: 'getting-started', zh: '快速开始', en: 'Getting Started' },
  { slug: 'scopes', zh: '配置作用域', en: 'Configuration Scopes' },
  { slug: 'validation', zh: '校验与安全', en: 'Validation & Security' },
  { slug: 'faq', zh: '常见问题', en: 'FAQ' },
  { slug: 'contributing', zh: '贡献与目录数据', en: 'Contributing & Catalog' },
]

const SITE = {
  zh: {
    htmlLang: 'zh-CN',
    docLabel: '文档',
    manual: '用户手册',
    skip: '跳到正文',
    navLabel: '文档导航',
    prev: '上一篇',
    next: '下一篇',
    note: '纯本地 · 不联网 · 不监听端口',
    footer: 'CCCT 文档采用 <a href="https://github.com/qlAD/ccct/blob/main/LICENSE">MIT 许可证</a>，源码位于 <a href="https://github.com/qlAD/ccct">github.com/qlAD/ccct</a>。',
  },
  en: {
    htmlLang: 'en',
    docLabel: 'Docs',
    manual: 'User Manual',
    skip: 'Skip to content',
    navLabel: 'Documentation navigation',
    prev: 'Previous',
    next: 'Next',
    note: 'Local-only · No network · No listening ports',
    footer: 'CCCT documentation is licensed under the <a href="https://github.com/qlAD/ccct/blob/main/LICENSE">MIT License</a>. Source at <a href="https://github.com/qlAD/ccct">github.com/qlAD/ccct</a>.',
  },
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function slugify(text) {
  return (
    text
      .toLowerCase()
      .replace(/`/g, '')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/[^\p{L}\p{N}\s-]/gu, '')
      .trim()
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-') || 'section'
  )
}

function uniqueId(base, ctx) {
  const count = ctx.ids.get(base) || 0
  ctx.ids.set(base, count + 1)
  return count === 0 ? base : `${base}-${count + 1}`
}

function resolveUrl(url, ctx) {
  const target = url.trim()
  if (!target) return target
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(target)) return target
  if (target.startsWith('assets/')) return ctx.prefix + target
  return target.replace(/\.md(?=$|#)/, '.html')
}

function renderInline(text, ctx) {
  const codes = []
  let value = escapeHtml(text)
  value = value.replace(/`([^`]+)`/g, (_, code) => {
    codes.push(code)
    return `\u0000${codes.length - 1}\u0000`
  })
  value = value.replace(
    /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g,
    (_, alt, url, title) => {
      const src = resolveUrl(url, ctx)
      return `<img src="${src}" alt="${alt}"${title ? ` title="${title}"` : ''} loading="lazy">`
    },
  )
  value = value.replace(
    /\[([^\]]+)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g,
    (_, label, url, title) => {
      const href = resolveUrl(url, ctx)
      const external = /^https?:\/\//i.test(href)
      const attrs = `${title ? ` title="${title}"` : ''}${external ? ' target="_blank" rel="noopener noreferrer"' : ''}`
      return `<a href="${href}"${attrs}>${label}</a>`
    },
  )
  value = value.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  value = value.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
  value = value.replace(/\u0000(\d+)\u0000/g, (_, index) => `<code>${codes[Number(index)]}</code>`)
  return value
}

function splitTableRow(line) {
  let trimmed = line.trim()
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1)
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1)
  const cells = []
  let current = ''
  for (let index = 0; index < trimmed.length; index += 1) {
    const char = trimmed[index]
    if (char === '\\' && trimmed[index + 1] === '|') {
      current += '|'
      index += 1
      continue
    }
    if (char === '|') {
      cells.push(current.trim())
      current = ''
      continue
    }
    current += char
  }
  cells.push(current.trim())
  return cells
}

function renderMarkdown(source, ctx) {
  const lines = source.replace(/\r\n/g, '\n').split('\n')
  const out = []
  let index = 0

  const isTableStart = (position) =>
    position + 1 < lines.length &&
    lines[position].includes('|') &&
    splitTableRow(lines[position + 1]).every((cell) => /^:?-{3,}:?$/.test(cell))

  const startsBlock = (position) => {
    const value = lines[position]
    return (
      /^```/.test(value) ||
      /^#{1,6}\s+/.test(value) ||
      /^---+\s*$/.test(value) ||
      /^\s*>/.test(value) ||
      /^\s*[-*]\s+/.test(value) ||
      /^\s*\d+[.)]\s+/.test(value) ||
      isTableStart(position)
    )
  }

  while (index < lines.length) {
    const line = lines[index]
    if (!line.trim()) {
      index += 1
      continue
    }

    if (/^```/.test(line)) {
      const language = line.slice(3).trim()
      index += 1
      const code = []
      while (index < lines.length && !/^```\s*$/.test(lines[index])) {
        code.push(lines[index])
        index += 1
      }
      if (index < lines.length) index += 1
      const className = language ? ` class="language-${escapeHtml(language)}"` : ''
      out.push(`<pre><code${className}>${escapeHtml(code.join('\n'))}</code></pre>`)
      continue
    }

    const heading = line.match(/^(#{1,6})\s+(.*)$/)
    if (heading) {
      const level = heading[1].length
      const id = uniqueId(slugify(heading[2]), ctx)
      out.push(`<h${level} id="${id}">${renderInline(heading[2], ctx)}</h${level}>`)
      index += 1
      continue
    }

    if (/^---+\s*$/.test(line)) {
      out.push('<hr>')
      index += 1
      continue
    }

    if (/^\s*>/.test(line)) {
      const quote = []
      while (index < lines.length && /^\s*>/.test(lines[index])) {
        quote.push(lines[index].replace(/^\s*>\s?/, ''))
        index += 1
      }
      out.push(`<blockquote><p>${renderInline(quote.join(' '), ctx)}</p></blockquote>`)
      continue
    }

    if (isTableStart(index)) {
      const header = splitTableRow(lines[index])
      index += 2
      const rows = []
      while (index < lines.length && lines[index].trim() && lines[index].includes('|')) {
        rows.push(splitTableRow(lines[index]))
        index += 1
      }
      const head = header.map((cell) => `<th>${renderInline(cell, ctx)}</th>`).join('')
      const body = rows
        .map((row) => {
          const cells = header
            .map((_, col) => `<td>${renderInline(row[col] ?? '', ctx)}</td>`)
            .join('')
          return `<tr>${cells}</tr>`
        })
        .join('')
      out.push(
        `<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`,
      )
      continue
    }

    const unordered = /^\s*[-*]\s+/.test(line)
    const ordered = /^\s*\d+[.)]\s+/.test(line)
    if (unordered || ordered) {
      const pattern = ordered ? /^\s*\d+[.)]\s+(.*)$/ : /^\s*[-*]\s+(.*)$/
      const items = []
      while (index < lines.length) {
        const match = lines[index].match(pattern)
        if (!match) break
        let item = match[1]
        index += 1
        while (
          index < lines.length &&
          /^\s{2,}\S/.test(lines[index]) &&
          !/^\s*[-*]\s+/.test(lines[index]) &&
          !/^\s*\d+[.)]\s+/.test(lines[index])
        ) {
          item += ' ' + lines[index].trim()
          index += 1
        }
        items.push(item)
      }
      const tag = ordered ? 'ol' : 'ul'
      out.push(
        `<${tag}>${items.map((item) => `<li>${renderInline(item, ctx)}</li>`).join('')}</${tag}>`,
      )
      continue
    }

    const paragraph = []
    while (index < lines.length && lines[index].trim()) {
      if (paragraph.length && startsBlock(index)) break
      paragraph.push(lines[index].trim())
      index += 1
    }
    out.push(`<p>${renderInline(paragraph.join(' '), ctx)}</p>`)
  }

  return out.join('\n')
}

function pageHref(slug) {
  return slug === 'index' ? 'index.html' : `${slug}.html`
}

function layout({ lang, slug, body }) {
  const copy = SITE[lang]
  const isEn = lang === 'en'
  const prefix = isEn ? '../' : ''
  const page = PAGES.find((item) => item.slug === slug)
  const title = page[lang]
  const otherName = pageHref(slug)
  const switchHref = isEn ? `../${otherName}` : `en/${otherName}`
  const position = PAGES.findIndex((item) => item.slug === slug)
  const prev = position > 0 ? PAGES[position - 1] : null
  const next = position < PAGES.length - 1 ? PAGES[position + 1] : null
  const readme = isEn
    ? 'https://github.com/qlAD/ccct/blob/main/README.en.md'
    : 'https://github.com/qlAD/ccct/blob/main/README.md'
  const nav = PAGES.map((item) => {
    const current = item.slug === slug ? ' aria-current="page"' : ''
    return `<li><a href="${pageHref(item.slug)}"${current}>${item[lang]}</a></li>`
  }).join('\n          ')
  const prevLink = prev
    ? `<a class="prev" href="${pageHref(prev.slug)}"><span>${copy.prev}</span>${prev[lang]}</a>`
    : '<span></span>'
  const nextLink = next
    ? `<a class="next" href="${pageHref(next.slug)}"><span>${copy.next}</span>${next[lang]}</a>`
    : '<span></span>'
  return `<!doctype html>
<html lang="${copy.htmlLang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <meta name="description" content="CCCT — ${isEn ? 'local desktop configuration workbench for Claude Code' : 'Claude Code 本地配置工作台'}">
  <title>${title} · CCCT ${copy.docLabel}</title>
  <link rel="icon" href="${prefix}assets/mark.svg" type="image/svg+xml">
  <link rel="stylesheet" href="${prefix}assets/docs.css">
</head>
<body>
  <a class="skip-link" href="#main">${copy.skip}</a>
  <header class="topbar">
    <a class="brand" href="index.html">
      <img src="${prefix}assets/mark.svg" alt="" width="28" height="28">
      <span>CCCT <small>${copy.docLabel}</small></span>
    </a>
    <nav class="topnav" aria-label="${copy.navLabel}">
      <a href="https://github.com/qlAD/ccct">GitHub</a>
      <a href="${readme}">README</a>
      <a class="lang-switch" href="${switchHref}">${isEn ? '简体中文' : 'English'}</a>
    </nav>
  </header>
  <div class="layout">
    <aside class="sidebar">
      <nav aria-label="${copy.navLabel}">
        <p class="nav-title">${copy.manual}</p>
        <ul>
          ${nav}
        </ul>
      </nav>
      <p class="sidebar-note">${copy.note}</p>
    </aside>
    <main id="main" class="content">
      <article>
${body}
      </article>
      <nav class="page-nav" aria-label="${copy.prev} / ${copy.next}">
        ${prevLink}
        ${nextLink}
      </nav>
    </main>
  </div>
  <footer class="footer">
    <p>${copy.footer}</p>
  </footer>
</body>
</html>
`
}

function build() {
  fs.rmSync(outRoot, { recursive: true, force: true })
  fs.mkdirSync(outRoot, { recursive: true })
  fs.cpSync(assetsRoot, path.join(outRoot, 'assets'), { recursive: true })

  for (const lang of ['zh', 'en']) {
    for (const page of PAGES) {
      const sourceFile = path.join(contentRoot, lang, `${page.slug}.md`)
      if (!fs.existsSync(sourceFile)) {
        throw new Error(`缺少文档源文件：${path.relative(root, sourceFile)}`)
      }
      const ctx = { prefix: lang === 'en' ? '../' : '', ids: new Map() }
      const body = renderMarkdown(fs.readFileSync(sourceFile, 'utf8'), ctx)
      const html = layout({ lang, slug: page.slug, body })
      const target =
        lang === 'en'
          ? path.join(outRoot, 'en', pageHref(page.slug))
          : path.join(outRoot, pageHref(page.slug))
      fs.mkdirSync(path.dirname(target), { recursive: true })
      fs.writeFileSync(target, html)
    }
  }

  console.log(`文档站已生成：${path.relative(root, outRoot) || outRoot}（${PAGES.length * 2} 页）`)
}

build()
