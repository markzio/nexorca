import { access, mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import type {
  NexHubRegisteredProject,
  RegisterNexHubProjectInput
} from '../../shared/nexhub/nexhub-types'
import { isRecord } from './nexhub-catalog-parsers'
import {
  type DriveToUncMap,
  findNexProjectMarkerSlug,
  normalizeCanonicalPathKey,
  readWindowsDriveToUncMap,
  sanitizeSingleSegmentSlug
} from './nexhub-project-paths'
import { buildProjectSlug } from './nexhub-targets'

export {
  type DriveToUncMap,
  findNexProjectMarkerSlug,
  findRegisteredProjectOwner,
  normalizeCanonicalPathKey,
  type RegisteredProjectOwner
} from './nexhub-project-paths'

type StoredLocalRegistry = {
  readonly projects: readonly {
    readonly slug: string
    readonly path: string
    readonly displayName: string
    readonly registeredAt: string
  }[]
  readonly ignoredLegacyKeys: readonly string[]
}

async function pathAccessible(targetPath: string): Promise<boolean> {
  try {
    await access(targetPath)
    return true
  } catch {
    return false
  }
}

export class NexHubProjectRegistry {
  private readonly localPath: string
  private readonly legacyProjectsPath: string
  private readonly driveMapFn: () => Promise<DriveToUncMap>

  constructor(options: {
    readonly stateDir: string
    readonly homeDir?: string
    readonly nexHomeDir?: string
    readonly readDriveMap?: () => Promise<DriveToUncMap>
  }) {
    const home = options.homeDir ?? homedir()
    const nexHome = options.nexHomeDir ?? process.env.NEX_HOME ?? join(home, '.nex')
    this.localPath = join(options.stateDir, 'nexhub', 'registered-projects.json')
    this.legacyProjectsPath = join(nexHome, 'projects.json')
    this.driveMapFn = options.readDriveMap ?? readWindowsDriveToUncMap
  }

  async getDriveMap(): Promise<DriveToUncMap> {
    return this.driveMapFn()
  }

  private async readLocal(): Promise<StoredLocalRegistry> {
    try {
      const raw = await readFile(this.localPath, 'utf8')
      const parsed: unknown = JSON.parse(raw)
      if (!isRecord(parsed)) {
        return { projects: [], ignoredLegacyKeys: [] }
      }
      const projects = Array.isArray(parsed.projects)
        ? parsed.projects
            .filter(
              (item): item is Record<string, unknown> =>
                isRecord(item) &&
                typeof item.slug === 'string' &&
                typeof item.path === 'string' &&
                item.path.trim().length > 0
            )
            .map((item) => ({
              slug: String(item.slug).trim(),
              path: String(item.path).trim(),
              displayName:
                typeof item.displayName === 'string' && item.displayName.trim()
                  ? item.displayName.trim()
                  : basename(String(item.path).trim()),
              registeredAt:
                typeof item.registeredAt === 'string'
                  ? item.registeredAt
                  : new Date().toISOString()
            }))
        : []
      const ignoredLegacyKeys = Array.isArray(parsed.ignoredLegacyKeys)
        ? parsed.ignoredLegacyKeys.filter((item): item is string => typeof item === 'string')
        : []
      return { projects, ignoredLegacyKeys }
    } catch {
      return { projects: [], ignoredLegacyKeys: [] }
    }
  }

  private async writeLocal(data: StoredLocalRegistry): Promise<void> {
    await mkdir(dirname(this.localPath), { recursive: true })
    await writeFile(this.localPath, `${JSON.stringify({ version: 1, ...data }, null, 2)}\n`, 'utf8')
  }

  private async readLegacyProjects(): Promise<
    readonly {
      readonly slug: string
      readonly path: string
      readonly displayName: string
      readonly registeredAt: string | null
    }[]
  > {
    try {
      const raw = await readFile(this.legacyProjectsPath, 'utf8')
      const parsed: unknown = JSON.parse(raw.replace(/^\uFEFF/, ''))
      if (!Array.isArray(parsed)) {
        return []
      }
      const out: {
        readonly slug: string
        readonly path: string
        readonly displayName: string
        readonly registeredAt: string | null
      }[] = []
      for (const entry of parsed) {
        if (
          !isRecord(entry) ||
          typeof entry.path !== 'string' ||
          !entry.path.trim() ||
          typeof entry.slug !== 'string' ||
          !entry.slug.trim()
        ) {
          continue
        }
        out.push({
          slug: entry.slug.trim(),
          path: entry.path.trim(),
          displayName:
            typeof entry.display_name === 'string' && entry.display_name.trim()
              ? entry.display_name.trim()
              : entry.slug.trim(),
          registeredAt: typeof entry.registered_at === 'string' ? entry.registered_at : null
        })
      }
      return out
    } catch {
      return []
    }
  }

  async list(): Promise<readonly NexHubRegisteredProject[]> {
    const [local, legacy, driveMap] = await Promise.all([
      this.readLocal(),
      this.readLegacyProjects(),
      this.driveMapFn()
    ])
    const ignored = new Set(local.ignoredLegacyKeys)
    const byKey = new Map<string, Omit<NexHubRegisteredProject, 'available'>>()

    for (const item of legacy) {
      const key = normalizeCanonicalPathKey(item.path, driveMap)
      if (!key || ignored.has(key)) {
        continue
      }
      byKey.set(key, {
        slug: item.slug,
        path: item.path,
        displayName: item.displayName,
        source: 'nex',
        registeredAt: item.registeredAt
      })
    }
    for (const item of local.projects) {
      const key = normalizeCanonicalPathKey(item.path, driveMap)
      if (!key) {
        continue
      }
      byKey.set(key, {
        slug: item.slug,
        path: item.path,
        displayName: item.displayName,
        source: 'nexorca',
        registeredAt: item.registeredAt
      })
    }

    const combined = [...byKey.values()]
    const withAvailability = await Promise.all(
      combined.map(async (item) => ({
        ...item,
        available: await pathAccessible(item.path)
      }))
    )
    return withAvailability.sort((a, b) => a.slug.localeCompare(b.slug))
  }

  async register(input: RegisterNexHubProjectInput): Promise<readonly NexHubRegisteredProject[]> {
    const rawPath = input.path.trim()
    if (!rawPath) {
      throw new Error('Project path is required.')
    }
    const resolvedPath =
      rawPath.startsWith('\\\\') || rawPath.startsWith('//') ? rawPath : resolve(rawPath)
    const driveMap = await this.driveMapFn()
    const key = normalizeCanonicalPathKey(resolvedPath, driveMap)
    const markerSlug = await findNexProjectMarkerSlug(resolvedPath)
    const slug =
      sanitizeSingleSegmentSlug(input.slug ?? '') ||
      markerSlug ||
      sanitizeSingleSegmentSlug(basename(resolvedPath)) ||
      buildProjectSlug(resolvedPath)
    const displayName = input.displayName?.trim() || basename(resolvedPath) || slug

    const local = await this.readLocal()
    const filtered = local.projects.filter(
      (item) => normalizeCanonicalPathKey(item.path, driveMap) !== key
    )
    const ignoredLegacyKeys = local.ignoredLegacyKeys.filter((item) => item !== key)
    await this.writeLocal({
      projects: [
        ...filtered,
        { slug, path: resolvedPath, displayName, registeredAt: new Date().toISOString() }
      ],
      ignoredLegacyKeys
    })
    return this.list()
  }

  async unregister(projectPath: string): Promise<readonly NexHubRegisteredProject[]> {
    const driveMap = await this.driveMapFn()
    const key = normalizeCanonicalPathKey(projectPath, driveMap)
    if (!key) {
      return this.list()
    }
    const [local, legacy] = await Promise.all([this.readLocal(), this.readLegacyProjects()])
    const remainingLocal = local.projects.filter(
      (item) => normalizeCanonicalPathKey(item.path, driveMap) !== key
    )
    const isLegacy = legacy.some((item) => normalizeCanonicalPathKey(item.path, driveMap) === key)
    const ignoredSet = new Set(local.ignoredLegacyKeys)
    if (isLegacy) {
      ignoredSet.add(key)
    }
    await this.writeLocal({
      projects: remainingLocal,
      ignoredLegacyKeys: [...ignoredSet]
    })
    return this.list()
  }
}
