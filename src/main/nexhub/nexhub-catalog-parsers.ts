import type { NexHubSkillItem } from '../../shared/nexhub/nexhub-types'

export type OfficialAssetListItem = {
  readonly id: string
  readonly name: string
  readonly fileName: string
  readonly enabled: boolean
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

export function extractFilenameFromContentDisposition(
  header: string | null,
  fallback: string
): string {
  if (!header) {
    return fallback
  }
  const starMatch = /filename\*\s*=\s*UTF-8''([^;\r\n]+)/i.exec(header)
  if (starMatch?.[1]) {
    try {
      return decodeURIComponent(starMatch[1].trim())
    } catch {
      return starMatch[1].trim()
    }
  }
  const plainMatch = /filename\s*=\s*"?([^";\r\n]+)"?/i.exec(header)
  return plainMatch?.[1]?.trim() || fallback
}

export function parseSkillList(raw: unknown, source: 'official' | 'custom'): NexHubSkillItem[] {
  const candidateArray = Array.isArray(raw)
    ? raw
    : isRecord(raw) && Array.isArray(raw.results)
      ? raw.results
      : isRecord(raw) && Array.isArray(raw.skills)
        ? raw.skills
        : isRecord(raw) && Array.isArray(raw.items)
          ? raw.items
          : isRecord(raw) && Array.isArray(raw.data)
            ? raw.data
            : []
  const items: NexHubSkillItem[] = []
  for (const entry of candidateArray) {
    if (!isRecord(entry) || entry.enabled === false) {
      continue
    }
    const id = asString(entry.id) || asString(entry.skill_id) || asString(entry.name)
    if (!id) {
      continue
    }
    items.push({
      id,
      name: asString(entry.name) || id,
      version: asString(entry.version) || '1.0.0',
      description: asString(entry.description) || asString(entry.summary),
      source,
      author:
        asString(entry.author) || asString(entry.username) || asString(entry.owner) || undefined,
      sha256: asString(entry.sha256) || undefined,
      fileType: asString(entry.file_type) || asString(entry.fileType) || undefined,
      downloadUrl: asString(entry.download_url) || asString(entry.downloadUrl) || undefined
    })
  }
  return items
}

export function extractOfficialAssetList(raw: unknown): OfficialAssetListItem[] {
  const list = Array.isArray(raw)
    ? raw
    : isRecord(raw) && Array.isArray(raw.results)
      ? raw.results
      : isRecord(raw) && Array.isArray(raw.items)
        ? raw.items
        : isRecord(raw) && Array.isArray(raw.rules)
          ? raw.rules
          : isRecord(raw) && Array.isArray(raw.agents)
            ? raw.agents
            : isRecord(raw) && Array.isArray(raw.skills)
              ? raw.skills
              : []
  const out: OfficialAssetListItem[] = []
  for (const entry of list) {
    if (!isRecord(entry)) {
      continue
    }
    const id = asString(entry.id) || asString(entry.name)
    if (!id) {
      continue
    }
    out.push({
      id,
      name: asString(entry.name) || id,
      fileName: asString(entry.filename) || asString(entry.file_name) || asString(entry.name) || id,
      enabled: entry.enabled !== false
    })
  }
  return out
}
