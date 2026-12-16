import { resolveSchema, schema } from '../../shared/catalog.mjs'

export const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
export const kind = (value) => (value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value)
export const resolve = (spec) => (isObject(spec) ? resolveSchema(spec) || {} : {})
export const dataTypes = {
  string: '文本',
  number: '数值',
  integer: '整数',
  boolean: '布尔值',
  array: '列表',
  object: '对象',
  null: '空值',
}

export function variants(spec) {
  const { anyOf, oneOf, type, ...base } = spec
  const items = anyOf || oneOf || (Array.isArray(type) && type.map((t) => ({ type: t })))
  if (items) {
    return items.map((item) => ({ ...base, ...resolve(item) })).filter((item) => !item.not)
  }
  // Free-form JSON values, such as arguments for an MCP tool, can be arbitrarily nested.
  if (!type && !spec.properties && !spec.enum && !('const' in spec)) {
    return ['string', 'number', 'boolean', 'object', 'array', 'null'].map((type) => ({ type }))
  }
  return []
}

export function variantLabel(spec) {
  if ('const' in spec) return String(spec.const)
  if (spec.type === 'object' || spec.properties) {
    const tag = Object.values(spec.properties || {}).find((prop) => 'const' in prop)
    return tag?.const ?? spec.required?.[0] ?? '对象'
  }
  if (spec.type === 'string' && spec.enum) return '预设'
  return dataTypes[spec.type] || spec.title || '其他'
}

export function matchVariant(items, value) {
  const type = kind(value)
  const index = items.findIndex((spec) => {
    if (spec.type === 'integer' ? !Number.isInteger(value) : spec.type && spec.type !== type) return false
    if ('const' in spec) return spec.const === value
    if (spec.enum) return spec.enum.includes(value)
    if (spec.properties) {
      if (!isObject(value)) return false
      if (value.type === undefined && spec.properties.type?.const === 'stdio' && 'command' in value)
        return true
      return Object.entries(spec.properties).every(([name, prop]) =>
        'const' in prop
          ? prop.const === value[name]
          : !spec.required?.includes(name) || Object.hasOwn(value, name),
      )
    }
    return true
  })
  if (index !== -1) return index
  if (isObject(value)) {
    // Keep an imported handler editable even when a required parameter is missing.
    const byTag = items.findIndex((s) =>
      ['type', 'source'].some((k) => k in value && s.properties?.[k]?.const === value[k]),
    )
    if (byTag !== -1) return byTag
  }
  return 0
}

export function initial(spec, depth = 0) {
  if (depth > 16) return null
  const s = resolve(spec)
  if ('const' in s) return s.const
  if ('default' in s) return structuredClone(s.default)
  if (s.enum?.length) return s.enum[0]
  const choices = variants(s)
  if (choices.length) return initial(choices[0], depth + 1)
  if (s.type === 'object' || s.properties) {
    return Object.fromEntries((s.required || []).map((k) => [k, initial(s.properties?.[k], depth + 1)]))
  }
  if (s.type === 'array')
    return Array.from({ length: Math.min(s.minItems || 0, 10) }, () => initial(s.items, depth + 1))
  if (s.type === 'boolean') return true
  if (s.type === 'number' || s.type === 'integer') return s.minimum ?? (s.exclusiveMinimum ?? -1) + 1
  return s.type === 'null' ? null : ''
}

export function changeVariant(previous, next, value) {
  const updated = initial(next)
  if (!isObject(value) || !isObject(updated)) return updated
  // Keep compatible fields such as timeouts and headers when switching transports.
  for (const [key, item] of Object.entries(value)) {
    const prop = next.properties?.[key]
    if (prop && !('const' in prop) && (!prop.type || prop.type === previous.properties?.[key]?.type)) {
      updated[key] = item
    }
  }
  return updated
}

export function updateKey(object, key, value) {
  const copy = { ...object }
  if (value === undefined) delete copy[key]
  else Object.defineProperty(copy, key, { value, writable: true, enumerable: true, configurable: true })
  return copy
}

// https://code.claude.com/docs/en/mcp and /managed-mcp define two different server sets.
export function mcpSchema(managed) {
  if (managed) {
    const map = schema.properties.managedMcpServers
    const server = resolve(map.additionalProperties)
    const transports = server.properties?.type?.enum
    if (!transports) return map
    return {
      ...map,
      additionalProperties: {
        anyOf: transports.map((type) => ({
          ...server,
          properties: { ...server.properties, type: { type: 'string', const: type } },
        })),
      },
    }
  }
  const string = { type: 'string' }
  const flag = { type: 'boolean' }
  const map = { type: 'object', additionalProperties: string }
  const oauth = {
    type: 'object',
    properties: {
      clientId: string,
      callbackPort: { type: 'integer', minimum: 1, maximum: 65535 },
      authServerMetadataUrl: string,
      scopes: string,
    },
    additionalProperties: false,
  }
  const transports = ['http', 'stdio', 'ws', 'sse', 'streamable-http']
  return {
    type: 'object',
    additionalProperties: {
      anyOf: transports.map((type) => ({
        type: 'object',
        properties: {
          type: { type: 'string', const: type },
          ...(type === 'stdio'
            ? { command: string, args: { type: 'array', items: string }, env: map }
            : {
                url: string,
                headers: map,
                headersHelper: string,
                ...(type !== 'ws' && { oauth }),
              }),
          timeout: { type: 'integer', minimum: 1000 },
          alwaysLoad: flag,
          bareElicitationCapability: flag,
        },
        required: ['type', type === 'stdio' ? 'command' : 'url'],
        additionalProperties: false,
      })),
    },
  }
}
