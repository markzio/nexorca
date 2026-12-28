import { access } from 'node:fs/promises'
import type { NexHubSessionMeta, SessionScan } from '../contracts/session'
import type {
  NexHubAutoSyncRecord,
  NexHubAutoSyncStatus,
  NexHubProjectSummary,
  NexHubSyncOptions,
  NexHubSyncSummary
} from '../contracts/nexhub-types'
import type { StateStore } from '../storage/state-store'
import { readSyncState, writeSyncState } from '../storage/sync-state-store'
import type { NexHubCatalog } from './nexhub-catalog'
import { DEFAULT_AUTO_SYNC_INTERVAL_SEC, type NexHubConfigStore } from './nexhub-config-store'
import type { NexHubProjectRegistry } from './nexhub-project-registry'
import { syncProjectArtifacts, type ArtifactSyncCounters } from './nexhub-sync-artifacts'
import { reportTokenUsageBatch, resolveProjectSlug } from './nexhub-sync-io'
import { syncScannedSessions } from './nexhub-sync-sessions'

const MAX_LOG_LINES = 200
const TOKEN_USAGE_BACKFILL_DAYS = 7

export type SyncProjectDescriptor = {
  readonly projectId: string
  readonly title: string
  readonly path: string
}

export class NexHubSync {
  private readonly state: StateStore
  private readonly configStore: NexHubConfigStore
  private readonly catalog: NexHubCatalog
  private readonly projectRegistry: NexHubProjectRegistry
  private readonly listProjectsFn: () => Promise<readonly SyncProjectDescriptor[]>
  private readonly scanSessionsFn: () => Promise<SessionScan>
  private readonly fetchFn: typeof fetch

  private autoSyncTimer: ReturnType<typeof setInterval> | null = null
  private syncInFlight = false
  private heartbeat: string | null = null
  private lastUpload: NexHubAutoSyncRecord | null = null
  private readonly logLines: string[] = []

  constructor(options: {
    readonly state: StateStore
    readonly configStore: NexHubConfigStore
    readonly catalog: NexHubCatalog
    readonly projectRegistry: NexHubProjectRegistry
    readonly listProjects: () => Promise<readonly SyncProjectDescriptor[]>
    readonly scanSessions: () => Promise<SessionScan>
    readonly fetchFn?: typeof fetch
  }) {
    this.state = options.state
    this.configStore = options.configStore
    this.catalog = options.catalog
    this.projectRegistry = options.projectRegistry
    this.listProjectsFn = options.listProjects
    this.scanSessionsFn = options.scanSessions
    this.fetchFn = options.fetchFn ?? fetch
  }

  private appendLog(line: string): void {
    this.logLines.push(`[${new Date().toISOString()}] ${line}`)
    if (this.logLines.length > MAX_LOG_LINES) {
      this.logLines.splice(0, this.logLines.length - MAX_LOG_LINES)
    }
  }

  async listProjects(): Promise<NexHubProjectSummary[]> {
    const [projects, registeredProjects, driveMap] = await Promise.all([
      this.listProjectsFn(),
      this.projectRegistry.list().catch(() => []),
      this.projectRegistry.getDriveMap().catch(() => undefined)
    ])
    const summaries: NexHubProjectSummary[] = []
    for (const project of projects) {
      summaries.push({
        projectId: project.projectId,
        title: project.title,
        path: project.path,
        slug: await resolveProjectSlug(project.path, registeredProjects, driveMap),
        available: await pathExists(project.path)
      })
    }
    return summaries
  }

  async sync(options: NexHubSyncOptions = {}): Promise<NexHubSyncSummary> {
    const dryRun = options.dryRun === true
    const includeArtifacts = options.includeArtifacts === true
    const nowMillis = Date.now()
    const cutoffMs =
      options.sinceDays !== undefined && options.sinceDays > 0
        ? nowMillis - options.sinceDays * 86_400_000
        : null

    const stored = await this.configStore.get()
    const sanitize = options.sanitize ?? stored?.sanitizeSessions ?? true
    const reportTokens = options.reportTokens ?? stored?.reportTokenUsage ?? true
    const { serverUrl, token } = await this.configStore.requireConnection()

    const installedSkills = await this.catalog.installed().catch(() => [])
    const knownSkillNames = new Set(installedSkills.map((item) => item.name))

    const [registeredProjects, driveMap, scan, syncState] = await Promise.all([
      this.projectRegistry.list(),
      this.projectRegistry.getDriveMap(),
      this.scanSessionsFn(),
      readSyncState(this.state)
    ])

    const errors: string[] = []
    const backfillCutoffMs = nowMillis - (TOKEN_USAGE_BACKFILL_DAYS - 1) * 86_400_000
    // Why a visible error: a host that cannot export sessions must not look like a sync of zero sessions.
    let sessionRes: Awaited<ReturnType<typeof syncScannedSessions>>
    if (scan.supported) {
      sessionRes = await syncScannedSessions({
        fetchFn: this.fetchFn,
        serverUrl,
        token,
        sessions: scan.sessions,
        readTranscript: scan.readTranscript,
        registeredProjects,
        driveMap,
        cutoffMs,
        backfillCutoffMs,
        sanitize,
        reportTokens,
        dryRun,
        knownSkillNames,
        syncState,
        errors
      })
    } else {
      errors.push(`Sessions were not synced: ${scan.reason ?? 'this Orca cannot export sessions'}`)
      sessionRes = {
        counters: {
          scanned: 0,
          pending: 0,
          skippedSynced: 0,
          skippedUnregistered: 0,
          failed: 0,
          uploaded: 0
        },
        tokenRows: [],
        touchedProjects: new Set<string>(),
        skillHitsReported: 0,
        stateDirty: false
      }
    }

    let stateDirty = sessionRes.stateDirty
    let art: ArtifactSyncCounters = {
      scanned: 0,
      pending: 0,
      skippedSynced: 0,
      failed: 0,
      uploaded: 0
    }
    if (includeArtifacts) {
      const artifactRes = await syncProjectArtifacts({
        fetchFn: this.fetchFn,
        serverUrl,
        token,
        projects: registeredProjects.filter((project) => project.available),
        cutoffMs,
        dryRun,
        syncState,
        errors
      })
      art = artifactRes.counters
      stateDirty = stateDirty || artifactRes.stateDirty
    }

    const tokenUsage =
      !dryRun && reportTokens && sessionRes.tokenRows.length > 0
        ? await reportTokenUsageBatch(this.fetchFn, serverUrl, token, sessionRes.tokenRows)
        : { attempted: sessionRes.tokenRows.length, accepted: 0, updated: 0, rejected: 0 }

    if (stateDirty && !dryRun) {
      try {
        await writeSyncState(this.state, syncState)
      } catch (error) {
        errors.push(
          `Upload results could not be saved: ${error instanceof Error ? error.message : String(error)}`
        )
      }
    }
    const sess = sessionRes.counters
    if (!dryRun) {
      this.lastUpload = {
        at: new Date().toISOString(),
        uploaded: sess.uploaded + art.uploaded,
        projects: sessionRes.touchedProjects.size,
        errors: errors.length,
        skippedSynced: sess.skippedSynced + art.skippedSynced
      }
      this.appendLog(
        `sync done: uploaded=${sess.uploaded}+${art.uploaded} skipped=${sess.skippedSynced}+${art.skippedSynced} tokens=${tokenUsage.accepted}/${tokenUsage.attempted} errors=${errors.length}`
      )
    }

    return {
      action: 'sync',
      mode: 'standalone',
      dryRun,
      sanitized: sanitize,
      sessions: sess,
      artifacts: art,
      skillHitsReported: sessionRes.skillHitsReported,
      tokenUsage,
      errors
    }
  }

