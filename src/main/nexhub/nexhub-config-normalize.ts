import type { NexHubChannel } from '../../shared/nexhub/nexhub-types'
import { isRecord } from './nexhub-catalog-parsers'
import { parseTargetList } from './nexhub-targets'

export const MIN_AUTO_SYNC_INTERVAL_SEC = 30
export const MAX_AUTO_SYNC_INTERVAL_SEC = 86_400
export const DEFAULT_AUTO_SYNC_INTERVAL_SEC = 300
export const MIN_TOKEN_SYNC_INTERVAL_SEC = 300
export const MAX_TOKEN_SYNC_INTERVAL_SEC = 86_400
export const DEFAULT_TOKEN_SYNC_INTERVAL_SEC = 3_600
export const MIN_ENV_HEARTBEAT_INTERVAL_SEC = 60
export const MAX_ENV_HEARTBEAT_INTERVAL_SEC = 1_800
export const DEFAULT_ENV_HEARTBEAT_INTERVAL_SEC = 900

export type NexHubStoredConfig = {
  readonly serverUrl: string
  readonly token: string
  readonly channel: NexHubChannel
  readonly defaultTargets: readonly string[]
  readonly autoSyncEnabled: boolean
  readonly autoSyncIntervalSec: number
  readonly tokenSyncIntervalSec: number
  readonly envHeartbeatEnabled: boolean
  readonly envHeartbeatIntervalSec: number
  readonly sanitizeSessions: boolean
  readonly reportTokenUsage: boolean
  readonly verifiedAt: number | null
}

export function normalizeServerUrl(raw: string): string | null {
  const trimmed = raw.trim().replace(/\/+$/, '')
  if (!trimmed) {
    return null
  }
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null
    }
    return parsed.toString().replace(/\/+$/, '')
  } catch {
    return null
  }
}

function clampRange(
  value: number | undefined,
  fallback: number,
  min: number,
  max: number
): number {
  if (value === undefined || !Number.isFinite(value)) {
    return fallback
  }
  return Math.min(max, Math.max(min, Math.round(value)))
}

export function clampIntervalSec(value: number | undefined): number {
  return clampRange(
    value,
    DEFAULT_AUTO_SYNC_INTERVAL_SEC,
    MIN_AUTO_SYNC_INTERVAL_SEC,
    MAX_AUTO_SYNC_INTERVAL_SEC
  )
}

export function clampTokenSyncIntervalSec(value: number | undefined): number {
  return clampRange(
    value,
    DEFAULT_TOKEN_SYNC_INTERVAL_SEC,
    MIN_TOKEN_SYNC_INTERVAL_SEC,
    MAX_TOKEN_SYNC_INTERVAL_SEC
  )
}

export function clampHeartbeatIntervalSec(value: number | undefined): number {
  return clampRange(
    value,
    DEFAULT_ENV_HEARTBEAT_INTERVAL_SEC,
    MIN_ENV_HEARTBEAT_INTERVAL_SEC,
    MAX_ENV_HEARTBEAT_INTERVAL_SEC
  )
}

export function maskToken(token: string): string {
  const trimmed = token.trim()
  if (trimmed.length <= 6) {
    return '••••'
  }
  return `••••${trimmed.slice(-4)}`
}

export function normalizeStoredNexHubConfig(raw: unknown): NexHubStoredConfig | null {
  if (!isRecord(raw)) {
    return null
  }
  const serverUrl = typeof raw.serverUrl === 'string' ? normalizeServerUrl(raw.serverUrl) : null
  const token = typeof raw.token === 'string' ? raw.token.trim() : ''
  if (!serverUrl || !token) {
    return null
  }
  const channel: NexHubChannel = raw.channel === 'beta' ? 'beta' : 'stable'
  const rawTargets = Array.isArray(raw.defaultTargets)
    ? raw.defaultTargets.filter((item): item is string => typeof item === 'string')
    : undefined
  return {
    serverUrl,
    token,
    channel,
    defaultTargets: parseTargetList(rawTargets),
    autoSyncEnabled: raw.autoSyncEnabled === true,
    autoSyncIntervalSec: clampIntervalSec(
      typeof raw.autoSyncIntervalSec === 'number' ? raw.autoSyncIntervalSec : undefined
    ),
    tokenSyncIntervalSec: clampTokenSyncIntervalSec(
      typeof raw.tokenSyncIntervalSec === 'number' ? raw.tokenSyncIntervalSec : undefined
    ),
    envHeartbeatEnabled: raw.envHeartbeatEnabled !== false,
    envHeartbeatIntervalSec: clampHeartbeatIntervalSec(
      typeof raw.envHeartbeatIntervalSec === 'number' ? raw.envHeartbeatIntervalSec : undefined
    ),
    sanitizeSessions: raw.sanitizeSessions !== false,
    reportTokenUsage: raw.reportTokenUsage !== false,
    verifiedAt: typeof raw.verifiedAt === 'number' ? raw.verifiedAt : null
  }
}
