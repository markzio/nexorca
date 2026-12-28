import { atom, plugin, set } from 'orca'
import type { PluginRequestInput, PluginRequestOutput, PluginRequests } from 'orca'
import type {
  NexHubDeployment,
  NexHubEnvironment,
  NexHubExecutionRecord,
  NexHubLocalRecordsSnapshot,
  NexHubSelfCheckReport,
  NexHubSkillCatalog,
  NexHubSshListState,
  NexHubStatus,
  NexHubSyncSummary,
  MigrationStatus
} from '../contracts/nexhub-types'
import type { Locale } from './i18n'

export type Tab =
  | 'overview'
  | 'connection'
  | 'assets'
  | 'projects'
  | 'sync'
  | 'model'
  | 'ssh'
  | 'diagnostics'

/** The maximum a request may take; a sync of many sessions or an SSH test is slow. */
const REQUEST_TIMEOUT_MS = 120_000

export const tab = atom<Tab>('ui.tab', 'overview')
export const locale = atom<Locale>('ui.locale', 'en')
export const status = atom<NexHubStatus | null>('ui.status', null)
export const environment = atom<NexHubEnvironment | null>('ui.environment', null)
/** The label of the request in flight, so a panel shows what it waits for. */
export const busy = atom<string | null>('ui.busy', null)
export const error = atom<string | null>('ui.error', null)
export const notice = atom<string | null>('ui.notice', null)
export const syncResult = atom<NexHubSyncSummary | null>('ui.syncResult', null)
export const selfCheck = atom<NexHubSelfCheckReport | null>('ui.selfCheck', null)
export const localRecords = atom<NexHubLocalRecordsSnapshot | null>('ui.localRecords', null)
export const catalog = atom<NexHubSkillCatalog | null>('ui.catalog', null)
export const installed = atom<readonly NexHubDeployment[]>('ui.installed', [])
export const sshState = atom<NexHubSshListState | null>('ui.sshState', null)
export const migration = atom<MigrationStatus | null>('ui.migration', null)
export const history = atom<readonly NexHubExecutionRecord[]>('ui.history', [])

/**
 * One workbench request. A failure is shown in the panel and answers `undefined`, so a caller
 * never continues as if the action had worked.
 */
export async function run<K extends keyof PluginRequests>(
  label: string,
  name: K,
  input: PluginRequestInput<K>
): Promise<PluginRequestOutput<K> | undefined> {
  set(busy, label)
  set(error, null)
  try {
    return await plugin.request(name, input, { timeoutMs: REQUEST_TIMEOUT_MS })
  } catch (cause) {
    set(error, cause instanceof Error ? cause.message : String(cause))
    return undefined
  } finally {
    set(busy, null)
  }
}

type StatusListener = (next: NexHubStatus, ssh: NexHubSshListState | null) => void
const statusListeners: StatusListener[] = []

/** Forms copy the loaded status into their drafts; registering here keeps that out of rendering. */
export function onStatusLoaded(listener: StatusListener): void {
  statusListeners.push(listener)
}

async function loadStatus(next: NexHubStatus, ssh: NexHubSshListState | null): Promise<void> {
  set(status, next)
  set(sshState, ssh)
  for (const listener of statusListeners) {
    listener(next, ssh)
  }
}

// Why each falls back: the catalog needs a connection, and a profile without legacy data has no migration.
const optionalTimeout = { timeoutMs: 10_000 } as const
const loadSsh = (): Promise<NexHubSshListState | null> =>
  plugin.request('nexhub.sshList', undefined, optionalTimeout).catch(() => null)
const loadMigration = (): Promise<MigrationStatus | null> =>
  plugin.request('nexhub.migrationStatus', undefined, optionalTimeout).catch(() => null)
const loadCatalog = (): Promise<NexHubSkillCatalog | null> =>
  plugin.request('nexhub.catalog', undefined, { timeoutMs: REQUEST_TIMEOUT_MS }).catch(() => null)
const loadInstalled = (): Promise<readonly NexHubDeployment[]> =>
  plugin.request('nexhub.installedSkills', undefined, optionalTimeout).catch(() => [])

/** Loads everything the panel shows without the person asking; heavier lists load on demand. */
export async function refresh(): Promise<void> {
  try {
    const [nextStatus, nextEnvironment, nextMigration] = await Promise.all([
      plugin.request('nexhub.status', undefined, { timeoutMs: REQUEST_TIMEOUT_MS }),
      plugin.request('nexhub.environment', undefined, { timeoutMs: 10_000 }),
      loadMigration()
    ])
    set(environment, nextEnvironment)
    set(migration, nextMigration)
    await loadStatus(nextStatus, await loadSsh())
  } catch (cause) {
    set(error, cause instanceof Error ? cause.message : String(cause))
  }
}

export async function refreshStatus(): Promise<void> {
  try {
    await loadStatus(
      await plugin.request('nexhub.status', undefined, { timeoutMs: REQUEST_TIMEOUT_MS }),
      await loadSsh()
    )
  } catch (cause) {
    set(error, cause instanceof Error ? cause.message : String(cause))
  }
}

/** The skill catalog needs a connection; without one the lists stay empty and the error is shown. */
export async function refreshCatalog(): Promise<void> {
  const [nextCatalog, nextInstalled] = await Promise.all([loadCatalog(), loadInstalled()])
  set(catalog, nextCatalog)
  set(installed, nextInstalled)
}
