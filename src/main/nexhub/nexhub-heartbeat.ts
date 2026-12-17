import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { arch, hostname as osHostname, platform, release } from 'node:os'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import type {
  NexHubAutoSyncStatus,
  NexHubHeartbeatClientInfo,
  NexHubHeartbeatStatus
} from '../../shared/nexhub/nexhub-types'
import {
  DEFAULT_ENV_HEARTBEAT_INTERVAL_SEC,
  type NexHubConfigStore
} from './nexhub-config-store'

const execFileAsync = promisify(execFile)

const PROBE_TIMEOUT_MS = 2_000
const POST_TIMEOUT_MS = 10_000
const HEARTBEAT_PATH = '/api/heartbeat'
const AUTH_BACKOFF_BASE_SEC = 3_600
const AUTH_BACKOFF_MAX_SEC = 24 * 3_600
const VERSION_REGEX = /(\d+(?:\.\d+)+)/

const CLIENT_PROBE_COMMANDS: readonly { readonly name: string; readonly command: string }[] = [
  { name: 'cursor', command: 'cursor' },
  { name: 'vscode', command: 'code' },
  { name: 'claude-code', command: 'claude' },
  { name: 'codex', command: 'codex' },
  { name: 'dsh', command: 'dsh' },
  { name: 'antigravity', command: 'agy' }
]

export function computeHeartbeatInstanceId(host: string, statePath: string): string {
  return createHash('sha256')
    .update(`${host}\n${resolve(statePath)}`, 'utf8')
    .digest('hex')
    .slice(0, 16)
}

export function parseCommandVersion(text: string): string | null {
  const match = VERSION_REGEX.exec(text)
  return match?.[1] ?? null
}

async function detectOsInfo(): Promise<{
  readonly name: string
  readonly version: string
  readonly arch: string
  readonly environment: 'windows' | 'macos' | 'linux' | 'wsl'
}> {
  const plat = platform()
  const rawArch = arch()
  const normalizedArch = rawArch === 'x64' ? 'x86_64' : rawArch
  if (plat === 'win32') {
    return {
      name: `Windows ${release()}`.slice(0, 64),
      version: release().slice(0, 64),
      arch: normalizedArch.slice(0, 16),
      environment: 'windows'
    }
  }
  if (plat === 'darwin') {
    return {
      name: 'macOS',
      version: release().slice(0, 64),
      arch: normalizedArch.slice(0, 16),
      environment: 'macos'
    }
  }
  const procVersion = await readFile('/proc/version', 'utf8').catch(() => '')
  const isWsl = procVersion.toLowerCase().includes('microsoft')
  return {
    name: 'Linux',
    version: release().slice(0, 64),
    arch: normalizedArch.slice(0, 16),
    environment: isWsl ? 'wsl' : 'linux'
  }
}

async function probeSingleCommandVersion(command: string): Promise<string | null> {
  try {
    const isWin = platform() === 'win32'
    const file = isWin ? 'cmd.exe' : command
    const args = isWin ? ['/d', '/s', '/c', `${command} --version`] : ['--version']
    const { stdout, stderr } = await execFileAsync(file, args, {
      timeout: PROBE_TIMEOUT_MS,
      windowsHide: true,
      maxBuffer: 64 * 1024
    })
    return parseCommandVersion(stdout || stderr)
  } catch {
    return null
  }
}

export async function probeInstalledClients(): Promise<readonly NexHubHeartbeatClientInfo[]> {
  const results = await Promise.all(
    CLIENT_PROBE_COMMANDS.map(async ({ name, command }) => {
      const version = await probeSingleCommandVersion(command)
      return version ? { name, version } : null
    })
  )
  return results.filter((item): item is NexHubHeartbeatClientInfo => item !== null)
}

export class NexHubHeartbeatService {
  private readonly statePath: string
  private readonly appVersion: string
  private readonly configStore: NexHubConfigStore
  private readonly getAutoSyncStatus: () => Promise<NexHubAutoSyncStatus>
  private readonly fetchFn: typeof fetch
  private readonly probeClientsFn: () => Promise<readonly NexHubHeartbeatClientInfo[]>
  private readonly startedAtIso = new Date().toISOString()

  private timer: ReturnType<typeof setInterval> | null = null
  private inFlight = false
  private lastSentAt: string | null = null
  private lastHttpStatus: number | null = null
  private lastError: string | null = null
  private authFailures = 0
  private backoffUntilMs: number | null = null
  private cachedClients: readonly NexHubHeartbeatClientInfo[] = []
  private readonly instanceId: string

  constructor(options: {
    readonly stateDir: string
    readonly appVersion: string
    readonly configStore: NexHubConfigStore
    readonly getAutoSyncStatus: () => Promise<NexHubAutoSyncStatus>
    readonly fetchFn?: typeof fetch
    readonly probeClients?: () => Promise<readonly NexHubHeartbeatClientInfo[]>
  }) {
    this.statePath = resolve(options.stateDir, 'nexhub')
    this.appVersion = options.appVersion
    this.configStore = options.configStore
    this.getAutoSyncStatus = options.getAutoSyncStatus
    this.fetchFn = options.fetchFn ?? fetch
    this.probeClientsFn = options.probeClients ?? probeInstalledClients
    this.instanceId = computeHeartbeatInstanceId(osHostname(), this.statePath)
  }

