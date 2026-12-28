import { homedir } from 'node:os'
import type {
  NexHubExecutionStatus,
  NexHubPreloadApi,
  NexHubStatus
} from '../../shared/nexhub/nexhub-types'
import { listAiVaultSessions } from '../ai-vault/listing/cached-session-list'
import { getCanonicalUserDataPath } from '../persistence/loading-store/user-data-path'
import { mainProcessState } from '../startup/main-process-state'
import { NexHubCatalog } from './nexhub-catalog'
import { NexHubConfigStore } from './nexhub-config-store'
import { NexHubHeartbeatService } from './nexhub-heartbeat'
import { NexHubExecutionHistory } from './nexhub-history'
import { NexHubModelService } from './nexhub-model-service'
import { readOrcaHostMcpServers } from './nexhub-orca-mcp'
import { NexHubProjectRegistry } from './nexhub-project-registry'
import { createNexHubWorkbenchApi } from './nexhub-service-workbench'
import { NexHubSkills } from './nexhub-skills'
import { NexHubSshService } from './nexhub-ssh-service'
import { NexHubSync, type SyncProjectDescriptor } from './nexhub-sync'
import { detectAvailableTargets, NEXHUB_TARGET_DEFINITIONS } from './nexhub-targets'

const FALLBACK_APP_VERSION = '1.4.214'

export type NexHubService = NexHubPreloadApi & {
  readonly startAutoSyncIfEnabled: () => Promise<void>
  readonly dispose: () => void
}

