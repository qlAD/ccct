// Documentation and client-side validation for extension files managed by the
// 扩展文件 page. Rules mirror src-tauri/src/validation/extensions.rs.
const instructionTemplate = `# 项目约定

## 开始之前
- 阅读 README 和相关测试，先确认现有行为。
- 修改公共接口前，列出受影响的调用方。

## 完成之后
- 运行与改动相关的测试，报告结果和未验证的部分。
- 说明变更涉及的文件及原因。
`
const json = (value) => JSON.stringify(value, null, 2) + '\n'

export const extensionKinds = {
  skills: {
    title: '技能',
    bases: ['user', 'project'],
    example: 'summarize-changes',
    hint: '把常用步骤保存成技能。在 Claude Code 中输入 /技能名 调用，也可由 Claude 根据描述自动选择。',
    docs: 'skills',
    folder: 'skills',
    template: () =>
      `---\ndescription: 用户需要了解本次修改或准备提交时，整理当前改动、风险与验证情况。\n---\n\n读取当前仓库的变更，只做分析，不修改文件。\n\n1. 按功能概括修改内容，每条附上相关文件。\n2. 指出潜在的兼容性问题和未覆盖的边界条件。\n3. 给出一行建议的提交标题。\n`,
  },
  commands: {
    title: '自定义命令',
    bases: ['user', 'project'],
    example: 'explain',
    hint: '单文件命令仍然可用，如 /explain src/main.ts。需要配套脚本或其他文件时可改用技能。',
    docs: 'skills',
    folder: 'commands',
    suffix: '.md',
    template: () =>
      '---\ndescription: 解释指定代码的执行过程\n---\n\n阅读 $ARGUMENTS，用中文说明入口、数据流和异常分支，并列出相关文件。\n',
  },
  agents: {
    title: '子代理',
    bases: ['user', 'project'],
    example: 'code-reviewer',
    hint: 'description 决定何时委派任务。用 tools 限制工具范围，用 model 指定模型。运行 /agents 查看子代理。',
    docs: 'sub-agents',
    folder: 'agents',
    suffix: '.md',
    template: (name) =>
      `---\nname: "${name || 'code-reviewer'}"\ndescription: 完成代码修改后检查正确性和可维护性\ntools: Read, Grep, Glob\nmodel: inherit\n---\n\n阅读相关代码和测试，按严重程度列出问题。\n每条包含文件位置、触发条件和修复建议。没有发现问题时，说明仍需验证的部分。\n`,
  },
  rules: {
    title: '路径规则',
    bases: ['user', 'project'],
    example: 'api',
    hint: '用 paths 指定匹配的文件，Claude 处理这些文件时才加载规则。移除文件头可让规则始终生效。',
    docs: 'memory#path-specific-rules',
    folder: 'rules',
    suffix: '.md',
    template: () =>
      '---\npaths:\n  - "src/api/**/*.ts"\n---\n\n# 接口开发\n- 先校验输入，再处理业务逻辑。\n- 为成功和失败场景分别编写测试。\n',
  },
  workflows: {
    title: '动态工作流',
    bases: ['user', 'project'],
    example: 'review-changes',
    hint: '在 /config 中启用动态工作流。保存后运行 /reload-skills 并用 /名称 调用。执行前请检查脚本和用量。',
    docs: 'workflows',
    folder: 'workflows',
    suffix: '.js',
    template: (name) =>
      `export const meta = {\n  name: '${name || 'review-changes'}',\n  description: '从测试与文档两个角度复查本次修改',\n}\n\nconst reviews = await pipeline(['测试', '文档'], topic =>\n  agent('只读检查本次改动，列出需要补充或同步的' + topic, { label: topic })\n)\n\nreturn reviews.filter(Boolean)\n`,
  },
  outputStyles: {
    title: '输出风格',
    bases: ['user', 'project'],
    example: 'concise-zh',
    hint: '重启 Claude Code 后使用 /output-style 选择。保留 keep-coding-instructions 可继续沿用内置编程指令。',
    docs: 'output-styles',
    folder: 'output-styles',
    suffix: '.md',
    template: (name) =>
      `---\nname: "${name || 'concise-zh'}"\ndescription: 简明的中文开发报告\nkeep-coding-instructions: true\n---\n\n先给出结果，再说明修改和验证情况。代码、路径和命令保留原文。\n`,
  },
  themes: {
    title: '终端主题',
    bases: ['user'],
    example: 'sunset',
    hint: '选择 base 基础配色，用 overrides 覆盖指定颜色。保存后使用 /theme 选择。首次创建目录后请重启 Claude Code。',
    docs: 'terminal-config#create-a-custom-theme',
    folder: 'themes',
    suffix: '.json',
    template: (name) =>
      json({
        name: name || 'sunset',
        base: 'dark',
        overrides: { claude: '#e98764', success: '#82c880', error: '#ef7976' },
      }),
  },
  projectExtra: {
    title: '项目补充文件',
    bases: ['project'],
    hint: '编辑项目根目录和 .claude 目录中的 AGENTS.md，以及工作树复制清单 .worktreeinclude。',
    docs: 'memory#agents-md',
    fixed: [
      {
        path: 'AGENTS.md',
        kind: 'agentsMd',
        hint: 'Claude Code v2.1.277 起支持。默认仅在当前目录及上级没有项目或本地 CLAUDE 说明文件时读取。',
        docs: 'memory#agents-md',
        template: () => instructionTemplate,
      },
      {
        path: '.claude/AGENTS.md',
        kind: 'agentsMd',
        hint: 'Claude Code v2.1.277 起支持。默认仅在当前目录及上级没有项目或本地 CLAUDE 说明文件时读取。',
        docs: 'memory#agents-md',
        template: () => instructionTemplate,
      },
      {
        path: '.worktreeinclude',
        kind: 'worktreeInclude',
        hint: '按 .gitignore 语法列出创建工作树时需要一并复制的已忽略文件。只包含确有需要的内容。',
        docs: 'worktrees',
        template: () => '# 本地开发使用的测试数据\nfixtures/local/*.json\n',
      },
    ],
  },
}

