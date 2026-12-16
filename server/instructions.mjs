// Keep this module browser-safe. A reference in Markdown is always just text here.
export const instructionScopes = ['userMd', 'projectMd', 'dotMd', 'localMd', 'managedMd']

export function validateInstructions(value, scope = 'userMd') {
  const error = (message) => [{ level: 'error', path: 'content', message }]
  if (!instructionScopes.includes(scope)) return error('未知指令文件范围。')
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    !Object.hasOwn(value, 'content') ||
    typeof value.content !== 'string' ||
    Object.keys(value).length !== 1
  ) {
    return error('指令文件只接受一个字符串字段 content。')
  }
  const { content } = value
  if (content.includes('\0') || /[\ud800-\udfff]/u.test(content)) {
    return error('Markdown 包含空字符或不完整的 Unicode 字符，无法无损写入。')
  }
  if (new TextEncoder().encode(content).byteLength > 2 * 1024 * 1024) return error('指令文件超过 2 MiB。')

  const issues = []
  const warn = (message) => issues.push({ level: 'warning', path: 'content', message })
  if (content.replace(/(?:\r\n|\r|\n)$/, '').split(/\r\n|\r|\n/, 201).length > 200) {
    warn('长指令会占用更多上下文。建议控制在 200 行以内，或拆分到按路径加载的规则中。')
  }
  if (scope === 'localMd' && content) warn('请将 CLAUDE.local.md 加入 .gitignore，避免提交个人指令。')
  return issues
}
