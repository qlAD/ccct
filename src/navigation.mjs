export const navTop = [
  { id: 'overview', title: '概览', kind: 'page', description: '查看本机 Token 热力图与用量统计' },
]

export const navSections = [
  {
    label: '基础配置',
    items: [
      { id: 'common', title: '常用设置', kind: 'page', description: '快速调整模型、语言、思考与上下文等高频选项' },
      { id: 'model', title: '模型与响应', kind: 'page', description: '配置默认模型、推理强度与模型列表' },
      { id: 'permissions', title: '权限管理', kind: 'page', description: '设置工具权限规则与默认权限模式' },
      { id: 'sandbox', title: '沙箱安全', kind: 'page', description: '管理命令执行、网络与文件系统沙箱' },
      { id: 'env', title: '环境变量', kind: 'page', description: '为 Claude Code 会话配置环境变量' },
    ],
  },
  {
    label: '能力扩展',
    items: [
      { id: 'mcp', title: 'MCP 服务', kind: 'page', description: '管理项目级与用户级 MCP 服务器' },
      { id: 'hooks', title: 'Hooks 钩子', kind: 'page', description: '在会话事件发生时自动执行操作' },
      { id: 'plugins', title: '插件与技能', kind: 'page', description: '管理插件市场、启用状态与技能' },
      { id: 'agents', title: '智能体与会话', kind: 'page', description: '配置子智能体、会话行为与状态行' },
      { id: 'extensions', title: '扩展文件', kind: 'page', description: '管理技能、命令、子代理等扩展文件' },
    ],
  },
  {
    label: '个性化',
    items: [
      { id: 'memory', title: '记忆与上下文', kind: 'page', description: '维护 CLAUDE.md 指令与自动记忆选项' },
      { id: 'interface', title: '界面与终端', kind: 'page', description: '设置终端主题、编辑模式与界面偏好' },
      { id: 'keybindings', title: '快捷键', kind: 'page', description: '自定义按键绑定与快捷键动作' },
      { id: 'instructions', title: '指令文件', kind: 'page', description: '编辑用户、项目与目录级 CLAUDE.md' },
      { id: 'global', title: '全局偏好', kind: 'page', description: '查看和修改 ~/.claude.json 中的全局偏好' },
      { id: 'git', title: 'Git 与署名', kind: 'page', description: '配置提交署名、PR 与工作树相关偏好' },
    ],
  },
  {
    label: '账户与系统',
    items: [
      { id: 'auth', title: '身份验证与服务商', kind: 'page', description: '配置登录方式、API 密钥与服务商参数' },
      { id: 'privacy', title: '隐私与遥测', kind: 'page', description: '管理遥测、数据保留与隐私相关选项' },
      { id: 'remote', title: '远程与通知', kind: 'page', description: '配置远程会话、通知与推送行为' },
      { id: 'updates', title: '版本与更新', kind: 'page', description: '控制自动更新与版本检查行为' },
      { id: 'tools', title: '工具', kind: 'page', description: '配置内置工具与工具行为' },
      { id: 'enterprise', title: '组织策略', kind: 'page', description: '管理适用于组织托管策略的兼容设置' },
    ],
  },
  {
    label: '工具与参考',
    items: [
      { id: 'all', title: '全部设置', kind: 'page', description: '按作用域查看、筛选和搜索所有官方设置项' },
      { id: 'guide', title: '参考中心', kind: 'page', description: '离线浏览文档、命令、CLI 参数、Hook 事件与环境变量' },
      { id: 'profiles', title: '方案管理', kind: 'action', description: '保存、应用与管理配置方案' },
      { id: 'history', title: '备份记录', kind: 'action', description: '查看并恢复历史配置备份' },
      { id: 'command', title: '启动参数', kind: 'action', description: '生成并复制 Claude Code 启动命令' },
      {
        id: 'docs',
        title: '官方文档',
        kind: 'action',
        description: '打开 Claude Code 官方设置参考文档',
        href: 'https://code.claude.com/docs/en/settings-reference',
      },
    ],
  },
]

export const navItems = [...navTop, ...navSections.flatMap((section) => section.items)]

export const pageTitles = Object.fromEntries(
  navItems.filter((item) => item.kind === 'page').map((item) => [item.id, item.title]),
)
