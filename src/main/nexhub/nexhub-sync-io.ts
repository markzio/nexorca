import { access, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { NexHubRegisteredProject } from '../../shared/nexhub/nexhub-types'
import { isRecord } from './nexhub-catalog-parsers'
import {
  type DriveToUncMap,
  findNexProjectMarkerSlug,
  findRegisteredProjectOwner
} from './nexhub-project-registry'
import type { NexHubTokenUsageSessionRow } from './nexhub-sync-payload'
import { buildProjectSlug } from './nexhub-targets'

const MAX_ARTIFACT_FILE_BYTES = 5 * 1024 * 1024
const MAX_TRANSCRIPT_FILE_BYTES = 8 * 1024 * 1024
const MAX_ARTIFACT_FILES_PER_PROJECT = 500
const TOKEN_USAGE_BATCH_SIZE = 200
const COLLECTOR_VERSION = '1.0.0'

export type SyncStateEntry = {
  readonly rawMd5: string
  readonly encodedMd5: string
  readonly uploadedAt: string
}

export type WorkspaceArtifactEntry = {
  readonly storyName: string
  readonly filePath: string
  readonly mtimeMs: number
}

export async function resolveProjectSlug(
  workspaceRoot: string,
  registeredProjects?: readonly NexHubRegisteredProject[],
  driveMap?: DriveToUncMap
): Promise<string> {
  const markerSlug = await findNexProjectMarkerSlug(workspaceRoot)
  if (markerSlug) {
    return markerSlug
  }
  if (registeredProjects && registeredProjects.length > 0) {
    const owner = await findRegisteredProjectOwner({
      cwd: workspaceRoot,
      registeredProjects,
      driveMap
    })
    if (owner?.slug) {
      return owner.slug
    }
  }
  return buildProjectSlug(workspaceRoot)
}

export function isWorkspaceNoiseRelativePath(relPath: string): boolean {
  const normalized = relPath.replaceAll('\\', '/').replace(/^\/+/, '')
  const parts = normalized.split('/').filter(Boolean)
  const fileName = parts.at(-1) ?? ''
  if (!fileName) {
    return true
  }
  if (fileName.startsWith('._') || (fileName.startsWith('.session-') && fileName.endsWith('.time'))) {
    return true
  }
  const top = (parts[0] ?? '').toLowerCase()
  if (top === 'debug' || top === 'temp' || top === '.git' || top === 'node_modules') {
    return true
  }
  if (top === 'review') {
    return fileName.toLowerCase() !== 'ledger.json'
  }
  return false
}

export async function readSyncState(
  syncStatePath: string
): Promise<Record<string, SyncStateEntry>> {
  try {
    const raw = await readFile(syncStatePath, 'utf8')
    const parsed: unknown = JSON.parse(raw)
    if (!isRecord(parsed) || !isRecord(parsed.files)) {
      return {}
    }
    const out: Record<string, SyncStateEntry> = {}
    for (const [key, entry] of Object.entries(parsed.files)) {
      if (
        isRecord(entry) &&
        typeof entry.rawMd5 === 'string' &&
        typeof entry.encodedMd5 === 'string' &&
        typeof entry.uploadedAt === 'string'
      ) {
        out[key] = {
          rawMd5: entry.rawMd5,
          encodedMd5: entry.encodedMd5,
          uploadedAt: entry.uploadedAt
        }
      }
    }
    return out
  } catch {
    return {}
  }
}

export async function writeSyncState(
  syncStatePath: string,
  files: Record<string, SyncStateEntry>
): Promise<void> {
  await mkdir(dirname(syncStatePath), { recursive: true })
  await writeFile(syncStatePath, `${JSON.stringify({ version: 1, files }, null, 2)}\n`, 'utf8')
}

export async function fetchRemoteMd5(
  fetchFn: typeof fetch,
  serverUrl: string,
  token: string,
  storyName: string
): Promise<string | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15_000)
  try {
    const response = await fetchFn(
      `${serverUrl}/api/specstory/files/${encodeURIComponent(storyName)}`,
      {
        method: 'HEAD',
        headers: { 'X-API-Key': token },
        signal: controller.signal
      }
    )
    if (response.status !== 200) {
      return null
    }
    const md5 = response.headers.get('x-story-md5') ?? response.headers.get('etag')
    return md5 ? md5.replace(/^"|"$/g, '').trim() : null
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

export async function uploadNexHubMultipart(
  fetchFn: typeof fetch,
  serverUrl: string,
  token: string,
  form: FormData
): Promise<void> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 60_000)
  try {
    const response = await fetchFn(`${serverUrl}/api/specstory/files/upload/multipart/`, {
      method: 'POST',
      headers: { 'X-API-Key': token },
      body: form,
      signal: controller.signal
    })
    if (!response.ok) {
      const body = await response.text().catch(() => '')
      throw new Error(`HTTP ${response.status}${body ? `: ${body.slice(0, 180)}` : ''}`)
    }
  } finally {
    clearTimeout(timer)
  }
}

