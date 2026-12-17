import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  NexHubAssetPlatform,
  NexHubDeployment,
  NexHubSkillCatalog
} from '../../shared/nexhub/nexhub-types'
import {
  asString,
  extractFilenameFromContentDisposition,
  extractOfficialAssetList,
  isRecord,
  parseSkillList,
  type OfficialAssetListItem
} from './nexhub-catalog-parsers'
import type { NexHubConfigStore, NexHubConnection } from './nexhub-config-store'

export type { OfficialAssetListItem }

export type DownloadedAssetPayload = {
  readonly bytes: Uint8Array
  readonly fileName: string
  readonly contentType: string
}

export class NexHubCatalog {
  private readonly nexhubDir: string
  private readonly ledgerPath: string
  private readonly configStore: NexHubConfigStore
  private readonly fetchFn: typeof fetch

  constructor(options: {
    readonly stateDir: string
    readonly configStore: NexHubConfigStore
    readonly fetchFn?: typeof fetch
  }) {
    this.nexhubDir = join(options.stateDir, 'nexhub')
    this.ledgerPath = join(this.nexhubDir, 'installed-skills.json')
    this.configStore = options.configStore
    this.fetchFn = options.fetchFn ?? fetch
  }

  async connection(): Promise<NexHubConnection> {
    return this.configStore.requireConnection()
  }

