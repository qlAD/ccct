import guide from '../data/guide.json' with { type: 'json' }
import { envVars } from '../shared/catalog.mjs'

export const guideData = guide

export const tabs = [
  ['docs', '文档目录'],
  ['builder', '命令生成器'],
  ['commands', '会话命令'],
  ['cli', '终端命令'],
  ['flags', 'CLI 参数'],
  ['events', 'Hook 事件'],
  ['env', '环境变量'],
]

export const tips = {
  docs: '按主题浏览，点击标题打开官方文档。',
  commands: '在 Claude Code 会话的输入框中使用。复制后补充所需参数，可用命令以 /help 为准。',
  cli: '在终端中使用。请先替换示例中的文件名、会话 ID 和服务名。',
  flags: '启动 Claude Code 时添加。先运行 claude --help 确认你的版本支持该参数。',
  events: '在 Hooks 中选择事件，设置触发条件和要执行的操作。点击标题查看事件数据格式。',
  env: '点击标题查看变量含义和使用限制。部分变量只能在启动 Claude Code 前设置。',
}

const docsOrder = [
  'quickstart',
  'overview',
  'setup',
  'common-workflows',
  'best-practices',
  'settings',
  'settings-reference',
  'settings-example',
  'permissions',
  'model-config',
  'memory',
  'cli-reference',
]

function priority(name) {
  const index = docsOrder.indexOf(name)
  return index === -1 ? docsOrder.length : index
}

export function sortedDocs() {
  return [...guide.docs].sort((a, b) => priority(a.name) - priority(b.name))
}

export function envGroup(name) {
  for (const [pattern, label] of [
    [/OTEL_|TELEMETRY|TRACING|REPORTING/, '遥测与隐私'],
    [/VERTEX|BEDROCK|AWS|FOUNDRY|GOOGLE|CLOUD_ML/, '云服务'],
    [/ANTHROPIC|MODEL|EFFORT|THINKING|TOKENS/, '模型与 API'],
    [/MCP|PLUGIN|SKILL|HOOK|AGENT/, '扩展与智能体'],
    [/HTTP|NETWORK|PROXY|TLS|SSL|SOCKET/, '网络'],
    [/PERMISSION|SANDBOX|DANGEROUS/, '权限与沙箱'],
    [/TERM|COLOR|TUI|CLAUDE_AX|VIM/, '界面与终端'],
  ]) {
    if (pattern.test(name)) return label
  }
  return '其他'
}

export function envEntries() {
  return envVars.map((item) => ({
    name: item.key,
    title: item.key,
    description: item.description,
    url: item.url,
    group: envGroup(item.key),
    readOnly: !!item.deprecated,
  }))
}

export function listForTab(tab) {
  if (tab === 'docs') return sortedDocs()
  if (tab === 'env') return envEntries()
  return guide[tab] || []
}

export function groupsOf(list) {
  return [...new Set(list.map((item) => item.group).filter(Boolean))]
}

