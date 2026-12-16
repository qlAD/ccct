// Kept free of Node APIs: the browser and the local write endpoint share these checks.
const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const nonempty = (v) => typeof v === 'string' && v.trim() !== ''
const reserved = new Set([
  'workspace',
  'claude-in-chrome',
  'computer-use',
  'Claude Preview',
  'Claude Browser',
])
const transports = new Set(['stdio', 'http', 'streamable-http', 'sse', 'ws'])
const variable = /\$\{[a-zA-Z_][a-zA-Z0-9_]*(?::-[^}]*)?\}/

function validEndpoint(value, protocols, expand = true) {
  if (!nonempty(value)) return false
  // Leave expansion to Claude Code. The tool should never read a referenced secret.
  if (variable.test(value)) {
    if (!expand) return false
    const scheme = value.trim().match(/^[a-z][a-z0-9+.-]*:/i)
    return !scheme || protocols.includes(scheme[0].toLowerCase())
  }
  try {
    const url = new URL(value)
    return protocols.includes(url.protocol) && !!url.hostname
  } catch {
    return false
  }
}

export function validateMcp(config) {
  const issues = []
  const report = (path, message, level = 'error') => issues.push({ level, path, message })
  if (!object(config) || !object(config.mcpServers)) {
    report('mcpServers', 'MCP 配置须包含对象类型的 mcpServers。')
    return issues
  }
  for (const key of Object.keys(config)) {
    if (!['mcpServers', '$schema'].includes(key)) report(key, 'MCP 配置只支持 mcpServers 和 $schema。')
  }
  if ('$schema' in config && !nonempty(config.$schema)) report('$schema', '请输入有效的 Schema 地址。')
  for (const [name, server] of Object.entries(config.mcpServers)) {
    const base = 'mcpServers.' + name
    const warnSpace = (field, value) => {
      if (typeof value === 'string' && value.trim() !== value)
        report(base + '.' + field, '首尾带有空白字符，Claude Code 会原样使用。', 'warning')
    }
    if (!/^[A-Za-z0-9_-]+$/.test(name) || reserved.has(name)) {
      report(base, '服务名只允许字母、数字、连字符、下划线，且不能与内置服务重名。')
    }
    if (!object(server)) {
      report(base, '服务必须是 JSON 对象。')
      continue
    }
    const type = server.type === undefined ? 'stdio' : server.type
    if (!transports.has(type)) report(base + '.type', '可选 stdio、http、streamable-http、sse 或 ws。')
    else if (type === 'stdio') {
      if ('url' in server) report(base + '.type', '远程服务须设置 type，省略时默认为 stdio。')
      if (!nonempty(server.command)) report(base + '.command', '请输入要启动的本地命令。')
      warnSpace('command', server.command)
    } else {
      const ws = type === 'ws'
      if (server.url === '') report(base + '.url', '空地址是占位符，Claude Code 将跳过连接。', 'warning')
      else if (!validEndpoint(server.url, ws ? ['ws:', 'wss:'] : ['http:', 'https:'])) {
        report(base + '.url', ws ? '请输入 ws:// 或 wss:// 地址。' : '请输入 http:// 或 https:// 地址。')
      }
      warnSpace('url', server.url)
    }
    if ('args' in server) {
      if (!Array.isArray(server.args) || server.args.some((v) => typeof v !== 'string'))
        report(base + '.args', '参数须为字符串数组。')
      else server.args.forEach((arg, i) => warnSpace('args.' + i, arg))
    }
    for (const key of ['env', 'headers']) {
      if (!(key in server)) continue
      if (!object(server[key])) report(base + '.' + key, '须为键值对对象。')
      else
        for (const [k, v] of Object.entries(server[key])) {
          if (!nonempty(k) || typeof v !== 'string')
            report(base + '.' + key + '.' + k, '键不能为空，值必须是字符串。')
          warnSpace(key + '.' + k, k)
          warnSpace(key + '.' + k, v)
        }
    }
    if ('timeout' in server && (!Number.isInteger(server.timeout) || server.timeout < 1000))
      report(base + '.timeout', '超时时间须为不小于 1000 的毫秒整数。')
    for (const key of ['alwaysLoad', 'bareElicitationCapability']) {
      if (key in server && typeof server[key] !== 'boolean') report(base + '.' + key, '须为布尔值。')
    }
    if ('headersHelper' in server && !nonempty(server.headersHelper))
      report(base + '.headersHelper', '请输入生成请求头的命令。')
    if ('oauth' in server) {
      const auth = server.oauth
      const prefix = base + '.oauth'
      if (type === 'ws' || type === 'stdio') report(prefix, '该传输方式不使用 OAuth。', 'warning')
      if (!object(auth)) report(prefix, 'OAuth 参数应为对象。')
      else {
        if ('clientSecret' in auth)
          report(prefix + '.clientSecret', '请通过 claude mcp add 的 --client-secret 选项设置密钥。')
        for (const key of ['clientId', 'scopes']) {
          if (key in auth && !nonempty(auth[key])) report(prefix + '.' + key, '须为非空字符串。')
        }
        if ('authServerMetadataUrl' in auth && !validEndpoint(auth.authServerMetadataUrl, ['https:'], false))
          report(prefix + '.authServerMetadataUrl', '授权服务器元数据须使用 HTTPS。')
        if (
          'callbackPort' in auth &&
          (!Number.isInteger(auth.callbackPort) || auth.callbackPort < 1 || auth.callbackPort > 65535)
        )
          report(prefix + '.callbackPort', '回调端口须为 1 到 65535 之间的整数。')
      }
    }
  }
  return issues
}
