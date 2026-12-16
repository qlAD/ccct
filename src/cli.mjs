export const descriptions = {
  'add-dir': '允许访问的额外目录',
  advisor: '启用顾问模型',
  agent: '为当前会话指定智能体',
  agents: '通过 JSON 定义子智能体',
  'allow-account-switch': '允许切换账号后恢复会话',
  'allow-dangerously-skip-permissions': '添加跳过权限检查的模式选项',
  allowedTools: '预先允许指定工具规则',
  'append-subagent-system-prompt': '追加子智能体提示词',
  'append-subagent-system-prompt-file': '从文件追加子智能体提示词',
  'append-system-prompt': '追加系统提示词',
  'append-system-prompt-file': '从文件追加系统提示词',
  autocompact: '自动压缩窗口大小',
  'ax-screen-reader': '屏幕阅读器模式',
  bare: '最小化加载自定义内容',
  betas: '请求测试版 API 功能',
  bg: '启动后台会话',
  channels: '启用指定的 MCP 消息通道',
  chrome: '启用 Chrome 集成',
  cloud: '创建或连接云端会话',
  continue: '继续最近的会话',
  'correlation-id': '关联自托管任务 ID',
  'dangerously-load-development-channels': '加载开发中的消息通道',
  'dangerously-skip-permissions': '跳过权限提示，风险较高',
  debug: '启用调试日志',
  'debug-file': '指定调试日志文件',
  desktop: '在桌面应用中打开当前目录',
  'disable-slash-commands': '禁用技能和命令',
  disallowedTools: '禁止指定工具规则',
  effort: '本次会话的推理强度',
  'enable-auto-mode': '已移除，请改用 --permission-mode auto',
  environment: '指定自托管环境',
  'exclude-dynamic-system-prompt-sections': '将用户上下文移出系统提示词',
  exec: '在后台作业中运行命令',
  'fallback-model': '主模型过载时使用的备选模型',
  'fork-session': '从原会话创建分支',
  'forward-subagent-text': '在输出流中包含子智能体文本',
  'from-pr': '查找关联拉取请求的会话',
  ide: '启动时连接 IDE',
  init: '运行初始化钩子',
  'init-only': '仅执行初始化和会话开始钩子',
  'include-hook-events': '输出钩子事件',
  'include-partial-messages': '输出流式消息片段',
  'input-format': '非交互模式输入格式',
  'json-schema': '指定结构化响应的 JSON Schema',
  maintenance: '运行维护钩子',
  'max-budget-usd': '本次任务预算上限（美元）',
  'max-turns': '最大执行轮数',
  'mcp-config': '指定 MCP 配置文件或 JSON',
  metadata: '传递任务元数据',
  model: '选择会话模型',
  name: '给会话命名',
  'no-chrome': '禁用 Chrome 集成',
  'no-session-persistence': '不保存会话记录',
  'output-format': '非交互模式输出格式',
  'permission-mode': '初始权限模式',
  'permission-prompt-tool': '使用 MCP 工具处理授权',
  'permission-prompts': '选择授权提示的处理方',
  'plugin-dir': '加载本地插件目录或压缩包',
  'plugin-url': '从网址临时加载插件',
  print: '非交互式输出',
  'prompt-suggestions': '输出下一步提示建议',
  ref: '指定云端检出的分支',
  remote: '已弃用，请使用 --cloud',
  'remote-control': '启用远程控制',
  'remote-control-session-name-prefix': '远程会话名称前缀',
  'replay-user-messages': '在输出中回显用户消息',
  restricted: '受限评估模式',
  resume: '恢复指定会话',
  'safe-mode': '停用自定义内容以排查错误',
  'session-id': '指定会话 UUID',
  'setting-sources': '选择配置来源，用逗号分隔',
  settings: '临时覆盖设置，接受文件路径或 JSON',
  'strict-mcp-config': '仅加载命令行指定的 MCP 配置',
  'system-prompt': '替换系统提示词',
  'system-prompt-file': '从文件替换系统提示词',
  'system-prompt-snapshot': '控制系统提示词快照',
  teleport: '在本机接续云端会话',
  'teammate-mode': '团队成员显示模式',
  tmux: '为工作树创建 tmux 会话',
  tools: '限制内置工具，空字符串禁用所有工具',
  verbose: '输出详细日志',
  version: '打印版本号',
  worktree: '在独立的 Git 工作树中启动',
}
export const flagsWithArgs = new Set(
  'add-dir advisor agent agents allowedTools append-subagent-system-prompt append-subagent-system-prompt-file append-system-prompt append-system-prompt-file autocompact betas channels correlation-id dangerously-load-development-channels debug-file disallowedTools effort environment exec fallback-model input-format json-schema max-budget-usd max-turns mcp-config metadata model name output-format permission-mode permission-prompt-tool permission-prompts plugin-dir plugin-url ref remote-control-session-name-prefix session-id setting-sources settings system-prompt system-prompt-file system-prompt-snapshot teammate-mode tools'
    .split(' ')
    .map((v) => '--' + v),
)
export const optional = [
  '--bg',
  '--cloud',
  '--debug',
  '--from-pr',
  '--remote',
  '--remote-control',
  '--resume',
  '--teleport',
  '--worktree',
]
export function buildCommand(flags, shell) {
  const quote = (text) => "'" + text.replaceAll("'", shell === 'PowerShell' ? "''" : "'\\''") + "'"
  const cmd = [
    'claude',
    ...flags.map(([name, value]) => name + (value || flagsWithArgs.has(name) ? ' ' + quote(value) : '')),
  ].join(' ')
  const messages = []
  const set = new Map(flags)
  const has = (name) => set.has('--' + name)
  const check = (key, predicate, why) => {
    if (has(key) && !predicate(set.get('--' + key))) messages.push('--' + key + ' ' + why)
  }
  if (flags.some(([name, value]) => flagsWithArgs.has(name) && name !== '--tools' && !value.trim()))
    messages.push('请补全参数值。')
  for (const [name, value] of flags) {
    if (/[\r\n\0]/.test(value)) messages.push('命令行值应为单行。')
    if (shell === 'PowerShell' && /[\u2018-\u201b]/.test(value))
      messages.push('PowerShell 参数不能包含弯单引号，请使用普通单引号。')
  }
  check('max-budget-usd', (s) => Number.isFinite(Number(s)) && Number(s) > 0, '需要正数金额。')
  check('max-turns', (s) => /^[1-9]\d*$/.test(s), '需要正整数。')
  check('input-format', (s) => ['text', 'stream-json'].includes(s), '应为 text 或 stream-json。')
  check(
    'output-format',
    (s) => ['text', 'json', 'stream-json'].includes(s),
    '应为 text、json 或 stream-json。',
  )
  check(
    'setting-sources',
    (s) => s.split(',').every((t) => ['user', 'project', 'local'].includes(t)),
    '仅允许 user、project 和 local。',
  )
  if (has('chrome') && has('no-chrome')) messages.push('Chrome 集成不能同时启用和禁用。')
  if (has('tmux') && !has('worktree')) messages.push('--tmux 需要 --worktree。')
  if (has('enable-auto-mode')) messages.push(descriptions['enable-auto-mode'])
  if (
    !has('print') &&
    [
      'max-turns',
      'max-budget-usd',
      'output-format',
      'input-format',
      'no-session-persistence',
      'include-partial-messages',
    ].some(has)
  )
    messages.push('所选参数需要非交互模式，请添加 --print。')
  if (has('include-partial-messages') && set.get('--output-format') !== 'stream-json')
    messages.push('消息片段需要 --output-format stream-json。')
  return { cmd, messages }
}