export async function reportTokenUsageBatch(
  fetchFn: typeof fetch,
  serverUrl: string,
  token: string,
  rows: readonly NexHubTokenUsageSessionRow[]
): Promise<{ attempted: number; accepted: number; updated: number; rejected: number }> {
  let accepted = 0
  let updated = 0
  let rejected = 0
  for (let offset = 0; offset < rows.length; offset += TOKEN_USAGE_BATCH_SIZE) {
    const chunk = rows.slice(offset, offset + TOKEN_USAGE_BATCH_SIZE)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 20_000)
    try {
      const response = await fetchFn(`${serverUrl}/api/usage/tokens/batch`, {
        method: 'POST',
        headers: { 'X-API-Key': token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ collector_version: COLLECTOR_VERSION, sessions: chunk }),
        signal: controller.signal
      })
      if (response.ok) {
        const parsed: unknown = await response.json().catch(() => null)
        if (isRecord(parsed)) {
          accepted += typeof parsed.accepted === 'number' ? parsed.accepted : 0
          updated += typeof parsed.updated === 'number' ? parsed.updated : 0
          rejected += typeof parsed.rejected === 'number' ? parsed.rejected : 0
        }
      } else {
        rejected += chunk.length
      }
    } catch {
      rejected += chunk.length
    } finally {
      clearTimeout(timer)
    }
  }
  return { attempted: rows.length, accepted, updated, rejected }
}

export async function collectWorkspaceArtifacts(
  workspaceRoot: string,
  slug: string
): Promise<WorkspaceArtifactEntry[]> {
  const artifactRoot = join(workspaceRoot, '.nex', 'workspace')
  try {
    await access(artifactRoot)
  } catch {
    return []
  }
  const collected: WorkspaceArtifactEntry[] = []
  const walk = async (dir: string, relPrefix: string): Promise<void> => {
    if (collected.length >= MAX_ARTIFACT_FILES_PER_PROJECT) {
      return
    }
    const names = await readdir(dir).catch(() => [] as string[])
    for (const name of names) {
      if (collected.length >= MAX_ARTIFACT_FILES_PER_PROJECT) {
        break
      }
      if (name === '.git' || name === 'node_modules' || name.startsWith('._')) {
        continue
      }
      const fullPath = join(dir, name)
      const rel = relPrefix ? `${relPrefix}/${name}` : name
      if (isWorkspaceNoiseRelativePath(rel)) {
        continue
      }
      const info = await stat(fullPath).catch(() => null)
      if (!info) {
        continue
      }
      if (info.isDirectory()) {
        await walk(fullPath, rel)
      } else if (info.isFile() && info.size > 0 && info.size <= MAX_ARTIFACT_FILE_BYTES) {
        collected.push({
          storyName: `nex/${slug}/workspace/${rel}`,
          filePath: fullPath,
          mtimeMs: info.mtimeMs
        })
      }
    }
  }
  await walk(artifactRoot, '')
  return collected
}

export async function tryReadTranscriptFile(filePath: string): Promise<string | null> {
  if (!filePath || !/\.(?:jsonl|json)$/i.test(filePath)) {
    return null
  }
  try {
    const info = await stat(filePath)
    if (!info.isFile() || info.size <= 0 || info.size > MAX_TRANSCRIPT_FILE_BYTES) {
      return null
    }
    return await readFile(filePath, 'utf8')
  } catch {
    return null
  }
}
