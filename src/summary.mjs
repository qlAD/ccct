const modelAlias = /^(opus|sonnet|haiku|fable|opusplan|default|best)(\[1m\])?$/

export function typeLabel(spec = {}) {
  if (Array.isArray(spec.enum)) return '选项'
  if (spec.anyOf || spec.oneOf) return '复合'
  return (
    {
      string: '文本',
      integer: '数字',
      number: '数字',
      boolean: '开关',
      array: '列表',
      object: '对象',
    }[spec.type] || '值'
  )
}

// Never echo arbitrary strings (credentials, commands, paths, URLs). Only
// booleans, numbers, collection sizes, enum choices and model aliases are safe.
export function summaryValue(key, spec = {}, value, labels) {
  if (value === undefined) return ''
  if (typeof value === 'boolean') return value ? '开启' : '关闭'
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '已配置'
  if (Array.isArray(value)) return value.length + ' 项'
  if (value && typeof value === 'object') return Object.keys(value).length + ' 项'
  if (typeof value === 'string') {
    if (Array.isArray(spec.enum) && spec.enum.includes(value)) return labels?.[value] || value
    if (key === 'model' && modelAlias.test(value)) return labels?.[value] || value
  }
  return '已配置'
}

export function removalPrompt(key, value, hasChildren) {
  const many =
    value !== undefined &&
    ((value && typeof value === 'object' && Object.keys(value).length > 0) || !!hasChildren)
  return {
    many,
    title: many ? '同时移除所有子项？' : '移除此设置？',
    body: `将从当前草稿移除 ${key}，使其恢复为未设置（继承其他作用域或默认值）。`,
  }
}