  private async readLedgerMap(): Promise<Record<string, NexHubDeployment>> {
    try {
      const raw = await readFile(this.ledgerPath, 'utf8')
      const parsed: unknown = JSON.parse(raw)
      if (!isRecord(parsed) || !isRecord(parsed.skills)) {
        return {}
      }
      const out: Record<string, NexHubDeployment> = {}
      for (const [key, entry] of Object.entries(parsed.skills)) {
        if (!isRecord(entry) || typeof entry.id !== 'string' || typeof entry.name !== 'string') {
          continue
        }
        const targets = Array.isArray(entry.targets)
          ? entry.targets.filter((t): t is string => typeof t === 'string')
          : []
        const targetPaths: Record<string, string> = {}
        if (isRecord(entry.targetPaths)) {
          for (const [t, p] of Object.entries(entry.targetPaths)) {
            if (typeof p === 'string') {
              targetPaths[t] = p
            }
          }
        }
        out[key] = {
          id: entry.id,
          name: entry.name,
          version: asString(entry.version, '1.0.0'),
          source: entry.source === 'custom' ? 'custom' : 'official',
          installedAt: asString(entry.installedAt, new Date().toISOString()),
          targets,
          targetPaths,
          sha256: typeof entry.sha256 === 'string' ? entry.sha256 : undefined
        }
      }
      return out
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
        return {}
      }
      throw new Error(`Cannot read installed skills ledger: ${String(error)}`)
    }
  }

  private async writeLedgerMap(skills: Record<string, NexHubDeployment>): Promise<void> {
    await mkdir(this.nexhubDir, { recursive: true })
    await writeFile(this.ledgerPath, `${JSON.stringify({ version: 1, skills }, null, 2)}\n`, 'utf8')
  }

  async installed(): Promise<NexHubDeployment[]> {
    const map = await this.readLedgerMap()
    return Object.values(map).sort((a, b) => a.name.localeCompare(b.name))
  }

  async getInstalled(idOrName: string): Promise<NexHubDeployment | undefined> {
    const map = await this.readLedgerMap()
    return map[idOrName] ?? Object.values(map).find((item) => item.name === idOrName)
  }

  async recordInstalled(entry: NexHubDeployment): Promise<NexHubDeployment> {
    const map = await this.readLedgerMap()
    const existing = map[entry.id]
    const mergedTargets = [...new Set([...(existing?.targets ?? []), ...entry.targets])].sort()
    const mergedPaths = { ...existing?.targetPaths, ...entry.targetPaths }
    const next: NexHubDeployment = {
      ...entry,
      targets: mergedTargets,
      targetPaths: mergedPaths
    }
    map[entry.id] = next
    await this.writeLedgerMap(map)
    return next
  }

  async removeInstalled(
    id: string,
    removedTargets?: readonly string[]
  ): Promise<NexHubDeployment | undefined> {
    const map = await this.readLedgerMap()
    const existing = map[id]
    if (!existing) {
      return undefined
    }
    if (!removedTargets || removedTargets.length === 0) {
      delete map[id]
      await this.writeLedgerMap(map)
      return undefined
    }
    const removeSet = new Set(removedTargets)
    const remaining = existing.targets.filter((target) => !removeSet.has(target))
    if (remaining.length === 0) {
      delete map[id]
      await this.writeLedgerMap(map)
      return undefined
    }
    const nextPaths: Record<string, string> = {}
    for (const target of remaining) {
      const p = existing.targetPaths[target]
      if (p) {
        nextPaths[target] = p
      }
    }
    const updated: NexHubDeployment = { ...existing, targets: remaining, targetPaths: nextPaths }
    map[id] = updated
    await this.writeLedgerMap(map)
    return updated
  }

  private async fetchJson(url: string, token: string): Promise<unknown> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 20_000)
    try {
      const response = await this.fetchFn(url, {
        method: 'GET',
        headers: { 'X-API-Key': token },
        signal: controller.signal
      })
      if (!response.ok) {
        throw new Error(`NexHub request failed (${response.status}) for ${url}`)
      }
      return await response.json()
    } finally {
      clearTimeout(timer)
    }
  }

  private async downloadBinary(
    url: string,
    token: string,
    fallbackName: string
  ): Promise<DownloadedAssetPayload> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 60_000)
    try {
      const response = await this.fetchFn(url, {
        method: 'GET',
        headers: { 'X-API-Key': token },
        signal: controller.signal
      })
      if (!response.ok) {
        throw new Error(`NexHub download failed (${response.status}) for ${url}`)
      }
      const buffer = await response.arrayBuffer()
      return {
        bytes: new Uint8Array(buffer),
        fileName: extractFilenameFromContentDisposition(
          response.headers.get('content-disposition'),
          fallbackName
        ),
        contentType: response.headers.get('content-type') ?? 'application/octet-stream'
      }
    } finally {
      clearTimeout(timer)
    }
  }

  async catalog(): Promise<NexHubSkillCatalog> {
    const { serverUrl, token, channel } = await this.connection()
    const [officialRaw, customRaw] = await Promise.all([
      this.fetchJson(`${serverUrl}/api/skills?channel=${encodeURIComponent(channel)}`, token),
      this.fetchJson(`${serverUrl}/api/custom-tools/skills/catalog`, token).catch(() => [])
    ])
    return {
      official: parseSkillList(officialRaw, 'official'),
      custom: parseSkillList(customRaw, 'custom')
    }
  }

  async officialRules(platform: NexHubAssetPlatform): Promise<OfficialAssetListItem[]> {
    const { serverUrl, token, channel } = await this.connection()
    const raw = await this.fetchJson(
      `${serverUrl}/api/rules?platform=${encodeURIComponent(platform)}&channel=${encodeURIComponent(channel)}`,
      token
    )
    return extractOfficialAssetList(raw)
  }

  async officialAgents(platform: NexHubAssetPlatform): Promise<OfficialAssetListItem[]> {
    const { serverUrl, token, channel } = await this.connection()
    const raw = await this.fetchJson(
      `${serverUrl}/api/agents?platform=${encodeURIComponent(platform)}&channel=${encodeURIComponent(channel)}`,
      token
    )
    return extractOfficialAssetList(raw)
  }

  async downloadOfficialSkill(id: string): Promise<DownloadedAssetPayload> {
    const { serverUrl, token, channel } = await this.connection()
    const url = `${serverUrl}/api/skills/nex/${encodeURIComponent(id)}/download/?channel=${encodeURIComponent(channel)}`
    return this.downloadBinary(url, token, `${id}.tgz`)
  }

  async downloadCustomSkill(id: string): Promise<DownloadedAssetPayload> {
    const { serverUrl, token } = await this.connection()
    const url = `${serverUrl}/api/custom-tools/skills/${encodeURIComponent(id)}/download/`
    return this.downloadBinary(url, token, `${id}.tgz`)
  }

  async downloadOfficialRule(
    platform: NexHubAssetPlatform,
    id: string
  ): Promise<DownloadedAssetPayload> {
    const { serverUrl, token, channel } = await this.connection()
    const url = `${serverUrl}/api/rules/${encodeURIComponent(platform)}/${encodeURIComponent(id)}/download/?channel=${encodeURIComponent(channel)}`
    const fallbackName = id.startsWith('file-') ? id.slice(5) : `${id}.tgz`
    return this.downloadBinary(url, token, fallbackName)
  }

  async downloadOfficialAgent(
    platform: NexHubAssetPlatform,
    id: string
  ): Promise<DownloadedAssetPayload> {
    const { serverUrl, token, channel } = await this.connection()
    const url = `${serverUrl}/api/agents/${encodeURIComponent(platform)}/${encodeURIComponent(id)}/download/?channel=${encodeURIComponent(channel)}`
    const fallbackName = id.startsWith('file-') ? id.slice(5) : `${id}.tgz`
    return this.downloadBinary(url, token, fallbackName)
  }
}