export function createNexHubService(options?: {
  readonly stateDir?: string
  readonly homeDir?: string
  readonly fetchFn?: typeof fetch
  readonly appVersion?: string
}): NexHubService {
  const stateDir = options?.stateDir ?? getCanonicalUserDataPath()
  const homeDir = options?.homeDir ?? homedir()
  const appVersion = options?.appVersion ?? process.env.npm_package_version ?? FALLBACK_APP_VERSION

  const configStore = new NexHubConfigStore({ stateDir, homeDir, fetchFn: options?.fetchFn })
  const catalog = new NexHubCatalog({ stateDir, configStore, fetchFn: options?.fetchFn })
  const skills = new NexHubSkills({
    homeDir,
    catalog,
    configStore,
    readMcpServers: readOrcaHostMcpServers
  })

  const listProjectsFn = async (): Promise<readonly SyncProjectDescriptor[]> => {
    const repos = mainProcessState.store?.getRepos() ?? []
    return repos.map((repo) => ({
      projectId: repo.id,
      title: repo.displayName ?? repo.path,
      path: repo.path
    }))
  }
  const scanSessionsFn = async () => {
    const res = await listAiVaultSessions({ limit: 200, force: true })
    return res.sessions
  }

  const projectRegistry = new NexHubProjectRegistry({ stateDir, homeDir })
  const syncService = new NexHubSync({
    stateDir,
    configStore,
    catalog,
    projectRegistry,
    fetchFn: options?.fetchFn,
    listProjects: listProjectsFn,
    scanSessions: scanSessionsFn
  })
  const history = new NexHubExecutionHistory(stateDir)
  const heartbeat = new NexHubHeartbeatService({
    stateDir,
    appVersion,
    configStore,
    getAutoSyncStatus: () => syncService.autoSyncStatus(),
    fetchFn: options?.fetchFn
  })
  const modelService = new NexHubModelService({ stateDir, fetchFn: options?.fetchFn })
  const sshService = new NexHubSshService({ stateDir, homeDir, configStore })

  async function tracked<T>(
    operation: string,
    fn: () => Promise<T>,
    describe: (result: T) => {
      readonly status: NexHubExecutionStatus
      readonly summary: string
      readonly error?: string
    }
  ): Promise<T> {
    const startedAtMs = Date.now()
    try {
      const result = await fn()
      const info = describe(result)
      await history.append({
        operation,
        status: info.status,
        startedAtMs,
        summary: info.summary,
        ...(info.error ? { error: info.error } : {})
      })
      return result
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      await history.append({
        operation,
        status: 'failed',
        startedAtMs,
        summary: `${operation} failed`,
        error: message
      })
      throw error
    }
  }

  const workbenchApi = createNexHubWorkbenchApi({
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
  })

  return {
    ...workbenchApi,
    status: async (): Promise<NexHubStatus> => {
      const [
        config,
        detectedTargets,
        installed,
        projects,
        registeredProjects,
        autoSync,
        hbStatus,
        model,
        ssh
      ] = await Promise.all([
        configStore.publicInfo(),
        detectAvailableTargets(homeDir),
        catalog.installed().catch(() => []),
        syncService.listProjects().catch(() => []),
        projectRegistry.list().catch(() => []),
        syncService.autoSyncStatus(),
        heartbeat.status(),
        modelService.get(),
        sshService.list()
      ])
      const detectedSet = new Set(detectedTargets)
      const defaultSsh = ssh.connections.find((conn) => conn.id === ssh.defaultId)
      return {
        mode: 'standalone',
        config,
        availableTargets: NEXHUB_TARGET_DEFINITIONS.map((def) => ({
          id: def.id,
          label: def.label,
          detected: detectedSet.has(def.id)
        })),
        detectedTargets,
        installedCount: installed.length,
        projects,
        registeredProjects,
        autoSync,
        heartbeat: hbStatus,
        modelService: model,
        sshSummary: {
          count: ssh.connections.length,
          verifiedCount: ssh.profiles.length,
          defaultName: defaultSsh?.name ?? null
        }
      }
    },
    saveConfig: (input) =>
      tracked(
        'config.save',
        async () => {
          const saved = await configStore.save(input)
          await heartbeat.reschedule()
          return saved
        },
        (saved) => ({
          status: 'success',
          summary: `Connected to ${saved.serverUrl ?? ''} (${saved.channel})`
        })
      ),
    updateSettings: async (input) => {
      const updated = await configStore.updateSettings(input)
      if (input.autoSyncIntervalSec !== undefined) {
        await syncService.rescheduleIfRunning()
      }
      if (input.envHeartbeatEnabled !== undefined || input.envHeartbeatIntervalSec !== undefined) {
        await heartbeat.reschedule()
      }
      return updated
    },
    importLegacyConfig: () =>
      tracked(
        'config.importLegacy',
        async () => {
          const saved = await configStore.importLegacy()
          await heartbeat.reschedule()
          return saved
        },
        (saved) => ({
          status: 'success',
          summary: `Imported ~/.nex credentials (${saved.serverUrl ?? ''})`
        })
      ),
    clearConfig: async () => {
      heartbeat.stop()
      await syncService.stopAutoSync().catch(() => {})
      await configStore.clear()
      await history.append({
        operation: 'config.clear',
        status: 'success',
        startedAtMs: Date.now(),
        summary: 'Disconnected from NexHub'
      })
    },
    catalog: () => catalog.catalog(),
    installedSkills: () => catalog.installed(),
    installSkill: (input) =>
      tracked(
        'skill.install',
        () => skills.installSkill(input),
        (res) => ({
          status: 'success',
          summary: `Installed ${res.skill}@${res.version} to ${res.targets.join(', ') || 'none'}`
        })
      ),
    removeSkill: (input) =>
      tracked(
        'skill.remove',
        () => skills.removeSkill(input),
        (res) => ({
          status: 'success',
          summary: `Removed ${res.skill} (${res.removedPaths.length} path(s))`
        })
      ),
    deployAssets: (input) =>
      tracked(
        'assets.deploy',
        () => skills.deployAssets(input),
        (res) => ({
          status: res.errors.length > 0 ? 'partial' : 'success',
          summary: `Synced [${res.kinds.join(', ')}] to ${res.targets.join(', ')} (skills=${res.skills.installed.length}, rules=${res.rules.deployed.length}, agents=${res.agents.deployed.length}, mcp=${res.mcp.length})`,
          ...(res.errors.length > 0 ? { error: res.errors.join('; ') } : {})
        })
      ),
    sync: (opts) =>
      tracked(
        opts?.dryRun ? 'sync.preview' : 'sync.run',
        () => syncService.sync(opts),
        (res) => ({
          status: res.errors.length > 0 ? 'partial' : 'success',
          summary: `Sessions ${res.sessions.uploaded}/${res.sessions.scanned} uploaded (${res.sessions.skippedSynced} synced, ${res.sessions.skippedUnregistered} unregistered), Artifacts ${res.artifacts.uploaded}/${res.artifacts.scanned}, Tokens ${res.tokenUsage.accepted}/${res.tokenUsage.attempted}`,
          ...(res.errors.length > 0 ? { error: res.errors.slice(0, 3).join('; ') } : {})
        })
      ),
    autoSyncStatus: () => syncService.autoSyncStatus(),
    autoSyncAction: (action) =>
      tracked(
        `autoSync.${action}`,
        () => syncService.autoSyncAction(action),
        (res) => ({
          status: 'success',
          summary: res.running
            ? `Auto-sync running (every ${res.intervalSec}s)`
            : 'Auto-sync stopped'
        })
      ),
    autoSyncLog: async (lines) => syncService.autoSyncLog(lines),
    startAutoSyncIfEnabled: async () => {
      await syncService.startIfEnabled()
      await heartbeat.reschedule()
    },
    dispose: () => {
      heartbeat.stop()
      syncService.dispose()
    }
  }
}

let singleton: NexHubService | null = null

export function getNexHubService(): NexHubService {
  singleton ??= createNexHubService()
  return singleton
}

export function disposeNexHubService(): void {
  singleton?.dispose()
  singleton = null
}
