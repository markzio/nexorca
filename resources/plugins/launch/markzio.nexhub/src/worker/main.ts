import type { Disposable, HostCallError, JsonValue, OrcaWorkerApi } from 'orca/worker'
import type { PluginRequestInput, PluginRequestOutput } from 'orca/host'
import { createHostMcpReader, listHostProjects } from '../adapters/orca/projects'
import { scanHostSessions } from '../adapters/orca/sessions'
import { NEXHUB_WORKBENCH_METHODS, createNexHubService, type NexHubService } from '../core/nexhub-service'
import { PluginSecretVault } from '../storage/secret-vault'
import { legacyStateDir } from '../storage/migration'
import { PluginStateStore } from '../storage/state-store'

/** Matches `version` in orca-plugin.json; the heartbeat reports it. */
const PLUGIN_VERSION = '1.0.0'
const STATUS_ITEM = 'nexhub-status'

/** Requests after which the panel and the status bar hear that something changed. */
const STATE_CHANGING = new Set<string>([
  'nexhub.saveConfig',
  'nexhub.updateSettings',
  'nexhub.clearConfig',
  'nexhub.importLegacyConfig',
  'nexhub.installSkill',
  'nexhub.removeSkill',
  'nexhub.deployAssets',
  'nexhub.sync',
  'nexhub.autoSyncAction',
  'nexhub.sendHeartbeat',
  'nexhub.registerProject',
  'nexhub.unregisterProject',
  'nexhub.runMigration'
])

type WorkbenchName = (typeof NEXHUB_WORKBENCH_METHODS)[number]
type RequestName<K extends string> = `nexhub.${K}`

type WorkbenchHandlers = {
  [K in WorkbenchName]: (
    input: PluginRequestInput<RequestName<K>>
  ) => Promise<PluginRequestOutput<RequestName<K>>>
}

let service: NexHubService | null = null

/** The message is what the panel shows, so a plain error keeps it instead of a generic failure. */
function visibleError(error: unknown): unknown {
  if (error instanceof Error && typeof (error as HostCallError).code === 'string') {
    return error
  }
  return Object.assign(new Error(error instanceof Error ? error.message : String(error)), {
    code: 'action_failed'
  })
}

async function refreshStatusBar(orca: OrcaWorkerApi, current: NexHubService): Promise<void> {
  const summary = await current.summary().catch(() => null)
  if (!summary) {
    return
  }
  const text = !summary.configured
    ? 'NexHub · not configured'
    : ['NexHub', summary.serverHost, summary.autoSyncRunning ? 'auto-sync' : null]
        .filter(Boolean)
        .join(' · ')
  await orca.host
    .call('statusBar.update', {
      id: STATUS_ITEM,
      text,
      tone: !summary.configured ? 'neutral' : summary.heartbeatError ? 'warning' : 'success',
      tooltip:
        summary.heartbeatError ??
        (summary.configured ? 'NexHub is connected' : 'Open the NexHub panel to connect a server')
    })
    .catch(() => undefined)
}

function workbenchHandlers(current: NexHubService): WorkbenchHandlers {
  return {
    status: () => current.status(),
    saveConfig: (input) => current.saveConfig(input),
    updateSettings: (input) => current.updateSettings(input),
    importLegacyConfig: () => current.importLegacyConfig(),
    clearConfig: () => current.clearConfig(),
    catalog: () => current.catalog(),
    installedSkills: () => current.installedSkills(),
    installSkill: (input) => current.installSkill(input),
    removeSkill: (input) => current.removeSkill(input),
    deployAssets: (input) => current.deployAssets(input),
    sync: (options) => current.sync(options),
    autoSyncStatus: () => current.autoSyncStatus(),
    autoSyncAction: (action) => current.autoSyncAction(action),
    autoSyncLog: (lines) => current.autoSyncLog(lines),
    sendHeartbeat: () => current.sendHeartbeat(),
    selfCheck: () => current.selfCheck(),
    history: (limit) => current.history(limit),
    localRecords: () => current.localRecords(),
    registeredProjects: () => current.registeredProjects(),
    registerProject: (input) => current.registerProject(input),
    unregisterProject: (projectPath) => current.unregisterProject(projectPath),
    modelGet: () => current.modelGet(),
    modelSave: (input) => current.modelSave(input),
    modelClear: () => current.modelClear(),
    modelTest: () => current.modelTest(),
    sshList: () => current.sshList(),
    sshSave: (input) => current.sshSave(input),
    sshDelete: (id) => current.sshDelete(id),
    sshSetDefault: (id) => current.sshSetDefault(id),
    sshTest: (id) => current.sshTest(id),
    sshSyncMcp: () => current.sshSyncMcp(),
    migrationStatus: () => current.migrationStatus(),
    runMigration: (input) => current.runMigration(input)
  }
}

export default async function activate(orca: OrcaWorkerApi): Promise<void> {
  const host = orca.host
  const current = await createNexHubService({
    state: new PluginStateStore(orca.storage),
    vault: new PluginSecretVault(orca.secrets),
    host,
    hostApiVersion: orca.api,
    appVersion: PLUGIN_VERSION,
    listProjects: () => listHostProjects(host),
    scanSessions: () => scanHostSessions(host),
    readMcpServers: createHostMcpReader(host),
    legacyDir: legacyStateDir(process.env.ORCA_USER_DATA_PATH)
  })
  service = current

  // Why the cast: each handler is typed against its own request in the table; the host API takes
  // one name at a time and cannot be given a union of declared names.
  const handle = orca.panels.handle.bind(orca.panels) as (
    name: string,
    handler: (input: unknown) => Promise<JsonValue | undefined>
  ) => Disposable
  const announce = async (): Promise<void> => {
    await refreshStatusBar(orca, current)
    orca.panels.post('nexhub.statusChanged', { at: new Date().toISOString() })
  }

  handle('nexhub.environment', () => current.environment())
  const handlers = workbenchHandlers(current)
  for (const name of NEXHUB_WORKBENCH_METHODS) {
    const request = `nexhub.${name}` as const
    handle(request, async (input) => {
      try {
        // Why the cast: `name` is a union here, so the table indexes to a union of handlers.
        const output = await (handlers[name] as (input: unknown) => Promise<unknown>)(input)
        if (STATE_CHANGING.has(request)) {
          await announce()
        }
        return output as JsonValue
      } catch (error) {
        throw visibleError(error)
      }
    })
  }

  orca.commands.register('nexhub.syncNow', async () => {
    const result = await current.sync({ includeArtifacts: true })
    await announce()
    return `NexHub sync: ${result.sessions.uploaded} session(s) and ${result.artifacts.uploaded} artifact(s) uploaded, ${result.errors.length} error(s)`
  })
  orca.commands.register('nexhub.sendHeartbeat', async () => {
    const result = await current.sendHeartbeat()
    await announce()
    return result.lastError ? `NexHub heartbeat failed: ${result.lastError}` : 'NexHub heartbeat sent'
  })

  await current.start().catch((error) => {
    orca.log(`startup tasks not started: ${error instanceof Error ? error.message : String(error)}`)
  })
  await refreshStatusBar(orca, current)
}

export async function deactivate(): Promise<void> {
  service?.dispose()
  service = null
}
