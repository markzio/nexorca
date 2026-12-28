/** UI text in Orca's two languages; the panel picks by `env.locale`. */
export type Locale = 'zh' | 'en'

type Key =
  | 'tabs.overview'
  | 'tabs.connection'
  | 'tabs.assets'
  | 'tabs.projects'
  | 'tabs.sync'
  | 'tabs.model'
  | 'tabs.ssh'
  | 'tabs.diagnostics'
  | 'common.refresh'
  | 'common.saving'
  | 'common.working'
  | 'common.loading'
  | 'common.failed'
  | 'common.notConfigured'
  | 'common.configured'
  | 'common.enabled'
  | 'common.disabled'
  | 'common.on'
  | 'common.off'
  | 'common.yes'
  | 'common.no'
  | 'common.none'
  | 'common.running'
  | 'common.stopped'
  | 'common.unknown'
  | 'overview.title'
  | 'overview.connect'
  | 'overview.server'
  | 'overview.channel'
  | 'overview.installedSkills'
  | 'overview.registeredProjects'
  | 'overview.autoSync'
  | 'overview.heartbeat'
  | 'overview.modelService'
  | 'overview.ssh'
  | 'overview.syncNow'
  | 'overview.sendHeartbeat'
  | 'overview.selfCheck'
  | 'overview.selfCheckRun'
  | 'overview.selfCheckItem'
  | 'overview.selfCheckStatus'
  | 'overview.selfCheckDetail'
  | 'overview.limitedHost'
  | 'overview.noSessionExport'
  | 'overview.noHostMcp'
  | 'overview.noKeyStore'
  | 'connection.title'
  | 'connection.serverUrl'
  | 'connection.apiKey'
  | 'connection.apiKeyKeep'
  | 'connection.channel'
  | 'connection.channelStable'
  | 'connection.channelBeta'
  | 'connection.save'
  | 'connection.disconnect'
  | 'connection.disconnectHint'
  | 'connection.importLegacy'
  | 'connection.importLegacyHint'
  | 'connection.imported'
  | 'connection.tokenHint'
  | 'connection.verifiedAt'
  | 'connection.targets'
  | 'connection.targetsHint'
  | 'connection.settingsTitle'
  | 'connection.autoSyncEnabled'
  | 'connection.autoSyncInterval'
  | 'connection.tokenInterval'
  | 'connection.heartbeatEnabled'
  | 'connection.heartbeatInterval'
  | 'connection.sanitize'
  | 'connection.sanitizeHint'
  | 'connection.reportTokens'
  | 'connection.reportTokensHint'
  | 'connection.apply'
  | 'connection.settingsSaved'
  | 'connection.disconnected'
  | 'connection.seconds'
  | 'assets.title'
  | 'assets.official'
  | 'assets.custom'
  | 'assets.customId'
  | 'assets.customIdPlaceholder'
  | 'assets.install'
  | 'assets.installing'
  | 'assets.remove'
  | 'assets.installed'
  | 'assets.emptyCatalog'
  | 'assets.emptyInstalled'
  | 'assets.name'
  | 'assets.version'
  | 'assets.source'
  | 'assets.targetsColumn'
  | 'assets.deployTitle'
  | 'assets.deployHint'
  | 'assets.deploy'
  | 'assets.deployDryRun'
  | 'assets.kindSkills'
  | 'assets.kindRules'
  | 'assets.kindAgents'
  | 'assets.kindMcp'
  | 'assets.officialSource'
  | 'assets.customSource'
  | 'assets.refresh'
  | 'projects.title'
  | 'projects.orcaTitle'
  | 'projects.orcaHint'
  | 'projects.name'
  | 'projects.path'
  | 'projects.register'
  | 'projects.registered'
  | 'projects.registeredTitle'
  | 'projects.unavailable'
  | 'projects.unregister'
  | 'projects.emptyOrca'
  | 'projects.emptyRegistered'
  | 'projects.manualTitle'
  | 'projects.manualPath'
  | 'projects.manualPathPlaceholder'
  | 'projects.registerManual'
  | 'sync.title'
  | 'sync.options'
  | 'sync.dryRun'
  | 'sync.dryRunHint'
  | 'sync.sinceDays'
  | 'sync.sinceDaysHint'
  | 'sync.includeArtifacts'
  | 'sync.run'
  | 'sync.lastResult'
  | 'sync.sessions'
  | 'sync.artifacts'
  | 'sync.uploaded'
  | 'sync.scanned'
  | 'sync.skipped'
  | 'sync.failed'
  | 'sync.skillHits'
  | 'sync.tokens'
  | 'sync.errors'
  | 'sync.autoTitle'
  | 'sync.autoStart'
  | 'sync.autoStop'
  | 'sync.autoInterval'
  | 'sync.autoLog'
  | 'sync.recordsTitle'
  | 'sync.recordsHint'
  | 'sync.sessionsTable'
  | 'sync.artifactsTable'
  | 'sync.sessionTitle'
  | 'sync.project'
  | 'sync.status'
  | 'sync.synced'
  | 'sync.outdated'
  | 'sync.pending'
  | 'sync.updatedAt'
  | 'sync.file'
  | 'sync.size'
  | 'model.title'
  | 'model.provider'
  | 'model.name'
  | 'model.baseUrl'
  | 'model.protocol'
  | 'model.apiKey'
  | 'model.apiKeyKeep'
  | 'model.save'
  | 'model.clear'
  | 'model.test'
  | 'model.notConfigured'
  | 'model.testOk'
  | 'model.testFailed'
  | 'ssh.title'
  | 'ssh.listTitle'
  | 'ssh.addTitle'
  | 'ssh.editTitle'
  | 'ssh.name'
  | 'ssh.host'
  | 'ssh.user'
  | 'ssh.port'
  | 'ssh.keyPath'
  | 'ssh.password'
  | 'ssh.passwordKeep'
  | 'ssh.setDefault'
  | 'ssh.save'
  | 'ssh.cancel'
  | 'ssh.test'
  | 'ssh.delete'
  | 'ssh.syncMcp'
  | 'ssh.default'
  | 'ssh.keyVerified'
  | 'ssh.keyMissing'
  | 'ssh.empty'
  | 'ssh.profileName'
  | 'diagnostics.title'
  | 'diagnostics.history'
  | 'diagnostics.historyEmpty'
  | 'diagnostics.operation'
  | 'diagnostics.result'
  | 'diagnostics.summary'
  | 'diagnostics.environment'
  | 'diagnostics.hostApi'
  | 'diagnostics.sessionExport'
  | 'diagnostics.hostMcp'
  | 'diagnostics.secretStorage'
  | 'diagnostics.migration'
  | 'diagnostics.migrationNone'
  | 'diagnostics.migrationAvailable'
  | 'diagnostics.migrationDone'
  | 'diagnostics.migrationRun'
  | 'diagnostics.migrationCounts'
  | 'diagnostics.migrationSecrets'
  | 'diagnostics.migrationImported'
  | 'diagnostics.migrationSkipped'