export function filterEntries(list, query, group) {
  const q = query.trim().toLowerCase()
  const terms = q.split(/\s+/).filter(Boolean)
  const results = list.filter((item) => {
    if (group && group !== item.group) return false
    if (!terms.length) return true
    const text = [
      item.name,
      item.title,
      item.description,
      item.syntax,
      item.example,
      item.group,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
    return terms.every((term) => text.includes(term))
  })
  if (q) {
    const score = (item) => {
      const name = (item.name || '').toLowerCase()
      const title = (item.title || '').toLowerCase()
      if (name === q || title === q) return 0
      if ((name + ' ' + title).includes(q)) return 1
      return 2
    }
    results.sort((a, b) => score(a) - score(b))
  }
  return results
}

export function isDangerous(item) {
  return /dangerously|^claude (auto-mode reset|rm |purge |daemon stop )/.test(item.name || '')
}

export const recipes = [
  {
    title: '首次启动',
    page: 'quickstart',
    steps: [
      ['确认已安装 Claude Code 并查看版本号。', '终端', 'claude --version'],
      ['在你信任的项目目录下启动 Claude Code，按照提示登录并检查访问权限。', '终端', 'claude'],
      ['在会话里确认模型、账号和配置来源，开始提问。', '会话', '/status'],
    ],
  },
  {
    title: '熟悉项目',
    page: 'memory',
    steps: [
      ['在项目目录启动计划模式，先了解代码结构。', '终端', 'claude --permission-mode plan'],
      ['请 Claude 找到关键文件，核对它列出的路径。', '会话', '请说明项目入口、目录结构和测试命令，标明依据，不要修改文件。'],
      ['确认要保存项目指引后，切回常规模式，生成并审阅 CLAUDE.md。', '会话', '/init'],
      ['检查项目指引和个人记忆，避免写入密钥。', '会话', '/memory'],
    ],
  },
  {
    title: '管理上下文',
    page: 'context-window',
    steps: [
      ['在已有会话中查看各类内容占用的上下文。', '会话', '/context'],
      ['对话较长时可以压缩。先把重要信息记录下来，摘要有可能省略细节。', '会话', '/compact 保留已确认的决定、关键路径和待办事项'],
      ['下次回到项目目录，可从会话列表中选择要继续的对话。', '终端', 'claude --resume'],
    ],
  },
  {
    title: '连接 MCP',
    page: 'mcp',
    steps: [
      ['先在「MCP 服务」页面配置可信的服务并应用。检查服务地址、启动命令和凭据。'],
      ['在这个项目里重新启动 Claude Code，确认需要启用的服务。', '终端', 'claude'],
      ['检查连接状态，按需登录或重新连接。', '会话', '/mcp'],
      ['确认相关工具的允许、询问和拒绝规则。', '会话', '/permissions'],
    ],
  },
  {
    title: '配置排错',
    page: 'debug-your-config',
    steps: [
      ['检查 Setting sources，确认已加载预期的用户、项目或本地配置。组织策略通常优先。', '会话', '/status'],
      ['在项目目录检查安装状况和配置文件错误。', '终端', 'claude doctor'],
      ['仍有问题时，临时关闭自定义扩展，比较两次启动的表现。部分托管配置仍然生效。', '终端', 'claude --safe-mode'],
    ],
  },
]

export const builderDefaults = {
  prompt: '',
  model: '',
  effort: '',
  permission: '',
  session: '',
  output: '',
  turns: '',
  budget: '',
}

export const builderPresets = [
  [
    '理解项目',
    { permission: 'plan', prompt: '请解释这个项目的架构，标出核心模块和调用关系。' },
  ],
  [
    '规划重构',
    { permission: 'plan', effort: 'high', prompt: '分析当前模块的重复逻辑，分步骤提出重构建议和测试计划。' },
  ],
  ['生成摘要', { output: 'json', turns: '6', prompt: '请阅读 README 并总结安装条件、启动命令和常见问题。' }],
]

export function makeLaunchCommand(o, shell = 'Bash') {
  const prompt = (o.prompt || '').trim()
  if (o.output && !prompt) return { command: '', error: '单次输出需要填写提示词。' }
  if (/^[!-]|[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(prompt))
    return { command: '', error: '请使用单行普通文本，不要以 ! 或 - 开头。' }
  const parts = ['claude']
  if (o.session) parts.push('--continue')
  if (o.model) parts.push('--model', o.model)
  if (o.effort) parts.push('--effort', o.effort)
  if (o.permission) parts.push('--permission-mode', o.permission)
  if (o.output) {
    parts.push('-p')
    if (o.output !== 'text') parts.push('--output-format', o.output)
    if (o.output === 'stream-json') parts.push('--verbose')
    if (o.turns) {
      if (!/^[1-9]\d*$/.test(o.turns) || !Number.isSafeInteger(Number(o.turns)))
        return { command: '', error: '最大轮次需要填写正整数。' }
      parts.push('--max-turns', o.turns)
    }
    if (o.budget) {
      if (!/^\d+(\.\d+)?$/.test(o.budget) || !Number.isFinite(Number(o.budget)) || Number(o.budget) <= 0)
        return { command: '', error: '预算需要填写大于零的金额，例如 0.50。' }
      parts.push('--max-budget-usd', o.budget)
    }
  }
  if (prompt) {
    const quote =
      shell === 'PowerShell'
        ? "'" + prompt.replaceAll("'", "''") + "'"
        : "'" + prompt.replaceAll("'", "'\\''") + "'"
    parts.push('--', quote)
  }
  return { command: parts.join(' ') }
}
