import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import type {
  NexHubMcpServerConfig,
  NexHubMcpVariable,
  NexHubPreloadApi,
  NexHubStatus
} from '../../shared/nexhub/nexhub-types'
import { scanAiVaultSessions } from '../ai-vault/session-scanner'
import { botToolsPath } from '../bots/bot-tools-path'
import { mcpHostListFolder } from '../mcp-servers/mcp-host-list-folder'
import { getCanonicalUserDataPath } from '../persistence/loading-store/user-data-path'
import { mainProcessState } from '../startup/main-process-state'
import { NexHubCatalog } from './nexhub-catalog'
import { NexHubConfigStore } from './nexhub-config-store'
import { NexHubSkills } from './nexhub-skills'
import { NexHubSync, type SyncProjectDescriptor } from './nexhub-sync'
import { detectAvailableTargets, NEXHUB_TARGET_DEFINITIONS } from './nexhub-targets'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function toVars(obj: unknown): NexHubMcpVariable[] {
  if (!isRecord(obj)) {
    return []
  }
  const out: NexHubMcpVariable[] = []
  for (const [name, value] of Object.entries(obj)) {
    if (typeof value === 'string') {
      out.push({ name, value })
    }
  }
  return out
}

async function readOrcaHostMcpServers(): Promise<Record<string, NexHubMcpServerConfig>> {
  try {
    const raw = await readFile(botToolsPath(mcpHostListFolder()), 'utf8')
    const parsed: unknown = JSON.parse(raw)
    if (!isRecord(parsed) || !Array.isArray(parsed.servers)) {
      return {}
    }
    const result: Record<string, NexHubMcpServerConfig> = {}
    for (const entry of parsed.servers) {
      if (!isRecord(entry)) {
        continue
      }
      const name = typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim() : null
      if (!name) {
        continue
      }
      const enabled = entry.enabled !== false
      if (typeof entry.command === 'string' && entry.command.trim()) {
        const args = Array.isArray(entry.args)
          ? entry.args.filter((item): item is string => typeof item === 'string')
          : []
        result[name] = {
          enabled,
          transport: {
            type: 'stdio',
            command: entry.command.trim(),
            args,
            env: toVars(entry.env)
          }
        }
      } else if (typeof entry.url === 'string' && entry.url.trim()) {
        result[name] = {
          enabled,
          transport: {
            type: 'http',
            url: entry.url.trim(),
            headers: toVars(entry.headers)
          }
        }
      }
    }
    return result
  } catch {
    return {}
  }
}

export type NexHubService = NexHubPreloadApi & {
  readonly startAutoSyncIfEnabled: () => Promise<void>
  readonly dispose: () => void
}

export function createNexHubService(options?: {
  readonly stateDir?: string
  readonly homeDir?: string
  readonly fetchFn?: typeof fetch
}): NexHubService {
  const stateDir = options?.stateDir ?? getCanonicalUserDataPath()
  const homeDir = options?.homeDir ?? homedir()
  const configStore = new NexHubConfigStore({
    stateDir,
    homeDir,
    fetchFn: options?.fetchFn
  })
  const catalog = new NexHubCatalog({
    stateDir,
    configStore,
    fetchFn: options?.fetchFn
  })
  const skills = new NexHubSkills({
    homeDir,
    catalog,
    configStore,
    readMcpServers: readOrcaHostMcpServers
  })
  const syncService = new NexHubSync({
    stateDir,
    configStore,
    catalog,
    fetchFn: options?.fetchFn,
    listProjects: async (): Promise<readonly SyncProjectDescriptor[]> => {
      const repos = mainProcessState.store?.getRepos() ?? []
      return repos.map((repo) => ({
        projectId: repo.id,
        title: repo.displayName ?? repo.path,
        path: repo.path
      }))
    },
    scanSessions: async () => {
      const res = await scanAiVaultSessions({ limit: 200 })
      return res.sessions
    }
  })

  return {
    status: async (): Promise<NexHubStatus> => {
      const [config, detectedTargets, installed, projects, autoSync] = await Promise.all([
        configStore.publicInfo(),
        detectAvailableTargets(homeDir),
        catalog.installed().catch(() => []),
        syncService.listProjects().catch(() => []),
        syncService.autoSyncStatus()
      ])
      const detectedSet = new Set(detectedTargets)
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
        autoSync
      }
    },
    saveConfig: (input) => configStore.save(input),
    updateSettings: (input) => configStore.updateSettings(input),
    importLegacyConfig: () => configStore.importLegacy(),
    clearConfig: async () => {
      await syncService.stopAutoSync().catch(() => {})
      await configStore.clear()
    },
    catalog: () => catalog.catalog(),
    installedSkills: () => catalog.installed(),
    installSkill: (input) => skills.installSkill(input),
    removeSkill: (input) => skills.removeSkill(input),
    deployAssets: (input) => skills.deployAssets(input),
    sync: (opts) => syncService.sync(opts),
    autoSyncStatus: () => syncService.autoSyncStatus(),
    autoSyncAction: (action) => syncService.autoSyncAction(action),
    autoSyncLog: async (lines) => syncService.autoSyncLog(lines),
    startAutoSyncIfEnabled: () => syncService.startIfEnabled(),
    dispose: () => syncService.dispose()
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
