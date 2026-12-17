// End-to-end UI flow test against the built renderer in headless Chromium.
// Uses Chrome DevTools Protocol through Node's built-in WebSocket/fetch, so no
// extra npm dependency is required. Set CHROMIUM=/path/to/chrome if needed.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const dist = path.join(root, 'dist')
if (!fs.existsSync(path.join(dist, 'index.html'))) {
  console.error('缺少 dist/index.html，请先运行 npm run build:renderer')
  process.exit(1)
}

function findBrowser() {
  if (process.env.CHROMIUM) return process.env.CHROMIUM
  const candidates = [
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  ]
  const cache = path.join(os.homedir(), '.cache', 'ms-playwright')
  if (fs.existsSync(cache)) {
    for (const entry of fs.readdirSync(cache)) {
      for (const sub of [
        'chrome-linux64/chrome',
        'chrome-linux/chrome',
        'chrome-headless-shell-linux64/chrome-headless-shell',
        'chrome-linux/headless_shell',
      ]) {
        const candidate = path.join(cache, entry, sub)
        if (fs.existsSync(candidate)) candidates.unshift(candidate)
      }
    }
  }
  return candidates.find((candidate) => fs.existsSync(candidate))
}

const browserPath = findBrowser()
if (!browserPath) {
  console.error('未找到 Chromium。请设置 CHROMIUM 环境变量指向可执行文件后重试。')
  process.exit(1)
}

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
}

function startServer() {
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname)
    const relative = pathname === '/' ? 'index.html' : pathname.slice(1)
    const file = path.join(dist, relative)
    if (!file.startsWith(dist) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404)
      res.end('not found')
      return
    }
    res.writeHead(200, {
      'Content-Type': mime[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    })
    fs.createReadStream(file).pipe(res)
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve(server))
  })
}