const zh: Record<Key, string> = {
  'tabs.overview': '概览',
  'tabs.connection': '连接',
  'tabs.assets': '资产分发',
  'tabs.projects': '项目',
  'tabs.sync': '会话同步',
  'tabs.model': '模型服务',
  'tabs.ssh': 'SSH',
  'tabs.diagnostics': '诊断',
  'common.refresh': '刷新',
  'common.saving': '处理中…',
  'common.working': '正在处理…',
  'common.loading': '加载中…',
  'common.failed': '操作失败',
  'common.notConfigured': '未配置',
  'common.configured': '已配置',
  'common.enabled': '已开启',
  'common.disabled': '已关闭',
  'common.on': '开',
  'common.off': '关',
  'common.yes': '是',
  'common.no': '否',
  'common.none': '无',
  'common.running': '运行中',
  'common.stopped': '已停止',
  'common.unknown': '未知',
  'overview.title': '概览',
  'overview.connect': 'NexHub 尚未连接。到「连接」页填写服务器地址和 API Key。',
  'overview.server': '服务器',
  'overview.channel': '通道',
  'overview.installedSkills': '已安装 Skill',
  'overview.registeredProjects': '已登记项目',
  'overview.autoSync': '自动同步',
  'overview.heartbeat': '环境心跳',
  'overview.modelService': '模型服务',
  'overview.ssh': 'SSH 连接',
  'overview.syncNow': '立即同步',
  'overview.sendHeartbeat': '发送心跳',
  'overview.selfCheck': '自检',
  'overview.selfCheckRun': '运行自检',
  'overview.selfCheckItem': '检查项',
  'overview.selfCheckStatus': '状态',
  'overview.selfCheckDetail': '说明',
  'overview.limitedHost': '当前 Orca 的部分能力不可用，以下功能已停用，其余功能正常：',
  'overview.noSessionExport': '会话上传：当前 Orca 不支持导出会话正文。',
  'overview.noHostMcp': '复用 Orca 内的 MCP 配置：当前 Orca 不支持读取。',
  'overview.noKeyStore': '系统密钥存储不可用，API Key 和密码无法加密保存，需要每次重新输入。',
  'connection.title': '服务器连接',
  'connection.serverUrl': '服务器地址',
  'connection.apiKey': 'API Key',
  'connection.apiKeyKeep': '留空则沿用已保存的 Key',
  'connection.channel': '订阅通道',
  'connection.channelStable': '稳定版',
  'connection.channelBeta': '测试版',
  'connection.save': '保存并验证',
  'connection.disconnect': '断开连接',
  'connection.disconnectHint': '删除本机保存的服务器地址和 Key，不影响已分发的文件。',
  'connection.importLegacy': '从 NEX 命令行配置导入',
  'connection.importLegacyHint': '读取 ~/.nex/config/nexhub.json 中的地址和 Key。',
  'connection.imported': '已导入 NEX 命令行配置。',
  'connection.tokenHint': 'API Key',
  'connection.verifiedAt': '验证时间',
  'connection.targets': '默认目标客户端',
  'connection.targetsHint': '未选择时，分发到检测到的全部客户端。',
  'connection.settingsTitle': '同步与心跳设置',
  'connection.autoSyncEnabled': '自动同步',
  'connection.autoSyncInterval': '自动同步间隔（秒）',
  'connection.tokenInterval': 'Token 用量上报间隔（秒）',
  'connection.heartbeatEnabled': '环境心跳',
  'connection.heartbeatInterval': '心跳间隔（秒）',
  'connection.sanitize': '上传前脱敏',
  'connection.sanitizeHint': '对会话标题和正文中的密钥、令牌等做脱敏处理。',
  'connection.reportTokens': '上报 Token 用量',
  'connection.reportTokensHint': '上报会话的 Token 用量统计。',
  'connection.apply': '应用设置',
  'connection.settingsSaved': '设置已保存。',
  'connection.disconnected': '已断开连接。',
  'connection.seconds': '秒',
  'assets.title': 'Skill 与资产',
  'assets.official': '官方 Skill',
  'assets.custom': '自定义 Skill',
  'assets.customId': '自定义 Skill 标识',
  'assets.customIdPlaceholder': '输入 Skill 名称或 ID',
  'assets.install': '安装',
  'assets.installing': '正在安装…',
  'assets.remove': '移除',
  'assets.installed': '已安装',
  'assets.emptyCatalog': '目录为空。',
  'assets.emptyInstalled': '尚未安装任何 Skill。',
  'assets.name': '名称',
  'assets.version': '版本',
  'assets.source': '来源',
  'assets.targetsColumn': '目标',
  'assets.deployTitle': '分发资产',
  'assets.deployHint': '从服务器拉取所选类型的最新内容，部署到已检测到的客户端。',
  'assets.deploy': '开始分发',
  'assets.deployDryRun': '仅预览',
  'assets.kindSkills': 'Skill',
  'assets.kindRules': 'Rule',
  'assets.kindAgents': 'Agent',
  'assets.kindMcp': 'MCP',
  'assets.officialSource': '官方',
  'assets.customSource': '自定义',
  'assets.refresh': '刷新目录',
  'projects.title': '项目登记',
  'projects.orcaTitle': 'Orca 中的项目',
  'projects.orcaHint': '登记后，该项目下 Agent 的会话和产物才会同步。',
  'projects.name': '项目',
  'projects.path': '路径',
  'projects.register': '登记',
  'projects.registered': '已登记',
  'projects.unavailable': '路径当前不可访问',
  'projects.registeredTitle': '已登记项目',
  'projects.unregister': '取消登记',
  'projects.emptyOrca': 'Orca 中没有本机项目。',
  'projects.emptyRegistered': '尚未登记项目。',
  'projects.manualTitle': '手动登记',
  'projects.manualPath': '项目路径',
  'projects.manualPathPlaceholder': '/path/to/project',
  'projects.registerManual': '登记此路径',
  'sync.title': '会话与产物同步',
  'sync.options': '同步选项',
  'sync.dryRun': '仅预览',
  'sync.dryRunHint': '只统计将上传的内容，不上传。',
  'sync.sinceDays': '只同步最近若干天',
  'sync.sinceDaysHint': '留空表示不限时间。',
  'sync.includeArtifacts': '包含项目产物',
  'sync.run': '开始同步',
  'sync.lastResult': '上次结果',
  'sync.sessions': '会话',
  'sync.artifacts': '产物',
  'sync.uploaded': '已上传',
  'sync.scanned': '已扫描',
  'sync.skipped': '已跳过',
  'sync.failed': '失败',
  'sync.skillHits': 'Skill 使用',
  'sync.tokens': 'Token 上报',
  'sync.errors': '错误',
  'sync.autoTitle': '自动同步',
  'sync.autoStart': '开启自动同步',
  'sync.autoStop': '关闭自动同步',
  'sync.autoInterval': '间隔',
  'sync.autoLog': '运行日志',
  'sync.recordsTitle': '本地记录',
  'sync.recordsHint': '已登记项目下的会话和产物，以及它们的同步状态。',
  'sync.sessionsTable': '会话记录',
  'sync.artifactsTable': '产物记录',
  'sync.sessionTitle': '会话',
  'sync.project': '项目',
  'sync.status': '同步状态',
  'sync.synced': '已同步',
  'sync.outdated': '有更新',
  'sync.pending': '待上传',
  'sync.updatedAt': '更新时间',
  'sync.file': '文件',
  'sync.size': '大小',
  'model.title': '模型服务',
  'model.provider': '提供商',
  'model.name': '模型名称',
  'model.baseUrl': '接口地址',
  'model.protocol': '协议',
  'model.apiKey': 'API Key',
  'model.apiKeyKeep': '留空则沿用已保存的 Key',
  'model.save': '保存',
  'model.clear': '清除配置',
  'model.test': '测试连接',
  'model.notConfigured': '尚未配置模型服务。',
  'model.testOk': '连接成功',
  'model.testFailed': '连接失败',
  'ssh.title': 'SSH 连接',
  'ssh.listTitle': '已保存的连接',
  'ssh.addTitle': '新增连接',
  'ssh.editTitle': '编辑连接',
  'ssh.name': '名称',
  'ssh.host': '主机',
  'ssh.user': '用户名',
  'ssh.port': '端口',
  'ssh.keyPath': '私钥路径',
  'ssh.password': '密码',
  'ssh.passwordKeep': '留空则沿用已保存的密码',
  'ssh.setDefault': '设为默认',
  'ssh.save': '保存',
  'ssh.cancel': '取消',
  'ssh.test': '测试',
  'ssh.delete': '删除',
  'ssh.syncMcp': '同步 SSH MCP 配置',
  'ssh.default': '默认',
  'ssh.keyVerified': '密钥已验证',
  'ssh.keyMissing': '密钥未验证',
  'ssh.empty': '尚未保存 SSH 连接。',
  'ssh.profileName': 'MCP 配置名',
  'diagnostics.title': '诊断',
  'diagnostics.history': '操作记录',
  'diagnostics.historyEmpty': '暂无操作记录。',
  'diagnostics.operation': '操作',
  'diagnostics.result': '结果',
  'diagnostics.summary': '摘要',
  'diagnostics.environment': '运行环境',
  'diagnostics.hostApi': 'Orca Host API',
  'diagnostics.sessionExport': '会话正文导出',
  'diagnostics.hostMcp': '读取 Orca MCP 配置',
  'diagnostics.secretStorage': '密钥存储',
  'diagnostics.migration': '从旧版 NexOrca 导入',
  'diagnostics.migrationNone': '未发现旧版 NexOrca 的本地数据。',
  'diagnostics.migrationAvailable': '发现旧版本地数据，可以导入到插件。',
  'diagnostics.migrationDone': '旧版数据已导入。',
  'diagnostics.migrationRun': '开始导入',
  'diagnostics.migrationCounts': '可导入内容',
  'diagnostics.migrationSecrets': '以下密钥由旧版应用加密，无法读取，导入后请重新输入：',
  'diagnostics.migrationImported': '已导入',
  'diagnostics.migrationSkipped': '已跳过'
}

