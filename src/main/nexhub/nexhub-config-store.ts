import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type {
  NexHubChannel,
  NexHubPublicConfig,
  SaveNexHubConfigInput,
  UpdateNexHubSettingsInput
} from '../../shared/nexhub/nexhub-types'
import { isRecord } from './nexhub-catalog-parsers'
import {
  clampHeartbeatIntervalSec,
  clampIntervalSec,
  clampTokenSyncIntervalSec,
  DEFAULT_AUTO_SYNC_INTERVAL_SEC,
  DEFAULT_ENV_HEARTBEAT_INTERVAL_SEC,
  DEFAULT_TOKEN_SYNC_INTERVAL_SEC,
  maskToken,
  normalizeServerUrl,
  normalizeStoredNexHubConfig,
  type NexHubStoredConfig
} from './nexhub-config-normalize'
import { parseTargetList } from './nexhub-targets'

export {
  DEFAULT_AUTO_SYNC_INTERVAL_SEC,
  DEFAULT_ENV_HEARTBEAT_INTERVAL_SEC,
  DEFAULT_TOKEN_SYNC_INTERVAL_SEC,
  MAX_AUTO_SYNC_INTERVAL_SEC,
  MAX_ENV_HEARTBEAT_INTERVAL_SEC,
  MAX_TOKEN_SYNC_INTERVAL_SEC,
  MIN_AUTO_SYNC_INTERVAL_SEC,
  MIN_ENV_HEARTBEAT_INTERVAL_SEC,
  MIN_TOKEN_SYNC_INTERVAL_SEC,
  type NexHubStoredConfig
} from './nexhub-config-normalize'

export type NexHubConnection = {
  readonly serverUrl: string
  readonly token: string
  readonly channel: NexHubChannel
}

type LegacyNexConfig = {
  readonly serverUrl: string
  readonly token: string
  readonly channel: NexHubChannel
}

export class NexHubConfigStore {
  private readonly nexhubDir: string
  private readonly configPath: string
  private readonly legacyConfigPath: string
  private readonly fetchFn: typeof fetch

  constructor(options: {
    readonly stateDir: string
    readonly homeDir?: string
    readonly nexHomeDir?: string
    readonly fetchFn?: typeof fetch
  }) {
    const home = options.homeDir ?? homedir()
    this.nexhubDir = join(options.stateDir, 'nexhub')
    this.configPath = join(this.nexhubDir, 'config.json')
    const legacyRoot = options.nexHomeDir ?? process.env.NEX_HOME ?? join(home, '.nex')
    this.legacyConfigPath = join(legacyRoot, 'config', 'nexhub.json')
    this.fetchFn = options.fetchFn ?? fetch
  }