export const extensionOrder = Object.keys(extensionKinds)

export function fixedInfo(path) {
  return extensionKinds.projectExtra.fixed.find((item) => item.path === path)
}

export function validationKind(kind, path) {
  if (kind !== 'projectExtra') return kind
  return fixedInfo(path)?.kind || 'agentsMd'
}

export function pathFor(base, kind, name) {
  if (kind === 'projectExtra') return name
  const prefix = base === 'project' ? '.claude/' : ''
  if (kind === 'skills') return `${prefix}skills/${name}/SKILL.md`
  return `${prefix}${extensionKinds[kind].folder}/${name}${extensionKinds[kind].suffix}`
}

export function templateFor(kind, name, path) {
  if (kind === 'projectExtra') {
    const info = fixedInfo(path)
    return info ? info.template() : ''
  }
  return extensionKinds[kind].template(name)
}

const validNameRe = /^[\p{L}\p{N}_-][\p{L}\p{N}_.-]{0,63}$/u
const deviceRe = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i

export function validName(name) {
  return validNameRe.test(name) && !name.endsWith('.') && !deviceRe.test(name)
}

export function nameIssue(base, kind, name, existingPaths = []) {
  if (!validName(name))
    return '请输入 1 至 64 个字符，可用字母、数字、下划线、连字符及中间的点。'
  if (kind === 'agents' && name.startsWith('-')) return '子代理名称不能以 - 开头'
  const lower = name.toLowerCase()
  if (
    (kind === 'skills' && (lower === 'synced' || lower === 'anthropic-skills')) ||
    (['commands', 'workflows'].includes(kind) && lower === 'anthropic-skills')
  )
    return '这是保留名称，请选择其他名称。'
  if (existingPaths.includes(pathFor(base, kind, name))) return '同名文件已存在，请选择其他名称。'
  return ''
}

const themeBases = ['dark', 'light', 'dark-daltonized', 'light-daltonized', 'dark-ansi', 'light-ansi']
const isMap = (value) => !!value && typeof value === 'object' && !Array.isArray(value)
const delimiter = (line) => line.replace(/[ \t]+$/, '') === '---'