const en: Record<Key, string> = {
  'tabs.overview': 'Overview',
  'tabs.connection': 'Connection',
  'tabs.assets': 'Assets',
  'tabs.projects': 'Projects',
  'tabs.sync': 'Sync',
  'tabs.model': 'Model',
  'tabs.ssh': 'SSH',
  'tabs.diagnostics': 'Diagnostics',
  'common.refresh': 'Refresh',
  'common.saving': 'Working…',
  'common.working': 'Working…',
  'common.loading': 'Loading…',
  'common.failed': 'The action failed',
  'common.notConfigured': 'Not configured',
  'common.configured': 'Configured',
  'common.enabled': 'Enabled',
  'common.disabled': 'Disabled',
  'common.on': 'On',
  'common.off': 'Off',
  'common.yes': 'Yes',
  'common.no': 'No',
  'common.none': 'None',
  'common.running': 'Running',
  'common.stopped': 'Stopped',
  'common.unknown': 'Unknown',
  'overview.title': 'Overview',
  'overview.connect': 'NexHub is not connected. Add the server address and API key under Connection.',
  'overview.server': 'Server',
  'overview.channel': 'Channel',
  'overview.installedSkills': 'Installed skills',
  'overview.registeredProjects': 'Registered projects',
  'overview.autoSync': 'Auto-sync',
  'overview.heartbeat': 'Environment heartbeat',
  'overview.modelService': 'Model service',
  'overview.ssh': 'SSH connections',
  'overview.syncNow': 'Sync now',
  'overview.sendHeartbeat': 'Send heartbeat',
  'overview.selfCheck': 'Self-check',
  'overview.selfCheckRun': 'Run self-check',
  'overview.selfCheckItem': 'Check',
  'overview.selfCheckStatus': 'Status',
  'overview.selfCheckDetail': 'Detail',
  'overview.limitedHost': 'This Orca lacks some abilities. The features below are off; the rest work as usual:',
  'overview.noSessionExport': 'Session upload: this Orca cannot export session transcripts.',
  'overview.noHostMcp': 'Reusing MCP servers configured in Orca: this Orca cannot read them.',
  'overview.noKeyStore': 'The system key store is unavailable. API keys and passwords cannot be stored encrypted and must be entered each time.',
  'connection.title': 'Server connection',
  'connection.serverUrl': 'Server address',
  'connection.apiKey': 'API key',
  'connection.apiKeyKeep': 'Leave empty to keep the saved key',
  'connection.channel': 'Channel',
  'connection.channelStable': 'Stable',
  'connection.channelBeta': 'Beta',
  'connection.save': 'Save and verify',
  'connection.disconnect': 'Disconnect',
  'connection.disconnectHint': 'Removes the saved server address and key from this computer. Distributed files stay.',
  'connection.importLegacy': 'Import from the NEX command line',
  'connection.importLegacyHint': 'Reads the address and key in ~/.nex/config/nexhub.json.',
  'connection.imported': 'Imported the NEX command line config.',
  'connection.tokenHint': 'API key',
  'connection.verifiedAt': 'Verified',
  'connection.targets': 'Default target clients',
  'connection.targetsHint': 'When none is selected, assets go to every detected client.',
  'connection.settingsTitle': 'Sync and heartbeat',
  'connection.autoSyncEnabled': 'Auto-sync',
  'connection.autoSyncInterval': 'Auto-sync interval (seconds)',
  'connection.tokenInterval': 'Token usage report interval (seconds)',
  'connection.heartbeatEnabled': 'Environment heartbeat',
  'connection.heartbeatInterval': 'Heartbeat interval (seconds)',
  'connection.sanitize': 'Redact before upload',
  'connection.sanitizeHint': 'Removes secrets and tokens from session titles and text before upload.',
  'connection.reportTokens': 'Report token usage',
  'connection.reportTokensHint': 'Uploads token usage totals of synced sessions.',
  'connection.apply': 'Apply settings',
  'connection.settingsSaved': 'Settings saved.',
  'connection.disconnected': 'Disconnected.',
  'connection.seconds': 'seconds',
  'assets.title': 'Skills and assets',
  'assets.official': 'Official skills',
  'assets.custom': 'Custom skills',
  'assets.customId': 'Custom skill id',
  'assets.customIdPlaceholder': 'Skill name or id',
  'assets.install': 'Install',
  'assets.installing': 'Installing…',
  'assets.remove': 'Remove',
  'assets.installed': 'Installed',
  'assets.emptyCatalog': 'The catalog is empty.',
  'assets.emptyInstalled': 'No skill is installed.',
  'assets.name': 'Name',
  'assets.version': 'Version',
  'assets.source': 'Source',
  'assets.targetsColumn': 'Targets',
  'assets.deployTitle': 'Deploy assets',
  'assets.deployHint': 'Fetches the latest content of the selected kinds and deploys it to the detected clients.',
  'assets.deploy': 'Deploy',
  'assets.deployDryRun': 'Preview only',
  'assets.kindSkills': 'Skills',
  'assets.kindRules': 'Rules',
  'assets.kindAgents': 'Agents',
  'assets.kindMcp': 'MCP',
  'assets.officialSource': 'Official',
  'assets.customSource': 'Custom',
  'assets.refresh': 'Refresh catalog',
  'projects.title': 'Registered projects',
  'projects.orcaTitle': 'Projects in Orca',
  'projects.orcaHint': 'Sessions and artifacts are synced only for registered projects.',
  'projects.name': 'Project',
  'projects.path': 'Path',
  'projects.register': 'Register',
  'projects.registered': 'Registered',
  'projects.unavailable': 'The path cannot be reached',
  'projects.registeredTitle': 'Registered projects',
  'projects.unregister': 'Unregister',
  'projects.emptyOrca': 'Orca has no project on this computer.',
  'projects.emptyRegistered': 'No project is registered.',
  'projects.manualTitle': 'Register a folder',
  'projects.manualPath': 'Project path',
  'projects.manualPathPlaceholder': '/path/to/project',
  'projects.registerManual': 'Register this path',
  'sync.title': 'Session and artifact sync',
  'sync.options': 'Options',
  'sync.dryRun': 'Preview only',
  'sync.dryRunHint': 'Counts what would be uploaded without uploading.',
  'sync.sinceDays': 'Only sessions from the last N days',
  'sync.sinceDaysHint': 'Leave empty for no limit.',
  'sync.includeArtifacts': 'Include project artifacts',
  'sync.run': 'Sync now',
  'sync.lastResult': 'Last result',
  'sync.sessions': 'Sessions',
  'sync.artifacts': 'Artifacts',
  'sync.uploaded': 'Uploaded',
  'sync.scanned': 'Scanned',
  'sync.skipped': 'Skipped',
  'sync.failed': 'Failed',
  'sync.skillHits': 'Skill uses',
  'sync.tokens': 'Token reports',
  'sync.errors': 'Errors',
  'sync.autoTitle': 'Auto-sync',
  'sync.autoStart': 'Start auto-sync',
  'sync.autoStop': 'Stop auto-sync',
  'sync.autoInterval': 'Interval',
  'sync.autoLog': 'Log',
  'sync.recordsTitle': 'Local records',
  'sync.recordsHint': 'Sessions and artifacts under registered projects, with their sync status.',
  'sync.sessionsTable': 'Sessions',
  'sync.artifactsTable': 'Artifacts',
  'sync.sessionTitle': 'Session',
  'sync.project': 'Project',
  'sync.status': 'Status',
  'sync.synced': 'Synced',
  'sync.outdated': 'Outdated',
  'sync.pending': 'Pending',
  'sync.updatedAt': 'Updated',
  'sync.file': 'File',
  'sync.size': 'Size',
  'model.title': 'Model service',
  'model.provider': 'Provider',
  'model.name': 'Model',
  'model.baseUrl': 'Base URL',
  'model.protocol': 'Protocol',
  'model.apiKey': 'API key',
  'model.apiKeyKeep': 'Leave empty to keep the saved key',
  'model.save': 'Save',
  'model.clear': 'Clear',
  'model.test': 'Test connection',
  'model.notConfigured': 'The model service is not configured.',
  'model.testOk': 'Connected',
  'model.testFailed': 'Connection failed',
  'ssh.title': 'SSH connections',
  'ssh.listTitle': 'Saved connections',
  'ssh.addTitle': 'New connection',
  'ssh.editTitle': 'Edit connection',
  'ssh.name': 'Name',
  'ssh.host': 'Host',
  'ssh.user': 'User',
  'ssh.port': 'Port',
  'ssh.keyPath': 'Private key path',
  'ssh.password': 'Password',
  'ssh.passwordKeep': 'Leave empty to keep the saved password',
  'ssh.setDefault': 'Set as default',
  'ssh.save': 'Save',
  'ssh.cancel': 'Cancel',
  'ssh.test': 'Test',
  'ssh.delete': 'Delete',
  'ssh.syncMcp': 'Sync SSH MCP config',
  'ssh.default': 'Default',
  'ssh.keyVerified': 'Key verified',
  'ssh.keyMissing': 'Key not verified',
  'ssh.empty': 'No SSH connection is saved.',
  'ssh.profileName': 'MCP profile',
  'diagnostics.title': 'Diagnostics',
  'diagnostics.history': 'Operation history',
  'diagnostics.historyEmpty': 'No operation yet.',
  'diagnostics.operation': 'Operation',
  'diagnostics.result': 'Result',
  'diagnostics.summary': 'Summary',
  'diagnostics.environment': 'Environment',
  'diagnostics.hostApi': 'Orca host API',
  'diagnostics.sessionExport': 'Session transcript export',
  'diagnostics.hostMcp': 'Reading MCP servers from Orca',
  'diagnostics.secretStorage': 'Secret storage',
  'diagnostics.migration': 'Import from the built-in NexHub module',
  'diagnostics.migrationNone': 'No data from an earlier NexOrca release was found.',
  'diagnostics.migrationAvailable': 'Data from an earlier NexOrca release can be imported into the plugin.',
  'diagnostics.migrationDone': 'Data from the earlier release was imported.',
  'diagnostics.migrationRun': 'Import',
  'diagnostics.migrationCounts': 'What can be imported',
  'diagnostics.migrationSecrets': 'These secrets were encrypted by the earlier release and cannot be read. Enter them again after the import:',
  'diagnostics.migrationImported': 'Imported',
  'diagnostics.migrationSkipped': 'Skipped'
}

const dictionaries: Record<Locale, Record<Key, string>> = { zh, en }

export function localeOf(tag: string): Locale {
  return tag.toLowerCase().startsWith('zh') ? 'zh' : 'en'
}

export function text(locale: Locale, key: Key): string {
  return dictionaries[locale][key]
}
