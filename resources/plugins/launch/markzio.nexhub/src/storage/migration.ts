import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  MigrationResult,
  MigrationSecret,
  MigrationStatus,
  NexHubChannel
} from '../contracts/nexhub-types'
import type { SecretVault } from './secret-vault'
import { SECRET_NAMES } from './secret-vault'
import { STATE_KEYS, type StateStore } from './state-store'
import { shardKey, type SyncStateEntry } from './sync-state-store'

/** Where the built-in NexHub module of older NexOrca releases kept its files, under the profile. */
const LEGACY_DIR = 'nexhub'
/** Marks a profile whose legacy files were imported; the old files stay for rollback. */
export const MIGRATION_KEY = 'migration'

/** The old secret encoding: OS-encrypted (`safe:`) cannot be read outside that app, Base64 (`plain:`) can. */
const LEGACY_PLAIN_PREFIX = 'plain:v1:'
const LEGACY_SAFE_PREFIX = 'safe:v1:'

export type LegacySnapshot = {
  readonly serverUrl: string | null
  readonly token: string | null
  readonly channel: NexHubChannel
  readonly skills: unknown
  readonly projects: unknown
  readonly history: unknown
  readonly modelService:
    | { readonly apiKey: string | null; readonly record: Record<string, unknown> }
    | null
  readonly sshConnections: readonly {
    readonly record: Record<string, unknown>
    readonly password: string | null
    readonly passwordUndecryptable: boolean
  }[]
  readonly syncState: readonly [string, SyncStateEntry][]
  readonly sshDefaultId: string | null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

async function readJson(dir: string, file: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(join(dir, file), 'utf8'))
  } catch {
    return null
  }
}

function legacyPlain(encoded: unknown): { value: string | null; undecryptable: boolean } {
  if (typeof encoded !== 'string' || !encoded) {
    return { value: null, undecryptable: false }
  }
  if (encoded.startsWith(LEGACY_PLAIN_PREFIX)) {
    return {
      value: Buffer.from(encoded.slice(LEGACY_PLAIN_PREFIX.length), 'base64').toString('utf8'),
      undecryptable: false
    }
  }
  return { value: null, undecryptable: encoded.startsWith(LEGACY_SAFE_PREFIX) }
}

/** Reads the legacy files without writing anything; null when the profile has none. */
export async function readLegacyState(legacyDir: string | null): Promise<LegacySnapshot | null> {
  if (!legacyDir) {
    return null
  }
  const [config, skills, projects, history, modelService, sshConnections, syncState] =
    await Promise.all([
      readJson(legacyDir, 'config.json'),
      readJson(legacyDir, 'installed-skills.json'),
      readJson(legacyDir, 'registered-projects.json'),
      readJson(legacyDir, 'execution-history.json'),
      readJson(legacyDir, 'model-service.json'),
      readJson(legacyDir, 'ssh-connections.json'),
      readJson(legacyDir, 'sync-state.json')
    ])
  if (
    config === null &&
    skills === null &&
    projects === null &&
    history === null &&
    modelService === null &&
    sshConnections === null &&
    syncState === null
  ) {
    return null
  }
  const configRecord = isRecord(config) ? config : {}
  const model = isRecord(modelService) ? modelService : null
  const sshList = isRecord(sshConnections) && Array.isArray(sshConnections.connections)
    ? sshConnections.connections.filter(isRecord)
    : []
  const files = isRecord(syncState) && isRecord(syncState.files) ? syncState.files : {}
  const syncEntries: [string, SyncStateEntry][] = []
  for (const [storyName, entry] of Object.entries(files)) {
    if (
      isRecord(entry) &&
      typeof entry.rawMd5 === 'string' &&
      typeof entry.encodedMd5 === 'string' &&
      typeof entry.uploadedAt === 'string'
    ) {
      syncEntries.push([
        storyName,
        {
          rawMd5: entry.rawMd5,
          encodedMd5: entry.encodedMd5,
          uploadedAt: entry.uploadedAt,
          ...(typeof entry.sourceVersion === 'string' ? { sourceVersion: entry.sourceVersion } : {})
        }
      ])
    }
  }
  return {
    serverUrl: typeof configRecord.serverUrl === 'string' ? configRecord.serverUrl : null,
    token: typeof configRecord.token === 'string' ? configRecord.token : null,
    channel: configRecord.channel === 'beta' ? 'beta' : 'stable',
    skills,
    projects,
    history,
    modelService:
      model && typeof model.model === 'string'
        ? { apiKey: legacyPlain(model.encryptedApiKey).value, record: model }
        : null,
    sshConnections: sshList.map((record) => {
      const password = legacyPlain(record.encryptedPassword)
      return { record, password: password.value, passwordUndecryptable: password.undecryptable }
    }),
    syncState: syncEntries,
    sshDefaultId:
      isRecord(sshConnections) && typeof sshConnections.defaultId === 'string'
        ? sshConnections.defaultId
        : null
  }
}