const MOCK_SCRIPT = `
(() => {
  const KEY = 'ccct-e2e-state-v1'
  const usage = () => ({
    range: { days: 365, start: '2025-12-17', end: '2026-12-17' },
    summary: { requests: 0, sessions: 0, inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0, totalTokens: 0, cacheHitRate: null },
    daily: [],
    heatmap: { start: '2025-12-12', end: '2026-12-17', days: [] },
    models: [], projects: [], sessions: [], warnings: [],
  })
  const scope = (file, value, extra = {}) => ({
    path: '/home/demo/' + file,
    readonly: false,
    exists: false,
    revision: 'rev-' + file + '-0',
    value,
    ...extra,
  })
  const initial = () => ({
    _n: 0,
    project: '/home/demo/work',
    environment: {
      configDir: { path: '/home/demo/.claude', exists: true },
      configSource: 'default',
      project: { path: '/home/demo/work', exists: true },
      projectConflict: false,
      policyDir: { path: '/etc/claude-code', exists: true },
      dataDir: { path: '/home/demo/.ccct', exists: true },
    },
    scopes: {
      user: scope('.claude/settings.json', {}),
      project: scope('work/.claude/settings.json', {}),
      local: scope('work/.claude/settings.local.json', {}),
      managed: { path: '/etc/claude-code/managed-settings.json', readonly: true, exists: false, revision: 'rev-managed', value: {}, sources: [] },
      global: scope('.claude.json', {}, { exists: true }),
      mcp: scope('work/.mcp.json', { mcpServers: {} }),
      userMcp: scope('.claude.json', { mcpServers: {} }, { exists: true }),
      localMcp: scope('.claude.json', { mcpServers: {} }, { exists: true }),
      managedMcp: { path: '/etc/claude-code/managed-mcp.json', readonly: true, exists: false, revision: 'rev-managed-mcp', value: { mcpServers: {} } },
      keybindings: scope('.claude/keybindings.json', { bindings: [] }, { exists: true }),
      userMd: scope('.claude/CLAUDE.md', { content: '' }),
      projectMd: scope('work/CLAUDE.md', { content: '' }),
      dotMd: scope('work/.claude/CLAUDE.md', { content: '' }),
      localMd: scope('work/CLAUDE.local.md', { content: '' }),
      managedMd: { path: '/etc/claude-code/CLAUDE.md', readonly: true, exists: false, revision: 'rev-managed-md', value: { content: '' } },
    },
    profiles: [],
    backups: [],
    warnings: [],
  })
  let state = null
  const load = () => {
    if (state) return state
    try {
      const raw = localStorage.getItem(KEY)
      state = raw ? JSON.parse(raw) : initial()
    } catch {
      state = initial()
    }
    return state
  }
  const save = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(state))
    } catch {}
  }
  const clone = (value) => JSON.parse(JSON.stringify(value))
  const bump = () => {
    const s = load()
    s._n = (s._n || 0) + 1
    return s._n
  }
  const fail = (status, message, issues) => Promise.reject({ status, message, issues })
  const handlers = {
    get_state: () => clone(load()),
    get_usage_stats: () => usage(),
    apply_change: ({ scope, revision, value }) => {
      const s = load()
      const disk = s.scopes[scope]
      if (!disk) return fail(400, '未知配置范围。')
      if (disk.revision !== revision) return fail(409, '磁盘文件已变更，请刷新后再应用。')
      const n = bump()
      s.backups.unshift({
        id: 'b' + n,
        scope,
        createdAt: new Date().toISOString(),
        existed: !!disk.exists,
        _snapshot: { value: clone(disk.value), existed: !!disk.exists },
      })
      disk.value = clone(value)
      disk.exists = true
      delete disk.raw
      disk.revision = 'rev-' + scope + '-' + n
      save()
      return clone(s)
    },
    restore_backup: ({ scope, revision, id }) => {
      const s = load()
      const disk = s.scopes[scope]
      if (!disk) return fail(400, '未知配置范围。')
      if (disk.revision !== revision) return fail(409, '磁盘文件已变更，请刷新后再应用。')
      const backup = s.backups.find((b) => b.id === id && b.scope === scope)
      if (!backup) return fail(404, '备份不存在或与当前文件不匹配。')
      const n = bump()
      s.backups.unshift({
        id: 'b' + n,
        scope,
        createdAt: new Date().toISOString(),
        existed: !!disk.exists,
        _snapshot: { value: clone(disk.value), existed: !!disk.exists },
      })
      const snapshot = backup._snapshot || { value: {}, existed: false }
      disk.exists = !!snapshot.existed
      disk.value = clone(snapshot.value)
      delete disk.raw
      disk.revision = 'rev-' + scope + '-' + n
      save()
      return clone(s)
    },
    save_profile: ({ id, scope, name, value }) => {
      const s = load()
      const existing = id && s.profiles.find((p) => p.id === id)
      if (existing) {
        existing.name = name
        existing.value = clone(value)
        existing.updatedAt = new Date().toISOString()
      } else {
        const n = bump()
        s.profiles.unshift({ id: id || 'p' + n, scope, name, value: clone(value), updatedAt: new Date().toISOString() })
      }
      save()
      return clone(s)
    },
    delete_profile: ({ id }) => {
      const s = load()
      s.profiles = s.profiles.filter((p) => p.id !== id)
      save()
      return clone(s)
    },
    frontend_ready: ({ info }) => {
      try {
        localStorage.setItem('ccct-e2e-ready', JSON.stringify(info))
      } catch {}
      return true
    },
    open_external: ({ url }) => {
      try {
        localStorage.setItem('ccct-e2e-external', url)
      } catch {}
      return true
    },
    choose_project: () => null,
    save_export_file: ({ filename, content }) => {
      try {
        localStorage.setItem('ccct-e2e-export', JSON.stringify({ filename, content }))
      } catch {}
      return '/home/demo/' + (filename || 'export.json')
    },
  }
  let callbackId = 0
  const callbacks = new Map()
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
    invoke: async (cmd, args = {}) => {
      if (cmd === 'plugin:window|is_maximized') return false
      if (cmd === 'plugin:window|is_minimized') return false
      if (cmd === 'plugin:window|is_visible') return true
      if (cmd === 'plugin:event|listen') return ++callbackId
      if (cmd.startsWith('plugin:')) return null
      const handler = handlers[cmd]
      if (!handler) return Promise.reject({ status: 404, message: '未模拟的命令 ' + cmd })
      return handler(args)
    },
    transformCallback: (cb) => {
      const id = ++callbackId
      callbacks.set(id, cb)
      return id
    },
    unregisterCallback: (id) => callbacks.delete(id),
    convertFileSrc: (value) => value,
  }
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} }
  window.__ccctErrors = []
  window.addEventListener('error', (event) => window.__ccctErrors.push(String(event.message)))
  window.addEventListener('unhandledrejection', (event) => window.__ccctErrors.push('unhandled: ' + String(event.reason)))
  const clean = (value) => (value || '').replace(/\\s+/g, ' ').trim()
  window.__t = {
    find(text, sel = 'button') {
      const nodes = [...document.querySelectorAll(sel)]
      return (
        nodes.find((el) => clean(el.getAttribute('aria-label')) === text) ||
        nodes.find((el) => clean(el.textContent) === text) ||
        nodes.find((el) => clean(el.textContent).includes(text))
      )
    },
    click(text, sel = 'button') {
      const el = window.__t.find(text, sel)
      if (!el) throw new Error('找不到元素: ' + text + ' / ' + sel)
      el.click()
      return true
    },
    clickSelector(sel) {
      const el = document.querySelector(sel)
      if (!el) throw new Error('找不到选择器: ' + sel)
      el.click()
      return true
    },
    setInput(sel, value) {
      const el = document.querySelector(sel)
      if (!el) throw new Error('找不到输入框: ' + sel)
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value)
      el.dispatchEvent(new Event('input', { bubbles: true }))
      return true
    },
    setSelect(sel, value) {
      const el = document.querySelector(sel)
      if (!el) throw new Error('找不到下拉框: ' + sel)
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, String(value))
      el.dispatchEvent(new Event('change', { bubbles: true }))
      return true
    },
    text(sel) {
      const el = document.querySelector(sel)
      return el ? el.textContent : null
    },
    value(sel) {
      const el = document.querySelector(sel)
      return el ? el.value : null
    },
    has(text) {
      return document.body.innerText.includes(text)
    },
    count(sel) {
      return document.querySelectorAll(sel).length
    },
  }
})()
`