function scalarValue(rest) {
  if (rest.startsWith('"') || rest.startsWith("'")) {
    const quote = rest[0]
    const close = rest.indexOf(quote, 1)
    return close === -1 ? rest.slice(1) : rest.slice(1, close)
  }
  return rest.replace(/\s+#.*$/, '').trim()
}

function parseFrontmatter(content) {
  const lines = content.split('\n').map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line))
  if (!lines.length || !delimiter(lines[0])) return { has: false, issues: [], data: new Map() }
  let end = -1
  for (let i = 1; i < lines.length; i++)
    if (delimiter(lines[i])) {
      end = i
      break
    }
  if (end === -1)
    return { has: true, issues: ['请以单独一行 --- 结束 YAML 文件头'], data: new Map() }
  const issues = []
  const data = new Map()
  let current = ''
  let blockKey = ''
  let blockLines = []
  const flush = () => {
    if (!blockKey) return
    data.set(blockKey, blockLines.join(' ').trim())
    blockKey = ''
    blockLines = []
  }
  for (let i = 1; i < end; i++) {
    const line = lines[i]
    const spaces = line.match(/^ */)[0].length
    if (line[spaces] === '\t') {
      issues.push('YAML 文件头不能使用 Tab 缩进')
      continue
    }
    const trim = line.trim()
    if (!trim || trim.startsWith('#')) continue
    if (spaces === 0) {
      const colon = line.indexOf(':')
      const key = colon > 0 ? line.slice(0, colon).trim() : ''
      if (!key || /\s/.test(key) || key.startsWith('-')) {
        issues.push('YAML 文件头应使用键值对')
        continue
      }
      flush()
      current = key
      const rest = line.slice(colon + 1).trim()
      if (rest.startsWith('|') || rest.startsWith('>')) {
        blockKey = key
        blockLines = []
        data.set(key, '')
      } else data.set(key, scalarValue(rest))
      continue
    }
    if (!current) {
      issues.push('YAML 文件头应使用键值对')
      continue
    }
    if (blockKey === current) {
      blockLines.push(trim)
      data.set(blockKey, blockLines.join(' ').trim())
    }
  }
  flush()
  return { has: true, issues, data }
}

export function validateExtension(kind, content) {
  const issues = []
  const error = (message) => issues.push({ level: 'error', path: 'content', message })
  if (content.includes('\0')) {
    error('文件包含空字符，无法写入。')
    return issues
  }
  if (!content.trim()) {
    error('文件内容为空')
    return issues
  }
  if (new TextEncoder().encode(content).length > 2 * 1024 * 1024) {
    error('文件超过 2 MiB')
    return issues
  }
  if (kind === 'themes') {
    let data
    try {
      data = JSON.parse(content.replace(/^\uFEFF/, ''))
    } catch {
      error('JSON 格式错误')
      return issues
    }
    if (!isMap(data)) {
      error('JSON 顶层应为对象')
      return issues
    }
    if (data.base !== undefined && !(typeof data.base === 'string' && themeBases.includes(data.base)))
      error('请检查 base 基础主题名称')
    if (
      data.overrides !== undefined &&
      !(isMap(data.overrides) && Object.values(data.overrides).every((v) => typeof v === 'string'))
    )
      error('overrides 需要颜色名称与颜色值的键值对')
  } else if (kind === 'workflows') {
    if (!/^\s*export\s+const\s+meta\s*=\s*\{/.test(content))
      error('请在开头声明 export const meta，包含 name 和 description')
  } else if (['skills', 'commands', 'agents', 'rules', 'outputStyles'].includes(kind)) {
    const parsed = parseFrontmatter(content)
    if (kind === 'agents' && !parsed.has) {
      error('子代理需要以 --- 开始的 YAML 文件头')
      return issues
    }
    for (const message of parsed.issues) error(message)
    if (kind === 'agents' && parsed.has && !parsed.issues.length) {
      const name = (parsed.data.get('name') || '').trim()
      if (!name || name.startsWith('-') || name.includes(':') || name.length > 256)
        error('请填写 name，不能以 - 开头、包含冒号或超过 256 字符')
      const description = (parsed.data.get('description') || '').trim()
      if (!description) error('请在文件头填写 description，说明何时调用这个子代理')
    }
  } else if (kind === 'agentsMd' || kind === 'worktreeInclude') {
    // Plain Markdown / text: only the shared checks above apply.
  } else {
    error('未知扩展文件类型。')
  }
  return issues
}