  async autoSyncStatus(): Promise<NexHubAutoSyncStatus> {
    const stored = await this.configStore.get().catch(() => null)
    return {
      running: this.autoSyncTimer !== null,
      mode: 'standalone',
      uploadEnabled: stored?.autoSyncEnabled ?? false,
      intervalSec: stored?.autoSyncIntervalSec ?? DEFAULT_AUTO_SYNC_INTERVAL_SEC,
      heartbeat: this.heartbeat,
      lastUpload: this.lastUpload
    }
  }

  private runAutoSyncTick(): void {
    this.heartbeat = new Date().toISOString()
    if (this.syncInFlight) {
      return
    }
    this.syncInFlight = true
    void this.sync({ includeArtifacts: true })
      .catch((error) => {
        this.appendLog(`auto-sync error: ${error instanceof Error ? error.message : String(error)}`)
      })
      .finally(() => {
        this.syncInFlight = false
      })
  }

  async startAutoSync(): Promise<NexHubAutoSyncStatus> {
    await this.configStore.requireConnection()
    await this.configStore.updateSettings({ autoSyncEnabled: true })
    if (this.autoSyncTimer) {
      clearInterval(this.autoSyncTimer)
      this.autoSyncTimer = null
    }
    const stored = await this.configStore.get()
    const intervalSec = stored?.autoSyncIntervalSec ?? DEFAULT_AUTO_SYNC_INTERVAL_SEC
    this.appendLog(`auto-sync started (interval=${intervalSec}s)`)
    this.autoSyncTimer = setInterval(() => this.runAutoSyncTick(), intervalSec * 1_000)
    this.runAutoSyncTick()
    return this.autoSyncStatus()
  }

  async stopAutoSync(): Promise<NexHubAutoSyncStatus> {
    if (this.autoSyncTimer) {
      clearInterval(this.autoSyncTimer)
      this.autoSyncTimer = null
      this.appendLog('auto-sync stopped')
    }
    await this.configStore.updateSettings({ autoSyncEnabled: false }).catch(() => {})
    return this.autoSyncStatus()
  }

  async autoSyncAction(action: 'start' | 'stop' | 'restart'): Promise<NexHubAutoSyncStatus> {
    return action === 'stop' ? this.stopAutoSync() : this.startAutoSync()
  }

  async startIfEnabled(): Promise<void> {
    const stored = await this.configStore.get().catch(() => null)
    if (!stored?.autoSyncEnabled) {
      return
    }
    await this.startAutoSync().catch((error) => {
      this.appendLog(
        `startup auto-sync skipped: ${error instanceof Error ? error.message : String(error)}`
      )
    })
  }

  autoSyncLog(lines = 50): string {
    const count = Math.max(1, Math.min(MAX_LOG_LINES, Math.round(lines)))
    return this.logLines.slice(-count).join('\n')
  }

  async rescheduleIfRunning(): Promise<void> {
    if (!this.autoSyncTimer) {
      return
    }
    const stored = await this.configStore.get().catch(() => null)
    const intervalSec = stored?.autoSyncIntervalSec ?? DEFAULT_AUTO_SYNC_INTERVAL_SEC
    clearInterval(this.autoSyncTimer)
    this.autoSyncTimer = setInterval(() => this.runAutoSyncTick(), intervalSec * 1_000)
    this.appendLog(`auto-sync rescheduled (interval=${intervalSec}s)`)
  }

  dispose(): void {
    if (this.autoSyncTimer) {
      clearInterval(this.autoSyncTimer)
      this.autoSyncTimer = null
    }
  }
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}