class Cdp {
  constructor(ws) {
    this.ws = ws
    this.id = 0
    this.pending = new Map()
    this.listeners = new Map()
    this.queue = new Map()
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data)
      if (message.id) {
        const pending = this.pending.get(message.id)
        if (!pending) return
        this.pending.delete(message.id)
        if (message.error) pending.reject(new Error(message.error.message))
        else pending.resolve(message.result)
      } else if (message.method) {
        const handlers = this.listeners.get(message.method) || []
        for (const handler of handlers) handler(message.params)
        const queued = this.queue.get(message.method)
        if (queued) {
          this.queue.delete(message.method)
          queued(message.params)
        }
      }
    }
  }
  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++this.id
      this.pending.set(id, { resolve, reject })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }
  on(method, handler) {
    const list = this.listeners.get(method) || []
    list.push(handler)
    this.listeners.set(method, list)
  }
  waitEvent(method, timeout = 10000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('等待事件超时: ' + method)), timeout)
      this.queue.set(method, (params) => {
        clearTimeout(timer)
        resolve(params)
      })
    })
  }
}

async function launchBrowser() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ccct-ui-'))
  const child = spawn(
    browserPath,
    [
      '--headless',
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--remote-debugging-port=0',
      '--user-data-dir=' + profile,
      '--window-size=1360,900',
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  )
  let stderr = ''
  const wsUrl = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('浏览器启动超时: ' + stderr.slice(0, 500))), 15000)
    child.once('exit', (code) => reject(new Error('浏览器提前退出: ' + code + ' ' + stderr.slice(0, 500))))
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString()
      const match = stderr.match(/DevTools listening on (ws:\/\/\S+)/)
      if (match) {
        clearTimeout(timer)
        resolve(match[1])
      }
    })
  })
  const endpoint = wsUrl.replace('ws://', 'http://').replace(/\/devtools\/browser\/.*/, '/json/list')
  const pages = await (await fetch(endpoint)).json()
  const page = pages.find((item) => item.type === 'page')
  assert.ok(page?.webSocketDebuggerUrl, '找不到页面调试目标')
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    ws.onopen = resolve
    ws.onerror = reject
  })
  return { child, profile, cdp: new Cdp(ws), ws }
}

const server = await startServer()
const port = server.address().port
const url = `http://127.0.0.1:${port}/`
const { child, profile, cdp, ws } = await launchBrowser()
const consoleErrors = []
const pendingDialogs = []
const shotsDir = process.env.SHOTS
let step = 0

async function evaluate(expression) {
  const result = await cdp.send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
    userGesture: true,
  })
  if (result.exceptionDetails) {
    throw new Error(
      '页面脚本异常: ' +
        (result.exceptionDetails.exception?.description ||
          result.exceptionDetails.text ||
          JSON.stringify(result.exceptionDetails)),
    )
  }
  return result.result?.value
}

