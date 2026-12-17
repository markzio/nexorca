import type { AiVaultSession } from '../../shared/ai-vault/contracts/ai-vault-types'
import type {
  NexHubExecutionStatus,
  NexHubPreloadApi
} from '../../shared/nexhub/nexhub-types'
import type { NexHubCatalog } from './nexhub-catalog'
import type { NexHubConfigStore } from './nexhub-config-store'
import type { NexHubHeartbeatService } from './nexhub-heartbeat'
import type { NexHubExecutionHistory } from './nexhub-history'
import { collectNexHubLocalRecords } from './nexhub-local-records'
import type { NexHubModelService } from './nexhub-model-service'
import type { NexHubProjectRegistry } from './nexhub-project-registry'
import { runNexHubSelfCheck } from './nexhub-self-check'
import type { NexHubSshService } from './nexhub-ssh-service'
import type { NexHubSync } from './nexhub-sync'
import { detectAvailableTargets } from './nexhub-targets'

export type TrackedRunner = <T>(
  operation: string,
  fn: () => Promise<T>,
  describe: (result: T) => {
    readonly status: NexHubExecutionStatus
    readonly summary: string
    readonly error?: string
  }
) => Promise<T>

type WorkbenchApiSubset = Pick<
  NexHubPreloadApi,
  | 'sendHeartbeat'
  | 'selfCheck'
  | 'history'
  | 'localRecords'
  | 'registeredProjects'
  | 'registerProject'
  | 'unregisterProject'
  | 'modelGet'
  | 'modelSave'
  | 'modelClear'
  | 'modelTest'
  | 'sshList'
  | 'sshSave'
  | 'sshDelete'
  | 'sshSetDefault'
  | 'sshTest'
  | 'sshSyncMcp'
>

export function createNexHubWorkbenchApi(deps: {
  readonly homeDir: string
  readonly configStore: NexHubConfigStore
  readonly catalog: NexHubCatalog
  readonly projectRegistry: NexHubProjectRegistry
  readonly syncService: NexHubSync
  readonly history: NexHubExecutionHistory
  readonly heartbeat: NexHubHeartbeatService
  readonly modelService: NexHubModelService
  readonly sshService: NexHubSshService
  readonly scanSessionsFn: () => Promise<readonly AiVaultSession[]>
  readonly tracked: TrackedRunner
}): WorkbenchApiSubset {
  const {
    homeDir,
    configStore,
    catalog,
    projectRegistry,
    syncService,
    history,
    heartbeat,
    modelService,
    sshService,
    scanSessionsFn,
    tracked
  } = deps

  return {
    sendHeartbeat: () =>
      tracked(
        'heartbeat.send',
        () => heartbeat.sendNow(true),
        (res) => ({
          status: res.lastError ? 'failed' : 'success',
          summary: res.lastError
            ? `Heartbeat failed (${res.lastHttpStatus ?? 0})`
            : `Heartbeat accepted (HTTP ${res.lastHttpStatus ?? 200}, ${res.detectedClients.length} client(s))`,
          ...(res.lastError ? { error: res.lastError } : {})
        })
      ),
    selfCheck: () =>
      tracked(
        'diagnostics.selfCheck',
        async () => {
          const [config, installedSkills, detectedTargets, hbStatus, model, sshState] =
            await Promise.all([
              configStore.publicInfo(),
              catalog.installed().catch(() => []),
              detectAvailableTargets(homeDir),
              heartbeat.status(),
              modelService.get(),
              sshService.list()
            ])
          return runNexHubSelfCheck({
            homeDir,
            config,
            installedSkills,
            detectedTargets,
            heartbeat: hbStatus,
            modelService: model,
            sshState
          })
        },
        (report) => ({
          status: report.summary.error > 0 ? 'partial' : 'success',
          summary: `Self-check: ${report.summary.ok} ok, ${report.summary.warn} warn, ${report.summary.error} error`
        })
      ),
    history: (limit) => history.list(limit),
    localRecords: async () => {
      const [registeredProjects, driveMap, stored, sessions] = await Promise.all([
        projectRegistry.list(),
        projectRegistry.getDriveMap(),
        configStore.get().catch(() => null),
        scanSessionsFn().catch(() => [])
      ])
      return collectNexHubLocalRecords({
        syncStatePath: syncService.getSyncStatePath(),
        registeredProjects,
        driveMap,
        sanitize: stored?.sanitizeSessions ?? true,
        sessions
      })
    },
    registeredProjects: () => projectRegistry.list(),
    registerProject: (input) =>
      tracked(
        'project.register',
        () => projectRegistry.register(input),
        (list) => ({
          status: 'success',
          summary: `Registered project ${input.path} (${list.length} total)`
        })
      ),
    unregisterProject: (projectPath) =>
      tracked(
        'project.unregister',
        () => projectRegistry.unregister(projectPath),
        (list) => ({
          status: 'success',
          summary: `Unregistered project ${projectPath} (${list.length} remaining)`
        })
      ),
    modelGet: () => modelService.get(),
    modelSave: (input) =>
      tracked(
        'model.save',
        () => modelService.save(input),
        (res) => ({
          status: 'success',
          summary: `Saved model service ${res.model} (${res.protocol})`
        })
      ),
    modelClear: () =>
      tracked(
        'model.clear',
        () => modelService.clear(),
        () => ({ status: 'success', summary: 'Cleared model service configuration' })
      ),
    modelTest: () =>
      tracked(
        'model.test',
        () => modelService.testConnection(),
        (res) => ({
          status: res.connected ? 'success' : 'failed',
          summary: res.connected
            ? `Model test succeeded (${res.model} @ ${res.endpointHost}, ${res.durationMs}ms)`
            : `Model test failed (${res.model || 'unconfigured'})`,
          ...(res.error ? { error: res.error } : {})
        })
      ),
    sshList: () => sshService.list(),
    sshSave: (input) =>
      tracked(
        'ssh.save',
        () => sshService.save(input),
        (res) => ({
          status: res.mcpSync.targets.some((item) => !item.ok) ? 'partial' : 'success',
          summary: `Saved SSH ${res.connection.name} (${res.connection.user}@${res.connection.host}:${res.connection.port}); ${res.mcpSync.profiles.length} ssh-mcp profile(s)`
        })
      ),
    sshDelete: (id) =>
      tracked(
        'ssh.delete',
        () => sshService.remove(id),
        (res) => ({
          status: res.mcpSync.targets.some((item) => !item.ok) ? 'partial' : 'success',
          summary: `Deleted SSH ${res.deletedId}; ${res.mcpSync.profiles.length} ssh-mcp profile(s) remaining`
        })
      ),
    sshSetDefault: (id) => sshService.setDefault(id),
    sshTest: (id) =>
      tracked(
        'ssh.test',
        () => sshService.testConnection(id),
        (res) => ({
          status: res.keyVerified ? (res.errors.length > 0 ? 'partial' : 'success') : 'failed',
          summary: `${res.message} (${res.durationMs}ms)`,
          ...(res.errors.length > 0 ? { error: res.errors.join('; ') } : {})
        })
      ),
    sshSyncMcp: () =>
      tracked(
        'ssh.syncMcp',
        () => sshService.syncMcpProfiles(),
        (res) => ({
          status: res.targets.some((item) => !item.ok) ? 'partial' : 'success',
          summary: `Synced ${res.profiles.length} ssh-mcp profile(s) to ${res.targets.filter((item) => item.ok).length}/${res.targets.length} client(s)`
        })
      )
  }
}