  async status(): Promise<NexHubHeartbeatStatus> {
    const stored = await this.configStore.get().catch(() => null)
    return {
      enabled: stored?.envHeartbeatEnabled ?? true,
      intervalSec: stored?.envHeartbeatIntervalSec ?? DEFAULT_ENV_HEARTBEAT_INTERVAL_SEC,
      instanceId: this.instanceId,
      lastSentAt: this.lastSentAt,
      lastHttpStatus: this.lastHttpStatus,
      lastError: this.lastError,
      backoffUntil: this.backoffUntilMs ? new Date(this.backoffUntilMs).toISOString() : null,
      detectedClients: this.cachedClients
    }
  }

  async sendNow(manual = true): Promise<NexHubHeartbeatStatus> {
    if (this.inFlight) {
      return this.status()
    }
    if (!manual && this.backoffUntilMs && Date.now() < this.backoffUntilMs) {
      return this.status()
    }
    const stored = await this.configStore.get()
    if (!stored) {
      throw new Error('NexHub is not configured yet.')
    }

    this.inFlight = true
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), POST_TIMEOUT_MS)
    try {
      const [osInfo, clients, autoSync] = await Promise.all([
        detectOsInfo(),
        this.probeClientsFn().catch(() => [] as readonly NexHubHeartbeatClientInfo[]),
        this.getAutoSyncStatus()
      ])
      this.cachedClients = clients

      const lastUpload = autoSync.lastUpload
      const uploadHealth = {
        last_attempt_at: lastUpload?.at ?? null,
        last_success_at: lastUpload && lastUpload.errors === 0 ? lastUpload.at : null,
        last_failure_category: !autoSync.uploadEnabled
          ? 'disabled'
          : lastUpload && lastUpload.errors > 0
            ? 'unknown'
            : null
      }

      const payload = {
        schema_version: 1,
        instance_id: this.instanceId,
        hostname: osHostname().slice(0, 256),
        nex_home_path: this.statePath.slice(0, 256),
        nex: {
          installed_version: `nexorca-${this.appVersion}`.slice(0, 64),
          running_version: `nexorca-${this.appVersion}`.slice(0, 64),
          channel: stored.channel,
          seen_latest_version: null
        },
        nexlinker: { status: 'not_installed', version: null },
        os: osInfo,
        clients: clients.map((client) => ({
          name: client.name,
          evidence: 'version_cmd',
          version: client.version,
          detected_at: null
        })),
        daemon: {
          upload_enabled: autoSync.uploadEnabled,
          started_at: this.startedAtIso,
          pid: process.pid
        },
        upload: lastUpload
          ? {
              at: lastUpload.at,
              uploaded: lastUpload.uploaded,
              projects: lastUpload.projects,
              errors: lastUpload.errors,
              skipped_synced: lastUpload.skippedSynced
            }
          : null,
        upload_health: uploadHealth
      }

      const response = await this.fetchFn(`${stored.serverUrl}${HEARTBEAT_PATH}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-Key': stored.token
        },
        body: JSON.stringify(payload),
        signal: controller.signal
      })

      this.lastSentAt = new Date().toISOString()
      this.lastHttpStatus = response.status
      if (response.ok) {
        this.lastError = null
        this.authFailures = 0
        this.backoffUntilMs = null
      } else if (response.status === 401 || response.status === 403) {
        this.authFailures++
        const backoffSec = Math.min(
          AUTH_BACKOFF_BASE_SEC * 2 ** (this.authFailures - 1),
          AUTH_BACKOFF_MAX_SEC
        )
        this.backoffUntilMs = Date.now() + backoffSec * 1_000
        this.lastError = `Authentication rejected (HTTP ${response.status})`
      } else {
        const body = await response.text().catch(() => '')
        this.lastError = `HTTP ${response.status}${body ? `: ${body.slice(0, 120)}` : ''}`
      }
    } catch (error) {
      this.lastSentAt = new Date().toISOString()
      this.lastHttpStatus = 0
      this.lastError =
        error instanceof Error && error.name === 'AbortError'
          ? 'Heartbeat request timed out'
          : error instanceof Error
            ? error.message
            : String(error)
    } finally {
      clearTimeout(timeout)
      this.inFlight = false
    }
    return this.status()
  }

  async reschedule(): Promise<void> {
    this.stop()
    const stored = await this.configStore.get().catch(() => null)
    if (!stored || !stored.envHeartbeatEnabled) {
      return
    }
    const intervalSec = stored.envHeartbeatIntervalSec ?? DEFAULT_ENV_HEARTBEAT_INTERVAL_SEC
    this.timer = setInterval(() => {
      void this.sendNow(false).catch(() => {})
    }, intervalSec * 1_000)
    void this.sendNow(false).catch(() => {})
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }
}
