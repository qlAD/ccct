import reference from './reference.json' with { type: 'json' }
export const { contexts, actions } = reference
const object = (x) => !!x && typeof x === 'object' && !Array.isArray(x)
const reserved = ['ctrl+c', 'ctrl+d', 'ctrl+m', 'ctrl+[', 'ctrl+i', 'ctrl+h', 'capslock']
export function validateKeys(value) {
  const issues = []
  const issue = (path, message, level = 'error') => issues.push({ path, message, level })
  if (!object(value) || !Array.isArray(value.bindings)) {
    issue('bindings', '必须包含 bindings 数组')
    return issues
  }
  for (const name of ['$docs', '$schema'])
    if (name in value && typeof value[name] !== 'string') issue(name, '必须是链接字符串')
  const seen = new Set()
  value.bindings.forEach((block, index) => {
    const path = 'bindings.' + index
    if (!object(block)) return issue(path, '需要上下文对象')
    if (!contexts.includes(block.context)) issue(path + '.context', '请选择有效的快捷键上下文')
    if (!object(block.bindings)) return issue(path + '.bindings', '需要按键与动作的映射对象')
    for (const [key, action] of Object.entries(block.bindings)) {
      const target = path + '.bindings.' + key
      const norm = key
        .trim()
        .toLowerCase()
        .replace(/\bcontrol\+/g, 'ctrl+')
        .replace(/\b(?:opt|option|meta)\+/g, 'alt+')
        .replace(/\b(?:command|super|win)\+/g, 'cmd+')
      if (
        !norm ||
        norm
          .split(/\s+/)
          .some(
            (k) =>
              !/^((ctrl|shift|alt|cmd)\+)*(\S|escape|esc|enter|return|tab|space|up|down|left|right|pageup|pagedown|home|end|backspace|delete|wheelup|wheeldown|f\d{1,2})$/.test(
                k,
              ),
          )
      )
        issue(target, '无效的按键组合，可使用 ctrl+e 或 ctrl+k ctrl+s')
      if (reserved.includes(norm)) issue(target, '这是 Claude Code 保留的按键')
      const id = block.context + ':' + norm
      if (seen.has(id)) issue(target, '同一上下文存在重复映射', 'warning')
      seen.add(id)
      if (action !== null && !actions.includes(action))
        issue(
          target,
          '需要已知动作，或使用 null 解除绑定',
          typeof action === 'string' && /^\w+:\w+$/.test(action) ? 'warning' : 'error',
        )
    }
  })
  return issues
}