async function waitFor(expression, label = expression, timeout = 10000) {
  const start = Date.now()
  let last
  while (Date.now() - start < timeout) {
    try {
      last = await evaluate(expression)
      if (last) return last
    } catch (error) {
      last = error.message
    }
    await new Promise((resolve) => setTimeout(resolve, 60))
  }
  throw new Error('等待超时: ' + label + '（最后结果: ' + JSON.stringify(last) + '）')
}

async function stepRun(name, fn) {
  step++
  try {
    await fn()
    console.log(`ok ${step} - ${name}`)
  } catch (error) {
    console.error(`not ok ${step} - ${name}`)
    throw error
  }
}

async function shot(name) {
  if (!shotsDir) return
  fs.mkdirSync(shotsDir, { recursive: true })
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' })
  fs.writeFileSync(path.join(shotsDir, `${String(step).padStart(2, '0')}-${name}.png`), Buffer.from(data, 'base64'))
}

const state = () =>
  evaluate(`JSON.parse(localStorage.getItem('ccct-e2e-state-v1') || 'null')`)

try {
  cdp.on('Runtime.exceptionThrown', (params) => {
    consoleErrors.push(
      params.exceptionDetails?.exception?.description || params.exceptionDetails?.text || 'exception',
    )
  })
  cdp.on('Runtime.consoleAPICalled', (params) => {
    if (params.type !== 'error') return
    consoleErrors.push(
      params.args?.map((arg) => arg.value ?? arg.description ?? '').join(' ') || 'console.error',
    )
  })
  cdp.on('Page.javascriptDialogOpening', (params) => {
    pendingDialogs.push(params.message)
    cdp.send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {})
  })
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: MOCK_SCRIPT })

  const navigate = async (target) => {
    const loaded = cdp.waitEvent('Page.loadEventFired')
    await cdp.send('Page.navigate', { url: target })
    await loaded
  }
  const reload = async () => {
    const loaded = cdp.waitEvent('Page.loadEventFired')
    await cdp.send('Page.reload')
    await loaded
  }

  await stepRun('首次加载：概览与前端就绪报告', async () => {
    await navigate(url)
    await waitFor(`!!document.querySelector('.top') && document.body.innerText.includes('概览')`, '概览页')
    await waitFor(`!!localStorage.getItem('ccct-e2e-ready')`, 'frontend_ready 调用')
    const ready = await evaluate(`JSON.parse(localStorage.getItem('ccct-e2e-ready'))`)
    assert.equal(ready.project, '/home/demo/work')
    assert.equal(ready.scopes, 15)
    assert.equal(ready.profiles, 0)
    await waitFor(`document.body.innerText.includes('Token 热力图')`, '用量统计卡片')
    await shot('overview')
  })

  await stepRun('常用设置：修改草稿、校验计数并应用', async () => {
    await evaluate(`window.__t.click('常用设置')`)
    await waitFor(`!!document.querySelector('select[aria-label="默认模型"]')`, '常用设置表单')
    assert.equal(await evaluate(`window.__t.value('select[aria-label="默认模型"]')`), 'sonnet')
    await waitFor(`document.body.innerText.includes('7 项待应用')`, '入门方案初始变更计数')
    await evaluate(`window.__t.setSelect('select[aria-label="默认模型"]', 'opus')`)
    await evaluate(`window.__t.setSelect('select[aria-label="回复语言"]', 'english')`)
    await evaluate(`window.__t.clickSelector('[aria-label="推理强度"] button[title="xhigh"]')`)
    await evaluate(`window.__t.clickSelector('button[role="switch"][aria-label="扩展思考"]')`)
    await waitFor(`document.querySelector('[aria-label="推理强度"] button[aria-pressed="true"]')?.title === 'xhigh'`, '推理强度已切换')
    assert.equal(
      await evaluate(`document.querySelector('button[role="switch"][aria-label="扩展思考"]').getAttribute('aria-checked')`),
      'false',
    )
    await evaluate(`window.__t.click('应用配置')`)
    await waitFor(`(async () => (JSON.parse(localStorage.getItem('ccct-e2e-state-v1')).scopes.user.value.model === 'opus'))()`, '应用写入')
    const user = (await state()).scopes.user.value
    assert.equal(user.model, 'opus')
    assert.equal(user.effortLevel, 'xhigh')
    assert.equal(user.alwaysThinkingEnabled, false)
    assert.equal(user.language, 'english')
    assert.equal(user.cleanupPeriodDays, 30)
    await shot('common-settings')
  })

  await stepRun('重新加载后保留已保存的配置', async () => {
    await reload()
    await waitFor(`!!document.querySelector('.top') && document.body.innerText.includes('概览')`, '重载后首页')
    await evaluate(`window.__t.click('常用设置')`)
    await waitFor(`!!document.querySelector('select[aria-label="默认模型"]')`, '重载后的常用设置')
    assert.equal(await evaluate(`window.__t.value('select[aria-label="默认模型"]')`), 'opus')
    assert.equal(
      await evaluate(`document.querySelector('button[role="switch"][aria-label="扩展思考"]').getAttribute('aria-checked')`),
      'false',
    )
    assert.equal(await evaluate(`window.__t.value('select[aria-label="回复语言"]')`), 'english')
  })

  await stepRun('JSON 编辑器：拒绝无效 JSON，修正后应用', async () => {
    await evaluate(`window.__t.clickSelector('.modes button:nth-child(2)')`)
    await waitFor(`!!document.querySelector('textarea[aria-label="JSON 编辑器"]')`, 'JSON 编辑器')
    const before = (await state()).scopes.user.revision
    await evaluate(`window.__t.setInput('textarea[aria-label="JSON 编辑器"]', '{bad')`)
    await waitFor(`!!document.querySelector('.jsonEditor .bad')`, 'JSON 语法错误提示')
    await evaluate(`window.__t.click('应用配置')`)
    await waitFor(`!!document.querySelector('dialog[open]') && document.querySelector('dialog[open]').innerText.includes('校验结果')`, '无效 JSON 校验结果')
    assert.equal((await state()).scopes.user.revision, before)
    await evaluate(`window.__t.clickSelector('dialog[open] button[aria-label="关闭"]')`)
    await waitFor(`!document.querySelector('dialog[open]')`, '关闭校验结果')
    await evaluate(`window.__t.setInput('textarea[aria-label="JSON 编辑器"]', '{"model":"haiku","cleanupPeriodDays":20}')`)
    await waitFor(`!document.querySelector('.jsonEditor .bad')`, '错误消失')
    await evaluate(`window.__t.click('应用配置')`)
    await waitFor(`!!document.querySelector('dialog[open]') && document.querySelector('dialog[open]').innerText.includes('确认应用配置')`, 'JSON 应用确认')
    await evaluate(`window.__t.click('确认应用', 'dialog[open] button')`)
    await waitFor(`JSON.parse(localStorage.getItem('ccct-e2e-state-v1')).scopes.user.value.model === 'haiku'`, 'JSON 应用')
    const user = (await state()).scopes.user.value
    assert.equal(user.model, 'haiku')
    assert.equal(user.cleanupPeriodDays, 20)
    assert.equal(user.effortLevel, undefined)
  })

  await stepRun('导入配置：替换与合并并按确认弹窗应用', async () => {
    await evaluate(`window.__t.click('导入')`)
    await waitFor(`!!document.querySelector('dialog[open] textarea[aria-label="导入 JSON"]')`, '导入弹窗')
    const incoming = JSON.stringify({ permissions: { allow: ['Bash(git status)'] }, env: { EXAMPLE: 'yes' }, custom: { keep: 1 } })
    await evaluate(`window.__t.setInput('dialog[open] textarea[aria-label="导入 JSON"]', ${JSON.stringify(incoming)})`)
    await evaluate(`window.__t.click('导入草稿', 'dialog[open] button')`)
    await waitFor(`document.body.innerText.includes('待应用') || document.body.innerText.includes('已同步')`, '导入完成')
    await evaluate(`window.__t.click('应用配置')`)
    await waitFor(`!!document.querySelector('dialog[open]') && document.querySelector('dialog[open]').innerText.includes('确认应用配置')`, '应用确认弹窗')
    await evaluate(`window.__t.click('确认应用', 'dialog[open] button')`)
    await waitFor(`JSON.parse(localStorage.getItem('ccct-e2e-state-v1')).scopes.user.value.custom?.keep === 1`, '导入应用')
    let user = (await state()).scopes.user.value
    assert.deepEqual(user.permissions.allow, ['Bash(git status)'])
    assert.equal(user.env.EXAMPLE, 'yes')

    await evaluate(`window.__t.click('导入')`)
    await waitFor(`!!document.querySelector('dialog[open] textarea[aria-label="导入 JSON"]')`, '再次导入弹窗')
    const patch = JSON.stringify({ permissions: { ask: ['WebFetch'] }, custom: { keep: 2 } })
    await evaluate(`window.__t.setInput('dialog[open] textarea[aria-label="导入 JSON"]', ${JSON.stringify(patch)})`)
    await evaluate(`document.querySelector('dialog[open] input[type="checkbox"]').click()`)
    await evaluate(`window.__t.click('导入草稿', 'dialog[open] button')`)
    await waitFor(`document.body.innerText.includes('待应用')`, '合并导入完成')
    await evaluate(`window.__t.click('应用配置')`)
    await waitFor(`!!document.querySelector('dialog[open]') && document.querySelector('dialog[open]').innerText.includes('确认应用配置')`, '合并应用确认')
    await evaluate(`window.__t.click('确认应用', 'dialog[open] button')`)
    await waitFor(`JSON.parse(localStorage.getItem('ccct-e2e-state-v1')).scopes.user.value.custom?.keep === 2`, '合并应用')
    user = (await state()).scopes.user.value
    assert.deepEqual(user.permissions.allow, ['Bash(git status)'])
    assert.deepEqual(user.permissions.ask, ['WebFetch'])
    assert.equal(user.env.EXAMPLE, 'yes')
    assert.equal(user.custom.keep, 2)
  })

  await stepRun('保存方案与方案管理', async () => {
    await evaluate(`window.__t.click('保存方案')`)
    await waitFor(`!!document.querySelector('dialog[open] input[placeholder="例如 日常开发"]')`, '保存方案弹窗')
    await evaluate(`window.__t.setInput('dialog[open] input[placeholder="例如 日常开发"]', 'E2E 方案')`)
    await evaluate(`window.__t.click('保存', 'dialog[open] button')`)
    await waitFor(`(JSON.parse(localStorage.getItem('ccct-e2e-state-v1')).profiles || []).some(p => p.name === 'E2E 方案')`, '方案已保存')
    await evaluate(`window.__t.clickSelector('button[aria-label="方案管理"]')`)
    await waitFor(`!!document.querySelector('dialog[open]') && document.querySelector('dialog[open]').innerText.includes('E2E 方案')`, '方案管理列表')
    await evaluate(`window.__t.clickSelector('dialog[open] button[aria-label="关闭"]')`)
    await waitFor(`!document.querySelector('dialog[open]')`, '关闭方案管理')
  })

  await stepRun('切换项目作用域并确认后应用', async () => {
    await evaluate(`window.__t.clickSelector('button[aria-label="切换作用域"]')`)
    await waitFor(`!!document.querySelector('.scopeList')`, '作用域菜单')
    await evaluate(`window.__t.click('项目级配置', '.scopeList button')`)
    await waitFor(`!!document.querySelector('select[aria-label="默认模型"]')`, '项目作用域常用设置')
    await evaluate(`window.__t.setSelect('select[aria-label="默认模型"]', 'haiku')`)
    await evaluate(`window.__t.click('应用配置')`)
    await waitFor(`!!document.querySelector('dialog[open]') && document.querySelector('dialog[open]').innerText.includes('确认应用配置')`, '项目应用确认')
    await evaluate(`window.__t.click('确认应用', 'dialog[open] button')`)
    await waitFor(`JSON.parse(localStorage.getItem('ccct-e2e-state-v1')).scopes.project.value.model === 'haiku'`, '项目写入')
    assert.equal((await state()).scopes.user.value.model, undefined)
    await evaluate(`window.__t.clickSelector('button[aria-label="切换作用域"]')`)
    await waitFor(`!!document.querySelector('.scopeList')`, '作用域菜单')
    await evaluate(`window.__t.click('用户级配置', '.scopeList button')`)
    await waitFor(`!!document.querySelector('select[aria-label="默认模型"]')`, '用户作用域')
  })

  await stepRun('备份记录列表与外部链接拦截', async () => {
    await evaluate(`window.__t.click('备份记录')`)
    await waitFor(`!!document.querySelector('dialog[open]') && document.querySelector('dialog[open]').innerText.includes('备份记录')`, '备份记录弹窗')
    assert.ok((await evaluate(`document.querySelectorAll('dialog[open] .listRow').length`)) >= 2)
    await evaluate(`window.__t.clickSelector('dialog[open] button[aria-label="关闭"]')`)
    await waitFor(`!document.querySelector('dialog[open]')`, '关闭备份记录')
    await evaluate(`document.querySelector('a[href^="https://code.claude.com"]').click()`)
    await waitFor(`!!localStorage.getItem('ccct-e2e-external')`, '外部链接调用')
    assert.match(await evaluate(`localStorage.getItem('ccct-e2e-external')`), /^https:\/\/code\.claude\.com\//)
  })

  await stepRun('命令面板：搜索参考内容与设置并跳转', async () => {
    await evaluate(`window.__t.clickSelector('.quickFind')`)
    await waitFor(`!!document.querySelector('dialog[open] .find-box input')`, '搜索面板')
    await evaluate(`window.__t.setInput('dialog[open] .find-box input', 'ANTHROPIC_API_KEY')`)
    await waitFor(`document.querySelectorAll('dialog[open] .results button').length > 0`, '变量搜索结果')
    assert.match(await evaluate(`document.querySelector('dialog[open] .results button').innerText`), /ANTHROPIC_API_KEY/)
    await evaluate(`(() => { const el = document.querySelector('dialog[open] .find-box input'); el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })()`)
    await waitFor(`!document.querySelector('dialog[open]') && document.querySelector('.guideTabs [aria-pressed="true"]')?.textContent === '环境变量'`, '跳到环境变量分页')
    assert.equal(await evaluate(`document.querySelector('.guideSearch input')?.value`), 'ANTHROPIC_API_KEY')

    await evaluate(`window.__t.click('参考中心')`)
    await waitFor(`document.querySelector('.guideTabs [aria-pressed="true"]')?.textContent === '文档目录'`, '侧栏回到默认参考分页')

    await evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }))`)
    await waitFor(`!!document.querySelector('dialog[open] .find-box input')`, 'Ctrl+K 打开')
    await evaluate(`window.__t.setInput('dialog[open] .find-box input', 'ANTHROPIC_API_KEY')`)
    await waitFor(`document.querySelectorAll('dialog[open] .results button').length > 0`, '重复搜索结果')
    await evaluate(`(() => { const el = document.querySelector('dialog[open] .find-box input'); el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })()`)
    await waitFor(`document.querySelector('.guideTabs [aria-pressed="true"]')?.textContent === '环境变量'`, '重复搜索重新应用分页')
    assert.equal(await evaluate(`document.querySelector('.guideSearch input')?.value`), 'ANTHROPIC_API_KEY')

    await evaluate(`window.__t.click('文档目录', '.guideTabs button')`)
    await waitFor(`document.querySelector('.guideTabs [aria-pressed="true"]')?.textContent === '文档目录'`, '切到文档目录')
    await evaluate(`window.__t.click('环境变量', '.guideTabs button')`)
    await waitFor(`document.querySelector('.guideTabs [aria-pressed="true"]')?.textContent === '环境变量'`, '切回环境变量分页')
    assert.equal(await evaluate(`document.querySelector('.guideSearch input')?.value`), '')

    await evaluate(`window.__t.clickSelector('.quickFind')`)
    await waitFor(`!!document.querySelector('dialog[open] .find-box input')`, '搜索面板')
    await evaluate(`window.__t.setInput('dialog[open] .find-box input', 'cleanupPeriodDays')`)
    await waitFor(`document.querySelectorAll('dialog[open] .results button').length > 0`, '设置搜索结果')
    await evaluate(`(() => { const el = document.querySelector('dialog[open] .find-box input'); el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })()`)
    await waitFor(`document.querySelector('.pageTitle h1')?.textContent === '搜索结果'`, '跳到全部设置并过滤')
    assert.match(await evaluate(`document.body.innerText`), /cleanupPeriodDays/)
    await evaluate(`window.__t.clickSelector('.byline .textBtn')`)
    await waitFor(`document.querySelector('.pageTitle h1')?.textContent !== '搜索结果'`, '清除搜索')
  })

  await stepRun('明暗主题切换与持久化', async () => {
    assert.equal(await evaluate(`document.documentElement.dataset.theme`), 'light')
    await evaluate(`window.__t.clickSelector('button[aria-label="深色模式"]')`)
    await waitFor(`document.documentElement.dataset.theme === 'dark'`, '切到暗色')
    assert.equal(await evaluate(`localStorage.getItem('theme')`), 'dark')
    await waitFor(`!!document.querySelector('button[aria-label="浅色模式"]')`, '主题按钮图标切换')
    await reload()
    await waitFor(`!!document.querySelector('.top') && document.documentElement.dataset.theme === 'dark'`, '重载后保持暗色')
    await evaluate(`window.__t.clickSelector('button[aria-label="浅色模式"]')`)
    await waitFor(`document.documentElement.dataset.theme === 'light'`, '切回浅色')
    assert.equal(await evaluate(`localStorage.getItem('theme')`), 'light')
    await evaluate(`localStorage.setItem('theme', 'bogus')`)
    await reload()
    await waitFor(`!!document.querySelector('.top') && document.documentElement.dataset.theme === 'light'`, '非法主题值回落浅色')
    await waitFor(`localStorage.getItem('theme') === 'light'`, '非法值已重置')
  })

  await stepRun('底部配置目录检测与弹窗', async () => {
    await waitFor(`document.querySelector('.configSwitch')?.innerText.includes('~/.claude')`, '检测按钮路径')
    await evaluate(`window.__t.clickSelector('.configSwitch')`)
    await waitFor(`!!document.querySelector('dialog[open]') && document.querySelector('dialog[open]').innerText.includes('用户配置目录')`, '配置目录弹窗')
    const text = await evaluate(`document.querySelector('dialog[open]').innerText`)
    for (const part of ['配置目录', '用户配置目录', '/home/demo/.claude', '当前项目目录', '/home/demo/work', '数据目录', '/home/demo/.ccct']) {
      assert.ok(text.includes(part), part)
    }
    await evaluate(`window.__t.clickSelector('dialog[open] button[aria-label="关闭"]')`)
    await waitFor(`!document.querySelector('dialog[open]')`, '关闭配置目录弹窗')
  })

  await stepRun('侧栏分组、视觉规格与暗色变量', async () => {
    const labels = await evaluate(`[...document.querySelectorAll('aside nav h3')].map((el) => el.textContent)`)
    assert.deepEqual(labels, ['基础配置', '能力扩展', '个性化', '账户与系统', '工具与参考'])
    assert.equal(await evaluate(`document.querySelector('.quickFind kbd')?.textContent`), 'Ctrl K')
    assert.equal(await evaluate(`Math.round(document.querySelector('aside').getBoundingClientRect().width)`), 236)
    assert.equal(await evaluate(`Math.round(document.querySelector('.brand').getBoundingClientRect().height)`), 69)
    assert.equal(
      await evaluate(`getComputedStyle(document.documentElement).getPropertyValue('--nav').trim()`),
      '#fcfbf9',
    )
    assert.equal(await evaluate(`document.querySelectorAll('aside nav .navItem').length`), 29)
    assert.equal(await evaluate(`document.querySelector('aside nav').firstElementChild?.className`), 'navTop')
    assert.equal(await evaluate(`document.querySelectorAll('aside nav .navTop .navItem').length`), 1)
    assert.equal(await evaluate(`document.querySelector('aside nav .navTop .navItem')?.textContent`), '概览')
    const headingMargin = await evaluate(`(() => {
      const top = getComputedStyle(document.querySelector('aside nav h3')).marginTop
      let expected = '21px'
      if (matchMedia('(min-height: 950px)').matches) expected = '24px'
      else if (matchMedia('(max-height: 800px)').matches) expected = '12px'
      else if (matchMedia('(max-height: 865px)').matches) expected = '16px'
      return { top, expected }
    })()`)
    assert.equal(headingMargin.top, headingMargin.expected)
    await evaluate(`window.__t.clickSelector('button[aria-label="深色模式"]')`)
    await waitFor(`document.documentElement.dataset.theme === 'dark'`, '切到暗色')
    assert.equal(
      await evaluate(`getComputedStyle(document.documentElement).getPropertyValue('--nav').trim()`),
      '#21201e',
    )
    await evaluate(`window.__t.clickSelector('button[aria-label="浅色模式"]')`)
    await waitFor(`document.documentElement.dataset.theme === 'light'`, '切回浅色')
  })

  await stepRun('页面无脚本错误', async () => {
    const pageErrors = await evaluate(`window.__ccctErrors`)
    assert.deepEqual(pageErrors, [])
    assert.deepEqual(consoleErrors, [])
    assert.deepEqual(pendingDialogs, [])
    await shot('final')
  })

  console.log(`\nUI 流程测试通过（${step} 步）`)
} catch (error) {
  if (shotsDir) await shot('failure').catch(() => {})
  console.error(error)
  process.exitCode = 1
} finally {
  ws.close()
  child.kill()
  server.close()
  await new Promise((resolve) => {
    if (child.exitCode !== null) return resolve()
    child.once('exit', resolve)
    setTimeout(resolve, 2000)
  })
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      fs.rmSync(profile, { recursive: true, force: true })
      break
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
  }
}