export function migrationStatus(
  legacy: LegacySnapshot | null,
  alreadyImported: boolean
): MigrationStatus {
  const secretsToReenter: MigrationSecret[] = []
  if (legacy?.modelService && !legacy.modelService.apiKey) {
    secretsToReenter.push('model service API key')
  }
  if (legacy?.sshConnections.some((conn) => conn.passwordUndecryptable)) {
    secretsToReenter.push('SSH password')
  }
  return {
    available: legacy !== null,
    alreadyImported,
    serverUrl: legacy?.serverUrl ?? null,
    counts: {
      skills: isRecord(legacy?.skills) && isRecord(legacy.skills.skills) ? Object.keys(legacy.skills.skills).length : 0,
      projects:
        isRecord(legacy?.projects) && Array.isArray(legacy.projects.projects)
          ? legacy.projects.projects.length
          : 0,
      historyRecords:
        isRecord(legacy?.history) && Array.isArray(legacy.history.records)
          ? legacy.history.records.length
          : 0,
      sshConnections: legacy?.sshConnections.length ?? 0,
      syncedFiles: legacy?.syncState.length ?? 0
    },
    secretsToReenter
  }
}

/**
 * Copies what the old module left behind into plugin state. Re-running it is safe: a document
 * the plugin already has is left alone and reported as skipped.
 */
export async function importLegacyState(input: {
  readonly legacy: LegacySnapshot
  readonly state: StateStore
  readonly vault: SecretVault
  readonly confirmServerUrl: string
}): Promise<MigrationResult> {
  const { legacy, state, vault } = input
  const imported: string[] = []
  const skipped: string[] = []
  const secretsToReenter: MigrationSecret[] = []

  if (legacy.serverUrl && legacy.token) {
    if (legacy.serverUrl !== input.confirmServerUrl) {
      skipped.push('connection: the server address was not confirmed')
    } else {
      const existing = await state.read(STATE_KEYS.config)
      if (existing === null) {
        await vault.store(SECRET_NAMES.connectionToken, legacy.token)
        await state.write(STATE_KEYS.config, {
          serverUrl: legacy.serverUrl,
          tokenRef: `secret:v1:${SECRET_NAMES.connectionToken}`,
          channel: legacy.channel,
          defaultTargets: [],
          autoSyncEnabled: false,
          autoSyncIntervalSec: 300,
          tokenSyncIntervalSec: 3600,
          envHeartbeatEnabled: true,
          envHeartbeatIntervalSec: 900,
          sanitizeSessions: true,
          reportTokenUsage: true,
          verifiedAt: null
        })
        imported.push('connection')
      } else {
        skipped.push('connection: already configured')
      }
    }
  }

  const documents: (readonly [string, unknown, string])[] = [
    [STATE_KEYS.skillsLedger, legacy.skills, 'installed skills'],
    [STATE_KEYS.registeredProjects, legacy.projects, 'registered projects'],
    [STATE_KEYS.history, legacy.history, 'execution history']
  ]
  for (const [key, legacyDoc, label] of documents) {
    if (legacyDoc === null) {
      continue
    }
    if ((await state.read(key)) !== null) {
      skipped.push(`${label}: already present`)
      continue
    }
    await state.write(key, legacyDoc)
    imported.push(label)
  }

  if (legacy.modelService) {
    const { apiKey, record } = legacy.modelService
    const existing = await state.read(STATE_KEYS.modelService)
    if (existing !== null) {
      skipped.push('model service: already configured')
    } else if (!apiKey) {
      skipped.push('model service: its API key was encrypted by the old app')
      secretsToReenter.push('model service API key')
    } else {
      const apiKeyRef = await vault.store(SECRET_NAMES.modelApiKey, apiKey)
      await state.write(STATE_KEYS.modelService, { ...record, apiKeyRef })
      imported.push('model service')
    }
  }

  if (legacy.sshConnections.length > 0) {
    const existing = await state.read(STATE_KEYS.sshConnections)
    if (existing !== null) {
      skipped.push('SSH connections: already present')
    } else {
      const connections: Record<string, unknown>[] = []
      let lostPassword = false
      for (const { record, password, passwordUndecryptable } of legacy.sshConnections) {
        if (typeof record.id !== 'string') {
          continue
        }
        const fields = Object.fromEntries(
          Object.entries(record).filter(([field]) => field !== 'encryptedPassword')
        )
        if (password) {
          connections.push({
            ...fields,
            passwordRef: await vault.store(SECRET_NAMES.sshPassword(record.id), password)
          })
        } else {
          lostPassword ||= passwordUndecryptable
          connections.push({ ...fields, passwordRef: null })
        }
      }
      await state.write(STATE_KEYS.sshConnections, {
        defaultId:
          typeof legacy.sshDefaultId === 'string' && connections.some((c) => c.id === legacy.sshDefaultId)
            ? legacy.sshDefaultId
            : (connections[0]?.id ?? null),
        connections
      })
      imported.push('SSH connections')
      if (lostPassword) {
        skipped.push('SSH passwords: they were encrypted by the old app')
        secretsToReenter.push('SSH password')
      }
    }
  }

  if (legacy.syncState.length > 0) {
    const shards = new Map<string, Record<string, SyncStateEntry>>()
    for (const [storyName, entry] of legacy.syncState) {
      const key = shardKey(storyName)
      shards.set(key, { ...(shards.get(key) ?? {}), [storyName]: entry })
    }
    let merged = 0
    for (const [key, entries] of shards) {
      const current = (await state.read<Record<string, SyncStateEntry>>(key)) ?? {}
      const next = { ...entries, ...current }
      merged += Object.keys(next).length - Object.keys(current).length
      await state.write(key, next)
    }
    if (merged > 0) {
      imported.push(`sync results (${merged})`)
    }
  }

  await state.write(MIGRATION_KEY, { importedAt: new Date().toISOString() })
  return { imported, skipped, secretsToReenter }
}

export function legacyStateDir(userDataPath: string | undefined): string | null {
  return userDataPath ? join(userDataPath, LEGACY_DIR) : null
}
