import type {
  NexHubExecutionRecord,
  NexHubHeartbeatStatus,
  NexHubLocalRecordsSnapshot,
  NexHubModelServicePublicConfig,
  NexHubModelTestResult,
  NexHubRegisteredProject,
  NexHubSelfCheckReport,
  NexHubSshDeleteOutcome,
  NexHubSshListState,
  NexHubSshMcpSyncSummary,
  NexHubSshSaveOutcome,
  NexHubSshTestResult,
  RegisterNexHubProjectInput,
  SaveNexHubModelServiceInput,
  SaveNexHubSshConnectionInput
} from './nexhub-workbench-types'

export * from './nexhub-workbench-types'

export type NexHubChannel = 'stable' | 'beta'

export type NexHubAssetKind = 'skills' | 'rules' | 'agents' | 'mcp'

export type NexHubAssetPlatform = 'claude' | 'cursor' | 'codex'

export type NexHubMcpFormat = 'json' | 'toml' | 'opencode' | 'antigravity' | 'codebuddy'

export type NexHubMcpVariable = {
  readonly name: string
  readonly value: string
  readonly valueRedacted?: boolean
}

export type NexHubMcpServerConfig = {
  readonly enabled?: boolean
  readonly transport:
    | {
        readonly type: 'stdio'
        readonly command: string
        readonly args: readonly string[]
        readonly env: readonly NexHubMcpVariable[]
      }
    | {
        readonly type: 'http'
        readonly url: string
        readonly headers: readonly NexHubMcpVariable[]
      }
}

export type NexHubPublicConfig = {
  readonly configured: boolean
  readonly serverUrl: string | null
  readonly hasToken: boolean
  readonly tokenHint: string | null
  readonly channel: NexHubChannel
  readonly defaultTargets: readonly string[]
  readonly autoSyncEnabled: boolean
  readonly autoSyncIntervalSec: number
  readonly tokenSyncIntervalSec: number
  readonly envHeartbeatEnabled: boolean
  readonly envHeartbeatIntervalSec: number
  readonly sanitizeSessions: boolean
  readonly reportTokenUsage: boolean
  readonly verifiedAt: number | null
  readonly hasLegacyNexConfig: boolean
  readonly legacyServerUrl: string | null
}

export type SaveNexHubConfigInput = {
  readonly serverUrl: string
  readonly token?: string
  readonly channel?: NexHubChannel
  readonly defaultTargets?: readonly string[]
  readonly autoSyncEnabled?: boolean
  readonly autoSyncIntervalSec?: number
  readonly tokenSyncIntervalSec?: number
  readonly envHeartbeatEnabled?: boolean
  readonly envHeartbeatIntervalSec?: number
  readonly sanitizeSessions?: boolean
  readonly reportTokenUsage?: boolean
}

export type UpdateNexHubSettingsInput = {
  readonly channel?: NexHubChannel
  readonly defaultTargets?: readonly string[]
  readonly autoSyncEnabled?: boolean
  readonly autoSyncIntervalSec?: number
  readonly tokenSyncIntervalSec?: number
  readonly envHeartbeatEnabled?: boolean
  readonly envHeartbeatIntervalSec?: number
  readonly sanitizeSessions?: boolean
  readonly reportTokenUsage?: boolean
}

export type NexHubSkillItem = {
  readonly id: string
  readonly name: string
  readonly version: string
  readonly description: string
  readonly source: 'official' | 'custom'
  readonly author?: string
  readonly sha256?: string
  readonly fileType?: string
  readonly downloadUrl?: string
}

export type NexHubSkillCatalog = {
  readonly official: readonly NexHubSkillItem[]
  readonly custom: readonly NexHubSkillItem[]
}

export type NexHubDeployment = {
  readonly id: string
  readonly name: string
  readonly version: string
  readonly source: 'official' | 'custom'
  readonly installedAt: string
  readonly targets: readonly string[]
  readonly targetPaths: Readonly<Record<string, string>>
  readonly sha256?: string
}

export type NexHubTargetSummary = {
  readonly id: string
  readonly label: string
  readonly detected: boolean
}

