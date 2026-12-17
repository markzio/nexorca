import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { platform } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { promisify } from 'node:util'
import type { NexHubRegisteredProject } from '../../shared/nexhub/nexhub-types'
import { isRecord } from './nexhub-catalog-parsers'
import { buildProjectSlug } from './nexhub-targets'

const execFileAsync = promisify(execFile)
const DRIVE_MAP_TTL_MS = 60_000

export type DriveToUncMap = ReadonlyMap<string, string>

export type RegisteredProjectOwner = {
  readonly ownerPath: string
  readonly slug: string
  readonly displayName: string
}

let cachedDriveMap: { readonly at: number; readonly map: DriveToUncMap } | null = null

export async function readWindowsDriveToUncMap(): Promise<DriveToUncMap> {
  if (platform() !== 'win32') {
    return new Map()
  }
  if (cachedDriveMap && Date.now() - cachedDriveMap.at < DRIVE_MAP_TTL_MS) {
    return cachedDriveMap.map
  }
  const map = new Map<string, string>()
  try {
    const { stdout } = await execFileAsync(
      'reg.exe',
      ['query', 'HKCU\\Network', '/s', '/v', 'RemotePath'],
      { timeout: 2_000, windowsHide: true }
    )
    let currentDrive: string | null = null
    for (const rawLine of stdout.split(/\r?\n/)) {
      const line = rawLine.trim()
      const keyMatch = /^HKEY_CURRENT_USER\\Network\\([A-Za-z])$/i.exec(line)
      if (keyMatch?.[1]) {
        currentDrive = keyMatch[1].toLowerCase()
        continue
      }
      if (currentDrive) {
        const valMatch = /^RemotePath\s+REG_\w+\s+(.+)$/i.exec(line)
        if (valMatch?.[1]) {
          const unc = valMatch[1].trim().replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase()
          if (unc.startsWith('//')) {
            map.set(currentDrive, unc)
          }
          currentDrive = null
        }
      }
    }
  } catch {
    // Best-effort drive mapping lookup
  }
  cachedDriveMap = { at: Date.now(), map }
  return map
}

export function normalizeCanonicalPathKey(rawPath: string, driveMap?: DriveToUncMap): string {
  const trimmed = rawPath.trim()
  if (!trimmed) {
    return ''
  }
  let normalized = trimmed.replaceAll('\\', '/')
  const driveMatch = /^([A-Za-z]):(\/.*|$)/.exec(normalized)
  if (driveMatch?.[1]) {
    const letter = driveMatch[1].toLowerCase()
    const rest = driveMatch[2] ?? ''
    const uncRoot = driveMap?.get(letter)
    normalized = uncRoot ? `${uncRoot}${rest}` : `${letter}:${rest}`
  }
  return normalized.replace(/\/+$/, '').toLowerCase()
}

export function sanitizeSingleSegmentSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
}

async function readNexProjectMarker(
  dirPath: string
): Promise<{ readonly slug?: string; readonly initialized?: boolean } | null> {
  for (const fileName of ['nex-project.json', 'project.json']) {
    try {
      const raw = await readFile(join(dirPath, '.nex', fileName), 'utf8')
      const parsed: unknown = JSON.parse(raw.replace(/^\uFEFF/, ''))
      if (!isRecord(parsed)) {
        return { initialized: false }
      }
      const slug =
        typeof parsed.slug === 'string' && parsed.slug.trim()
          ? parsed.slug.trim()
          : typeof parsed.project_slug === 'string' && parsed.project_slug.trim()
            ? parsed.project_slug.trim()
            : undefined
      const initialized = typeof parsed.initialized === 'boolean' ? parsed.initialized : undefined
      return {
        ...(slug ? { slug } : {}),
        ...(initialized !== undefined ? { initialized } : {})
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
        continue
      }
      if (fileName === 'nex-project.json') {
        return { initialized: false }
      }
    }
  }
  return null
}

export async function findNexProjectMarkerSlug(startPath: string): Promise<string | null> {
  if (!startPath.trim()) {
    return null
  }
  let current = startPath
  for (let depth = 0; depth < 16; depth++) {
    const marker = await readNexProjectMarker(current)
    if (marker?.slug) {
      return marker.slug
    }
    const parent = dirname(current)
    if (!parent || parent === current) {
      break
    }
    current = parent
  }
  return null
}

export async function findRegisteredProjectOwner(input: {
  readonly cwd: string | null | undefined
  readonly registeredProjects: readonly NexHubRegisteredProject[]
  readonly driveMap?: DriveToUncMap
}): Promise<RegisteredProjectOwner | null> {
  const cwd = input.cwd?.trim()
  if (!cwd || input.registeredProjects.length === 0) {
    return null
  }
  const targetKey = normalizeCanonicalPathKey(cwd, input.driveMap)
  if (!targetKey) {
    return null
  }

  let best: { readonly rootKey: string; readonly project: NexHubRegisteredProject } | null = null
  for (const project of input.registeredProjects) {
    const rootKey = normalizeCanonicalPathKey(project.path, input.driveMap)
    if (!rootKey) {
      continue
    }
    if (targetKey === rootKey || targetKey.startsWith(`${rootKey}/`)) {
      if (!best || rootKey.length > best.rootKey.length) {
        best = { rootKey, project }
      }
    }
  }
  if (!best) {
    return null
  }

  let current = cwd
  let markerSlug: string | null = null
  for (let depth = 0; depth < 24; depth++) {
    const marker = await readNexProjectMarker(current)
    if (marker?.initialized === false) {
      return null
    }
    if (!markerSlug && marker?.slug) {
      markerSlug = marker.slug
    }
    if (normalizeCanonicalPathKey(current, input.driveMap) === best.rootKey) {
      break
    }
    const parent = dirname(current)
    if (!parent || parent === current) {
      break
    }
    current = parent
  }

  const slug =
    markerSlug ||
    best.project.slug.trim() ||
    sanitizeSingleSegmentSlug(basename(best.project.path)) ||
    buildProjectSlug(best.project.path)
  return {
    ownerPath: best.project.path,
    slug,
    displayName: best.project.displayName || slug
  }
}