  async get(): Promise<NexHubStoredConfig | null> {
    try {
      const raw = await readFile(this.configPath, 'utf8')
      return normalizeStoredNexHubConfig(JSON.parse(raw))
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
        return null
      }
      throw new Error(`Invalid NexHub config at ${this.configPath}: ${String(error)}`)
    }
  }

  async requireConnection(): Promise<NexHubConnection> {
    const stored = await this.get()
    if (!stored) {
      throw new Error('NexHub is not configured. Open Settings -> NexHub to enter URL and API key.')
    }
    return { serverUrl: stored.serverUrl, token: stored.token, channel: stored.channel }
  }

  private async readLegacy(): Promise<LegacyNexConfig | null> {
    try {
      const raw = await readFile(this.legacyConfigPath, 'utf8')
      const parsed: unknown = JSON.parse(raw)
      if (!isRecord(parsed)) {
        return null
      }
      const serverUrl =
        typeof parsed.server_url === 'string' ? normalizeServerUrl(parsed.server_url) : null
      const token = typeof parsed.token === 'string' ? parsed.token.trim() : ''
      if (!serverUrl || !token) {
        return null
      }
      return { serverUrl, token, channel: parsed.channel === 'beta' ? 'beta' : 'stable' }
    } catch {
      return null
    }
  }

  private async writeStored(config: NexHubStoredConfig): Promise<void> {
    await mkdir(this.nexhubDir, { recursive: true })
    await writeFile(this.configPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8')
  }

  private async verifyConnection(
    serverUrl: string,
    token: string,
    channel: NexHubChannel
  ): Promise<void> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 15_000)
    try {
      const url = `${serverUrl}/api/skills?channel=${encodeURIComponent(channel)}`
      const response = await this.fetchFn(url, {
        method: 'GET',
        headers: { 'X-API-Key': token },
        signal: controller.signal
      })
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          throw new Error(`NexHub rejected API key (HTTP ${response.status}).`)
        }
        throw new Error(`NexHub verification failed (HTTP ${response.status}).`)
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        throw new Error(`NexHub server ${serverUrl} timed out after 15s.`)
      }
      throw error
    } finally {
      clearTimeout(timer)
    }
  }

  private toPublic(
    stored: NexHubStoredConfig | null,
    legacy: LegacyNexConfig | null
  ): NexHubPublicConfig {
    return {
      configured: stored !== null,
      serverUrl: stored?.serverUrl ?? null,
      hasToken: stored !== null,
      tokenHint: stored ? maskToken(stored.token) : null,
      channel: stored?.channel ?? 'stable',
      defaultTargets: stored?.defaultTargets ?? [],
      autoSyncEnabled: stored?.autoSyncEnabled ?? false,
      autoSyncIntervalSec: stored?.autoSyncIntervalSec ?? DEFAULT_AUTO_SYNC_INTERVAL_SEC,
      tokenSyncIntervalSec: stored?.tokenSyncIntervalSec ?? DEFAULT_TOKEN_SYNC_INTERVAL_SEC,
      envHeartbeatEnabled: stored?.envHeartbeatEnabled ?? true,
      envHeartbeatIntervalSec:
        stored?.envHeartbeatIntervalSec ?? DEFAULT_ENV_HEARTBEAT_INTERVAL_SEC,
      sanitizeSessions: stored?.sanitizeSessions ?? true,
      reportTokenUsage: stored?.reportTokenUsage ?? true,
      verifiedAt: stored?.verifiedAt ?? null,
      hasLegacyNexConfig: legacy !== null,
      legacyServerUrl: legacy?.serverUrl ?? null
    }
  }

  async publicInfo(): Promise<NexHubPublicConfig> {
    const [stored, legacy] = await Promise.all([this.get(), this.readLegacy()])
    return this.toPublic(stored, legacy)
  }

  async save(input: SaveNexHubConfigInput): Promise<NexHubPublicConfig> {
    const existing = await this.get()
    const serverUrl = normalizeServerUrl(input.serverUrl)
    if (!serverUrl) {
      throw new Error('Invalid NexHub server URL. Must start with http:// or https://.')
    }
    const token = input.token?.trim() || existing?.token || ''
    if (!token) {
      throw new Error('API key is required.')
    }
    const channel: NexHubChannel = input.channel ?? existing?.channel ?? 'stable'
    await this.verifyConnection(serverUrl, token, channel)
    const next: NexHubStoredConfig = {
      serverUrl,
      token,
      channel,
      defaultTargets:
        input.defaultTargets !== undefined
          ? parseTargetList(input.defaultTargets)
          : (existing?.defaultTargets ?? []),
      autoSyncEnabled: input.autoSyncEnabled ?? existing?.autoSyncEnabled ?? false,
      autoSyncIntervalSec: clampIntervalSec(
        input.autoSyncIntervalSec ?? existing?.autoSyncIntervalSec
      ),
      tokenSyncIntervalSec: clampTokenSyncIntervalSec(
        input.tokenSyncIntervalSec ?? existing?.tokenSyncIntervalSec
      ),
      envHeartbeatEnabled: input.envHeartbeatEnabled ?? existing?.envHeartbeatEnabled ?? true,
      envHeartbeatIntervalSec: clampHeartbeatIntervalSec(
        input.envHeartbeatIntervalSec ?? existing?.envHeartbeatIntervalSec
      ),
      sanitizeSessions: input.sanitizeSessions ?? existing?.sanitizeSessions ?? true,
      reportTokenUsage: input.reportTokenUsage ?? existing?.reportTokenUsage ?? true,
      verifiedAt: Date.now()
    }
    await this.writeStored(next)
    return this.toPublic(next, await this.readLegacy())
  }

  async updateSettings(input: UpdateNexHubSettingsInput): Promise<NexHubPublicConfig> {
    const existing = await this.get()
    if (!existing) {
      throw new Error('NexHub is not configured yet.')
    }
    const next: NexHubStoredConfig = {
      ...existing,
      channel: input.channel ?? existing.channel,
      defaultTargets:
        input.defaultTargets !== undefined
          ? parseTargetList(input.defaultTargets)
          : existing.defaultTargets,
      autoSyncEnabled: input.autoSyncEnabled ?? existing.autoSyncEnabled,
      autoSyncIntervalSec: clampIntervalSec(
        input.autoSyncIntervalSec ?? existing.autoSyncIntervalSec
      ),
      tokenSyncIntervalSec: clampTokenSyncIntervalSec(
        input.tokenSyncIntervalSec ?? existing.tokenSyncIntervalSec
      ),
      envHeartbeatEnabled: input.envHeartbeatEnabled ?? existing.envHeartbeatEnabled,
      envHeartbeatIntervalSec: clampHeartbeatIntervalSec(
        input.envHeartbeatIntervalSec ?? existing.envHeartbeatIntervalSec
      ),
      sanitizeSessions: input.sanitizeSessions ?? existing.sanitizeSessions,
      reportTokenUsage: input.reportTokenUsage ?? existing.reportTokenUsage
    }
    await this.writeStored(next)
    return this.toPublic(next, await this.readLegacy())
  }

  async importLegacy(): Promise<NexHubPublicConfig> {
    const legacy = await this.readLegacy()
    if (!legacy) {
      throw new Error(`No valid legacy NexHub config found at ${this.legacyConfigPath}.`)
    }
    return this.save({ serverUrl: legacy.serverUrl, token: legacy.token, channel: legacy.channel })
  }

  async clear(): Promise<void> {
    await rm(this.configPath, { force: true })
  }
}
