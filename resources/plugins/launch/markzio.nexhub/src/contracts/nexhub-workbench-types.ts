export type NexHubHeartbeatClientInfo = {
  readonly name: string
  readonly version: string
}

export type NexHubHeartbeatStatus = {
  readonly enabled: boolean
  readonly intervalSec: number
  readonly instanceId: string
  readonly lastSentAt: string | null
  readonly lastHttpStatus: number | null
  readonly lastError: string | null
  readonly backoffUntil: string | null
  readonly detectedClients: readonly NexHubHeartbeatClientInfo[]
}

export type NexHubCheckCategory =
  | 'connection'
  | 'skills'
  | 'mcp'
  | 'heartbeat'
  | 'model'
  | 'ssh'

export type NexHubCheckStatus = 'ok' | 'warn' | 'error'

export type NexHubCheckItem = {
  readonly id: string
  readonly category: NexHubCheckCategory
  readonly label: string
  readonly status: NexHubCheckStatus
  readonly detail: string
  readonly path?: string
}

export type NexHubSelfCheckReport = {
  readonly checkedAt: string
  readonly summary: {
    readonly ok: number
    readonly warn: number
    readonly error: number
  }
  readonly checks: readonly NexHubCheckItem[]
}

export type NexHubExecutionStatus = 'success' | 'partial' | 'failed'

export type NexHubExecutionRecord = {
  readonly id: string
  readonly operation: string
  readonly status: NexHubExecutionStatus
  readonly startedAt: string
  readonly finishedAt: string
  readonly durationMs: number
  readonly summary: string
  readonly error?: string
}

export type NexHubRecordSyncStatus = 'synced' | 'outdated' | 'pending' | 'unregistered'

/** What this Orca offers the plugin; a missing ability disables the feature that needs it. */
export type NexHubEnvironment = {
  readonly hostApi: { readonly major: number; readonly minor: number }
  readonly canExportSessions: boolean
  readonly canReadHostMcp: boolean
  readonly secretsProtection: 'os-keyring' | 'unavailable'
}

export type NexHubRegisteredProject = {
  readonly slug: string
  readonly path: string
  readonly displayName: string
  readonly source: 'nex' | 'nexorca'
  readonly available: boolean
  readonly registeredAt: string | null
}

export type RegisterNexHubProjectInput = {
  readonly path: string
  readonly slug?: string
  readonly displayName?: string
}

export type NexHubLocalSessionItem = {
  readonly sessionId: string
  readonly storyName: string
  readonly title: string
  readonly provider: string
  readonly projectSlug: string
  readonly workspacePath: string
  readonly messageCount: number
  readonly totalTokens: number
  readonly model: string | null
  readonly updatedAt: string
  readonly registered: boolean
  readonly syncStatus: NexHubRecordSyncStatus
  readonly synced: boolean
  readonly uploadedAt: string | null
}

export type NexHubLocalArtifactItem = {
  readonly storyName: string
  readonly projectSlug: string
  readonly projectTitle: string
  readonly relativePath: string
  readonly filePath: string
  readonly sizeBytes: number
  readonly updatedAt: string
  readonly registered: boolean
  readonly syncStatus: NexHubRecordSyncStatus
  readonly synced: boolean
  readonly uploadedAt: string | null
}

export type NexHubLocalRecordsSnapshot = {
  readonly scannedAt: string
  readonly sessions: readonly NexHubLocalSessionItem[]
  readonly artifacts: readonly NexHubLocalArtifactItem[]
}

export type NexHubModelProtocol = 'anthropic' | 'openai' | 'openai-responses'

export type NexHubModelServicePublicConfig = {
  readonly configured: boolean
  readonly provider: string
  readonly model: string
  readonly baseUrl: string
  readonly protocol: NexHubModelProtocol
  readonly hasApiKey: boolean
  readonly apiKeyHint: string | null
  readonly updatedAt: string | null
}

export type SaveNexHubModelServiceInput = {
  readonly provider?: string
  readonly model: string
  readonly baseUrl: string
  readonly protocol: NexHubModelProtocol
  readonly apiKey?: string
}

export type NexHubModelTestResult = {
  readonly connected: boolean
  readonly model: string
  readonly protocol: NexHubModelProtocol
  readonly endpointHost: string
  readonly httpStatus: number | null
  readonly durationMs: number
  readonly testedAt: string
  readonly error?: string
}

export type NexHubSshConnectionPublic = {
  readonly id: string
  readonly name: string
  readonly host: string
  readonly user: string
  readonly port: number
  readonly keyPath: string | null
  readonly keyExists: boolean
  readonly hasPassword: boolean
  readonly isDefault: boolean
  readonly profileName: string
  readonly lastTestedAt: string | null
  readonly lastTestOk: boolean | null
  readonly updatedAt: string
}

export type NexHubSshMcpTargetSync = {
  readonly target: string
  readonly ok: boolean
  readonly configPath?: string
  readonly error?: string
}

export type NexHubSshMcpSyncSummary = {
  readonly configPath: string
  readonly written: boolean
  readonly profiles: readonly string[]
  readonly targets: readonly NexHubSshMcpTargetSync[]
}

export type NexHubSshListState = {
  readonly connections: readonly NexHubSshConnectionPublic[]
  readonly defaultId: string | null
  readonly configPath: string
  readonly profiles: readonly string[]
}

export type SaveNexHubSshConnectionInput = {
  readonly id?: string
  readonly name: string
  readonly host: string
  readonly user: string
  readonly port: number
  readonly keyPath?: string
  readonly password?: string
  readonly setDefault?: boolean
}

export type NexHubSshSaveOutcome = {
  readonly connection: NexHubSshConnectionPublic
  readonly mcpSync: NexHubSshMcpSyncSummary
}

export type NexHubSshDeleteOutcome = {
  readonly deletedId: string
  readonly defaultId: string | null
  readonly mcpSync: NexHubSshMcpSyncSummary
}

export type NexHubSshTestResult = {
  readonly connectionId: string
  readonly connected: boolean
  readonly keyVerified: boolean
  readonly keyDeployed: boolean
  readonly keyPath: string | null
  readonly durationMs: number
  readonly testedAt: string
  readonly message: string
  readonly mcpSync?: NexHubSshMcpSyncSummary
  readonly errors: readonly string[]
}