export type NexHubProjectSummary = {
  readonly projectId: string
  readonly title: string
  readonly path: string
  readonly slug: string
  readonly available: boolean
}

export type NexHubAutoSyncRecord = {
  readonly at: string
  readonly uploaded: number
  readonly projects: number
  readonly errors: number
  readonly skippedSynced: number
}

export type NexHubAutoSyncStatus = {
  readonly running: boolean
  readonly mode: 'standalone'
  readonly uploadEnabled: boolean
  readonly intervalSec: number
  readonly heartbeat: string | null
  readonly lastUpload: NexHubAutoSyncRecord | null
}

export type NexHubStatus = {
  readonly mode: 'standalone'
  readonly config: NexHubPublicConfig
  readonly availableTargets: readonly NexHubTargetSummary[]
  readonly detectedTargets: readonly string[]
  readonly installedCount: number
  readonly projects: readonly NexHubProjectSummary[]
  readonly registeredProjects: readonly NexHubRegisteredProject[]
  readonly autoSync: NexHubAutoSyncStatus
  readonly heartbeat: NexHubHeartbeatStatus
  readonly modelService: NexHubModelServicePublicConfig
  readonly sshSummary: {
    readonly count: number
    readonly verifiedCount: number
    readonly defaultName: string | null
  }
}

/** What the status bar needs; a cheap read unlike the full `NexHubStatus`. */
export type NexHubSummary = {
  readonly configured: boolean
  readonly serverHost: string | null
  readonly autoSyncRunning: boolean
  readonly heartbeatError: string | null
}

export type NexHubTokenUsageBatchSummary = {
  readonly attempted: number
  readonly accepted: number
  readonly updated: number
  readonly rejected: number
}

export type NexHubSyncOptions = {
  readonly dryRun?: boolean
  readonly sinceDays?: number
  readonly includeArtifacts?: boolean
  readonly sanitize?: boolean
  readonly reportTokens?: boolean
}

export type NexHubSyncSummary = {
  readonly action: 'sync'
  readonly mode: 'standalone'
  readonly dryRun: boolean
  readonly sanitized: boolean
  readonly sessions: {
    readonly scanned: number
    readonly pending: number
    readonly skippedSynced: number
    readonly skippedUnregistered: number
    readonly failed: number
    readonly uploaded: number
  }
  readonly artifacts: {
    readonly scanned: number
    readonly pending: number
    readonly skippedSynced: number
    readonly failed: number
    readonly uploaded: number
  }
  readonly skillHitsReported: number
  readonly tokenUsage: NexHubTokenUsageBatchSummary
  readonly errors: readonly string[]
}

export type NexHubDeployAssetsInput = {
  readonly kinds: readonly NexHubAssetKind[]
  readonly targets?: readonly string[]
  readonly dryRun?: boolean
}

export type NexHubMcpTargetOutcome = {
  readonly target: string
  readonly configPath: string
  readonly written: readonly string[]
  readonly removed: readonly string[]
  readonly skippedReason?: string
}

export type NexHubDeployAssetsOutcome = {
  readonly action: 'deploy-assets'
  readonly kinds: readonly NexHubAssetKind[]
  readonly targets: readonly string[]
  readonly dryRun: boolean
  readonly skills: {
    readonly installed: readonly string[]
    readonly skipped: readonly string[]
  }
  readonly rules: {
    readonly deployed: readonly string[]
    readonly skipped: readonly string[]
  }
  readonly agents: {
    readonly deployed: readonly string[]
    readonly skipped: readonly string[]
  }
  readonly mcp: readonly NexHubMcpTargetOutcome[]
  readonly errors: readonly string[]
}

export type NexHubInstallSkillInput = {
  readonly skill: string
  readonly targets?: readonly string[]
  readonly dryRun?: boolean
  readonly force?: boolean
}

export type NexHubInstallSkillOutcome = {
  readonly action: 'install'
  readonly skill: string
  readonly version: string
  readonly targets: readonly string[]
  readonly dryRun: boolean
  readonly deployedPaths: Readonly<Record<string, string>>
  readonly deployment: NexHubDeployment | null
}

