import { randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import type { HostApi, HostApiVersion } from 'orca/host'
import type { SessionScan } from '../contracts/session'
import type {
  NexHubEnvironment,
  NexHubExecutionStatus,
  NexHubMcpServerConfig,
  NexHubPreloadApi,
  NexHubStatus,
  NexHubSummary
} from '../contracts/nexhub-types'
import {
  importLegacyState,
  migrationStatus,
  MIGRATION_KEY,
  readLegacyState
} from '../storage/migration'
import type { SecretVault } from '../storage/secret-vault'
import { STATE_KEYS, type StateStore } from '../storage/state-store'
import { NexHubCatalog } from './nexhub-catalog'
import { NexHubConfigStore } from './nexhub-config-store'
import { NexHubHeartbeatService } from './nexhub-heartbeat'
import { NexHubExecutionHistory } from './nexhub-history'
import { collectNexHubLocalRecords } from './nexhub-local-records'
import { NexHubModelService } from './nexhub-model-service'
import { NexHubProjectRegistry } from './nexhub-project-registry'
import { runNexHubSelfCheck } from './nexhub-self-check'
import { NexHubSshService } from './nexhub-ssh-service'
import { NexHubSkills } from './nexhub-skills'
import { NexHubSync, type SyncProjectDescriptor } from './nexhub-sync'
import { detectAvailableTargets, NEXHUB_TARGET_DEFINITIONS } from './nexhub-targets'

export type NexHubService = NexHubPreloadApi & {
  readonly environment: () => Promise<NexHubEnvironment>
  /** A light read for the status bar; `status` also probes installed clients. */
  readonly summary: () => Promise<NexHubSummary>
  readonly start: () => Promise<void>
  readonly dispose: () => void
}
/** Every workbench request, named as the panel calls it (`nexhub.<name>`). */
export const NEXHUB_WORKBENCH_METHODS = [
  'status',
  'saveConfig',
  'updateSettings',
  'importLegacyConfig',
  'clearConfig',
  'catalog',
  'installedSkills',
  'installSkill',
  'removeSkill',
  'deployAssets',
  'sync',
  'autoSyncStatus',
  'autoSyncAction',
  'autoSyncLog',
  'sendHeartbeat',
  'selfCheck',
  'history',
  'localRecords',
  'registeredProjects',
  'registerProject',
  'unregisterProject',
  'modelGet',
  'modelSave',
  'modelClear',
  'modelTest',
  'sshList',
  'sshSave',
  'sshDelete',
  'sshSetDefault',
  'sshTest',
  'sshSyncMcp',
  'migrationStatus',
  'runMigration'
] as const satisfies readonly (keyof NexHubPreloadApi)[]

export type NexHubServiceOptions = {
  readonly state: StateStore
  readonly vault: SecretVault
  readonly host: HostApi<'worker'>
  readonly hostApiVersion: HostApiVersion
  readonly homeDir?: string
  readonly nexHomeDir?: string
  readonly fetchFn?: typeof fetch
  readonly appVersion: string
  readonly listProjects: () => Promise<readonly SyncProjectDescriptor[]>
  readonly scanSessions: () => Promise<SessionScan>
  readonly readMcpServers: () => Promise<Readonly<Record<string, NexHubMcpServerConfig>>>
  /** Where an earlier built-in NexHub module kept its files; null when this profile has none. */
  readonly legacyDir?: string | null
}

/** The heartbeat's instance id: random once, kept in plugin state, so it does not depend on a profile path. */
async function instanceId(state: StateStore): Promise<string> {
  const stored = await state.read<{ readonly id: string }>(STATE_KEYS.instance)
  if (stored && /^[0-9a-f]{16}$/.test(stored.id)) {
    return stored.id
  }
  const created = { id: randomBytes(8).toString('hex') }
  await state.write(STATE_KEYS.instance, created)
  return created.id
}

export async function createNexHubService(options: NexHubServiceOptions): Promise<NexHubService> {
  const homeDir = options.homeDir ?? homedir()
  const state = options.state
  const host = options.host

  const configStore = new NexHubConfigStore(state, options.vault, {
    homeDir,
    nexHomeDir: options.nexHomeDir,
    fetchFn: options.fetchFn
  })
  const catalog = new NexHubCatalog(state, { configStore, fetchFn: options.fetchFn })
  const skills = new NexHubSkills({
    homeDir,
    catalog,
    configStore,
    readMcpServers: options.readMcpServers
  })
  const projectRegistry = new NexHubProjectRegistry({ state, homeDir })
  const syncService = new NexHubSync({
    state,
    configStore,
    catalog,
    projectRegistry,
    listProjects: options.listProjects,
    scanSessions: options.scanSessions,
    fetchFn: options.fetchFn
  })
  const history = new NexHubExecutionHistory(state)
  const heartbeat = new NexHubHeartbeatService({
    instanceId: await instanceId(state),
    appVersion: options.appVersion,
    configStore,
    getAutoSyncStatus: () => syncService.autoSyncStatus(),
    fetchFn: options.fetchFn
  })
  const modelService = new NexHubModelService(state, options.vault, { fetchFn: options.fetchFn })
  const sshService = new NexHubSshService({
    state,
    vault: options.vault,
    homeDir,
    configStore
  })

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

  const status = async (): Promise<NexHubStatus> => {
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
  }

  return {
    environment: async () => ({
      hostApi: { ...options.hostApiVersion },
      canExportSessions: host.has('agent.exportSession'),
      canReadHostMcp: host.has('mcp.listServers') && host.has('mcp.exportServers'),
      secretsProtection: host.has('secrets.protection')
        ? (await host.call('secrets.protection')).status
        : 'unavailable'
    }),
    summary: async () => {
      const [config, autoSync, hbStatus] = await Promise.all([
        configStore.publicInfo(),
        syncService.autoSyncStatus(),
        heartbeat.status()
      ])
      return {
        configured: config.configured,
        serverHost: config.serverUrl ? new URL(config.serverUrl).host : null,
        autoSyncRunning: autoSync.running,
        heartbeatError: hbStatus.lastError
      }
    },
    status,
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
      if (
        input.envHeartbeatEnabled !== undefined ||
        input.envHeartbeatIntervalSec !== undefined
      ) {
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
      const [registeredProjects, driveMap, stored, scan] = await Promise.all([
        projectRegistry.list(),
        projectRegistry.getDriveMap(),
        configStore.get().catch(() => null),
        options.scanSessions()
      ])
      return collectNexHubLocalRecords({
        state,
        registeredProjects,
        driveMap,
        sanitize: stored?.sanitizeSessions ?? true,
        sessions: scan.supported ? scan.sessions : [],
        readTranscript: scan.readTranscript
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
      ),
    migrationStatus: async () => {
      const [legacy, imported] = await Promise.all([
        readLegacyState(options.legacyDir ?? null),
        state.read(MIGRATION_KEY)
      ])
      return migrationStatus(legacy, imported !== null)
    },
    runMigration: async (input) => {
      const legacy = await readLegacyState(options.legacyDir ?? null)
      if (!legacy) {
        throw new Error('No data from an earlier NexOrca release was found.')
      }
      return tracked(
        'migration.import',
        () =>
          importLegacyState({
            legacy,
            state,
            vault: options.vault,
            confirmServerUrl: input.confirmServerUrl
          }),
        (res) => ({
          status: res.skipped.length > 0 ? 'partial' : 'success',
          summary: `Imported ${res.imported.join(', ') || 'nothing'}${res.skipped.length > 0 ? `; skipped ${res.skipped.join('; ')}` : ''}`,
          ...(res.secretsToReenter.length > 0
            ? { error: `Enter again: ${res.secretsToReenter.join(', ')}` }
            : {})
        })
      )
    },
    start: async () => {
      await syncService.startIfEnabled()
      await heartbeat.reschedule()
    },
    dispose: () => {
      heartbeat.stop()
      syncService.dispose()
    }
  }
}
