import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type {
  NexHubChannel,
  NexHubPublicConfig,
  SaveNexHubConfigInput,
  UpdateNexHubSettingsInput
} from '../contracts/nexhub-types'
import { SECRET_NAMES, maskNexHubSecret, type SecretVault } from '../storage/secret-vault'
import { STATE_KEYS, type StateStore } from '../storage/state-store'
import { isRecord } from './nexhub-catalog-parsers'
import {
  clampHeartbeatIntervalSec,
  clampIntervalSec,
  clampTokenSyncIntervalSec,
  DEFAULT_AUTO_SYNC_INTERVAL_SEC,
  DEFAULT_ENV_HEARTBEAT_INTERVAL_SEC,
  DEFAULT_TOKEN_SYNC_INTERVAL_SEC,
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
  private readonly legacyConfigPath: string
  private readonly fetchFn: typeof fetch

  constructor(
    private readonly state: StateStore,
    private readonly vault: SecretVault,
    options: { readonly homeDir?: string; readonly nexHomeDir?: string; readonly fetchFn?: typeof fetch } = {}
  ) {
    const home = options.homeDir ?? homedir()
    const legacyRoot = options.nexHomeDir ?? process.env.NEX_HOME ?? join(home, '.nex')
    this.legacyConfigPath = join(legacyRoot, 'config', 'nexhub.json')
    this.fetchFn = options.fetchFn ?? fetch
  }

  async get(): Promise<NexHubStoredConfig | null> {
    return normalizeStoredNexHubConfig(await this.state.read<unknown>(STATE_KEYS.config))
  }

  async token(): Promise<string | null> {
    const stored = await this.get()
    return stored === null ? null : this.vault.read(stored.tokenRef)
  }

  async requireConnection(): Promise<NexHubConnection> {
    const stored = await this.get()
    const token = stored === null ? null : await this.vault.read(stored.tokenRef)
    if (!stored || !token) {
      throw new Error('NexHub is not configured. Open the NexHub panel to enter the server URL and API key.')
    }
    return { serverUrl: stored.serverUrl, token, channel: stored.channel }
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

  private async toPublic(
    stored: NexHubStoredConfig | null,
    legacy: LegacyNexConfig | null
  ): Promise<NexHubPublicConfig> {
    const token = stored === null ? null : await this.vault.read(stored.tokenRef)
    return {
      configured: stored !== null,
      serverUrl: stored?.serverUrl ?? null,
      hasToken: token !== null,
      tokenHint: maskNexHubSecret(token),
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
    const enteredToken = input.token?.trim() ?? ''
    // Why: a saved key is never sent to a server it was not issued for.
    if (!enteredToken && existing && existing.serverUrl !== serverUrl) {
      throw new Error('Enter the API key for the new NexHub server.')
    }
    const token = enteredToken || (existing ? await this.vault.read(existing.tokenRef) : null)
    if (!token) {
      throw new Error('API key is required.')
    }
    const channel: NexHubChannel = input.channel ?? existing?.channel ?? 'stable'
    await this.verifyConnection(serverUrl, token, channel)
    const next: NexHubStoredConfig = {
      serverUrl,
      tokenRef: await this.vault.store(SECRET_NAMES.connectionToken, token),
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
    await this.state.write(STATE_KEYS.config, next)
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
    await this.state.write(STATE_KEYS.config, next)
    return this.toPublic(next, await this.readLegacy())
  }

  async importLegacy(): Promise<NexHubPublicConfig> {
    const legacy = await this.readLegacy()
    if (!legacy) {
      throw new Error('No valid NexHub config found in ~/.nex/config/nexhub.json.')
    }
    return this.save({ serverUrl: legacy.serverUrl, token: legacy.token, channel: legacy.channel })
  }

  async clear(): Promise<void> {
    const stored = await this.get()
    if (stored) {
      const name = stored.tokenRef.replace(/^secret:v1:/, '')
      await this.vault.remove(name).catch(() => undefined)
    }
    await this.state.remove(STATE_KEYS.config)
  }
}