export type NexHubRemoveSkillInput = {
  readonly skill: string
  readonly targets?: readonly string[]
  readonly dryRun?: boolean
}

export type NexHubRemoveSkillOutcome = {
  readonly action: 'remove'
  readonly skill: string
  readonly targets: readonly string[]
  readonly dryRun: boolean
  readonly removedPaths: readonly string[]
}

export type NexHubPreloadApi = {
  status: () => Promise<NexHubStatus>
  saveConfig: (input: SaveNexHubConfigInput) => Promise<NexHubPublicConfig>
  updateSettings: (input: UpdateNexHubSettingsInput) => Promise<NexHubPublicConfig>
  importLegacyConfig: () => Promise<NexHubPublicConfig>
  clearConfig: () => Promise<void>
  catalog: () => Promise<NexHubSkillCatalog>
  installedSkills: () => Promise<readonly NexHubDeployment[]>
  installSkill: (input: NexHubInstallSkillInput) => Promise<NexHubInstallSkillOutcome>
  removeSkill: (input: NexHubRemoveSkillInput) => Promise<NexHubRemoveSkillOutcome>
  deployAssets: (input: NexHubDeployAssetsInput) => Promise<NexHubDeployAssetsOutcome>
  sync: (options?: NexHubSyncOptions) => Promise<NexHubSyncSummary>
  autoSyncStatus: () => Promise<NexHubAutoSyncStatus>
  autoSyncAction: (action: 'start' | 'stop' | 'restart') => Promise<NexHubAutoSyncStatus>
  autoSyncLog: (lines?: number) => Promise<string>
  sendHeartbeat: () => Promise<NexHubHeartbeatStatus>
  selfCheck: () => Promise<NexHubSelfCheckReport>
  history: (limit?: number) => Promise<readonly NexHubExecutionRecord[]>
  localRecords: () => Promise<NexHubLocalRecordsSnapshot>
  registeredProjects: () => Promise<readonly NexHubRegisteredProject[]>
  registerProject: (input: RegisterNexHubProjectInput) => Promise<readonly NexHubRegisteredProject[]>
  unregisterProject: (projectPath: string) => Promise<readonly NexHubRegisteredProject[]>
  modelGet: () => Promise<NexHubModelServicePublicConfig>
  modelSave: (input: SaveNexHubModelServiceInput) => Promise<NexHubModelServicePublicConfig>
  modelClear: () => Promise<NexHubModelServicePublicConfig>
  modelTest: () => Promise<NexHubModelTestResult>
  sshList: () => Promise<NexHubSshListState>
  sshSave: (input: SaveNexHubSshConnectionInput) => Promise<NexHubSshSaveOutcome>
  sshDelete: (id: string) => Promise<NexHubSshDeleteOutcome>
  sshSetDefault: (id: string) => Promise<NexHubSshListState>
  sshTest: (id: string) => Promise<NexHubSshTestResult>
  sshSyncMcp: () => Promise<NexHubSshMcpSyncSummary>
  /** What an earlier built-in NexHub module left in this profile, and whether it was imported. */
  migrationStatus: () => Promise<MigrationStatus>
  /** Copies that data into plugin state; a document the plugin already has is kept. */
  runMigration: (input: MigrationInput) => Promise<MigrationResult>
}

/** The person confirms the server the old data belongs to before its key is imported. */
export type MigrationInput = {
  readonly confirmServerUrl: string
}

export type MigrationStatus = {
  readonly available: boolean
  readonly alreadyImported: boolean
  readonly serverUrl: string | null
  readonly counts: {
    readonly skills: number
    readonly projects: number
    readonly historyRecords: number
    readonly sshConnections: number
    readonly syncedFiles: number
  }
  readonly secretsToReenter: readonly MigrationSecret[]
}

export type MigrationSecret = 'API key' | 'model service API key' | 'SSH password'

export type MigrationResult = {
  readonly imported: readonly string[]
  readonly skipped: readonly string[]
  readonly secretsToReenter: readonly MigrationSecret[]
}
