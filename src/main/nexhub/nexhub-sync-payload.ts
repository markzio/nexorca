import { createHash } from 'node:crypto'
import type { AiVaultSession } from '../../shared/ai-vault/contracts/ai-vault-types'
import { redactSensitiveText } from './nexhub-sanitize'

export const NEX_BIN_BASE64_PREFIX = '__NEX_BIN_BASE64__:'

export type NexHubSkillHitEntry = {
  readonly skill_name: string
  readonly source_type: 'SESSION'
  readonly use_count: number
}

export type NexHubTokenUsageSummary = {
  readonly inputTokens: number
  readonly outputTokens: number
  readonly cacheReadTokens: number
  readonly cacheCreationTokens: number
  readonly totalTokens: number
  readonly isEstimated: boolean
  readonly model: string
}

export type NexHubTokenUsageSessionRow = {
  readonly provider: string
  readonly external_session_id: string
  readonly stat_date: string
  readonly model: string
  readonly input_tokens: number
  readonly output_tokens: number
  readonly cache_read_tokens: number
  readonly cache_creation_tokens: number
  readonly total_tokens: number
  readonly is_estimated: 0 | 1
  readonly started_at: string
  readonly ended_at: string
}

export type EncodedNexHubPayload = {
  readonly rawMd5: string
  readonly encodedMd5: string
  readonly encodedBytes: Uint8Array
}

export function mapAgentToSource(agent: string): string {
  const lowered = agent.trim().toLowerCase()
  if (lowered.includes('claude')) {
    return 'claude-code'
  }
  if (lowered.includes('codex') || lowered.includes('openai')) {
    return 'codex'
  }
  if (lowered.includes('cursor')) {
    return 'cursor'
  }
  if (lowered.includes('opencode')) {
    return 'opencode'
  }
  if (lowered.includes('codebuddy')) {
    return 'codebuddy'
  }
  if (lowered === 'dsh') {
    return 'dsh'
  }
  if (lowered.includes('qoder')) {
    return 'qoder'
  }
  if (lowered.includes('gemini') || lowered.includes('antigravity')) {
    return 'antigravity'
  }
  return 'nexorca'
}

export function mapSourceToTokenProvider(source: string): string | null {
  switch (source.trim().toLowerCase()) {
    case 'claude-code':
    case 'claude_code':
      return 'claude_code'
    case 'codex':
      return 'codex'
    case 'cursor':
      return 'cursor'
    case 'opencode':
      return 'opencode'
    case 'workbuddy':
      return 'workbuddy'
    case 'dsh':
      return 'dsh'
    case 'codebuddy':
      return 'codebuddy'
    default:
      return null
  }
}

export function formatStatDateShanghai(epochMs: number): string {
  const shifted = new Date(epochMs + 8 * 3_600_000)
  return shifted.toISOString().slice(0, 10)
}

export function extractSkillHitsFromText(
  text: string,
  knownSkillNames: ReadonlySet<string>
): NexHubSkillHitEntry[] {
  if (!text || knownSkillNames.size === 0) {
    return []
  }
  const counts = new Map<string, number>()
  const slashMatches = text.matchAll(/(?:^|[\s(`])\/([a-zA-Z0-9][a-zA-Z0-9._-]{1,63})\b/g)
  for (const match of slashMatches) {
    const name = match[1]
    if (name && knownSkillNames.has(name)) {
      counts.set(name, (counts.get(name) ?? 0) + 1)
    }
  }
  for (const skillName of knownSkillNames) {
    if (skillName.length < 3 || counts.has(skillName)) {
      continue
    }
    const marker = `"skill":"${skillName}"`
    const altMarker = `"skill": "${skillName}"`
    if (text.includes(marker) || text.includes(altMarker)) {
      counts.set(skillName, 1)
    }
  }
  return [...counts.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([skill_name, use_count]) => ({
      skill_name,
      source_type: 'SESSION' as const,
      use_count
    }))
}

export function serializeAiVaultSessionToJsonl(input: {
  readonly session: AiVaultSession
  readonly slug: string
  readonly sanitize: boolean
  readonly rawTranscriptText?: string | null
  readonly knownSkillNames: ReadonlySet<string>
}): {
  readonly storyName: string
  readonly source: string
  readonly rawBytes: Uint8Array
  readonly startedAt: string
  readonly updatedAt: string
  readonly lastModifiedMs: number
  readonly tokenUsage: NexHubTokenUsageSummary
  readonly skillHits: readonly NexHubSkillHitEntry[]
} {
  const { session, slug, sanitize, rawTranscriptText, knownSkillNames } = input
  const source = mapAgentToSource(session.agent)
  const startedAt = session.createdAt ?? session.modifiedAt ?? new Date().toISOString()
  const updatedAt = session.updatedAt ?? session.modifiedAt ?? startedAt
  const parsedUpdated = Date.parse(updatedAt)
  const lastModifiedMs = Number.isFinite(parsedUpdated) ? parsedUpdated : Date.now()
  const safeId = session.sessionId.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 120) || 'session'
  const storyName = `${source}/sessions/${slug}/${safeId}.jsonl`

  const metaLine = JSON.stringify({
    type: 'meta',
    source,
    tool: 'NexOrca',
    sessionId: session.sessionId,
    project_slug: slug,
    cwd: session.cwd ?? '',
    gitBranch: session.branch,
    started_at: startedAt,
    updated_at: updatedAt,
    message_count: session.messageCount,
    title: sanitize ? redactSensitiveText(session.title) : session.title,
    model: session.model ?? 'unknown',
    sanitized: sanitize
  })

  const lines: string[] = [metaLine]
  let combinedForSkillScan = ''

  if (rawTranscriptText && rawTranscriptText.trim().length > 0) {
    const rawLines = rawTranscriptText.split(/\r?\n/)
    for (const line of rawLines) {
      const trimmed = line.trim()
      if (!trimmed) {
        continue
      }
      const processed = sanitize ? redactSensitiveText(trimmed) : trimmed
      lines.push(processed)
      if (combinedForSkillScan.length < 256_000) {
        combinedForSkillScan += `${trimmed}\n`
      }
    }
  } else {
    for (const msg of session.previewMessages) {
      const role = msg.role === 'user' || msg.role === 'assistant' ? msg.role : 'assistant'
      const text = sanitize ? redactSensitiveText(msg.text) : msg.text
      combinedForSkillScan += `${msg.text}\n`
      lines.push(
        JSON.stringify({
          type: role,
          timestamp: msg.timestamp ?? updatedAt,
          message: {
            role,
            content: [{ type: 'text', text }]
          }
        })
      )
    }
  }

  const contentString = `${lines.join('\n')}\n`
  const rawBytes = Uint8Array.from(Buffer.from(contentString, 'utf8'))
  const reportedTotal = Math.max(0, Math.round(session.totalTokens || 0))
  const estimatedTotal = Math.max(1, Math.round(contentString.length / 4))
  const isEstimated = reportedTotal <= 0
  const totalTokens = isEstimated ? estimatedTotal : reportedTotal

  const tokenUsage: NexHubTokenUsageSummary = {
    inputTokens: Math.round(totalTokens * 0.65),
    outputTokens: totalTokens - Math.round(totalTokens * 0.65),
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    totalTokens,
    isEstimated,
    model: session.model ?? 'unknown'
  }

  return {
    storyName,
    source,
    rawBytes,
    startedAt,
    updatedAt,
    lastModifiedMs,
    tokenUsage,
    skillHits: extractSkillHitsFromText(combinedForSkillScan, knownSkillNames)
  }
}

export function encodeNexHubBinaryPayload(rawBytes: Uint8Array): EncodedNexHubPayload {
  const rawMd5 = createHash('md5').update(rawBytes).digest('hex')
  const encodedText = `${NEX_BIN_BASE64_PREFIX}${Buffer.from(rawBytes).toString('base64')}`
  const encodedBytes = Uint8Array.from(Buffer.from(encodedText, 'utf8'))
  const encodedMd5 = createHash('md5').update(encodedBytes).digest('hex')
  return { rawMd5, encodedMd5, encodedBytes }
}

export function buildNexHubUploadFormData(input: {
  readonly storyName: string
  readonly encoded: EncodedNexHubPayload
  readonly lastModifiedMs: number
  readonly source: string
  readonly externalSessionId?: string
  readonly tokenUsage?: NexHubTokenUsageSummary
  readonly skillHits?: readonly NexHubSkillHitEntry[]
}): FormData {
  const form = new FormData()
  const payloadBuffer = new ArrayBuffer(input.encoded.encodedBytes.byteLength)
  new Uint8Array(payloadBuffer).set(input.encoded.encodedBytes)
  form.set('file', new Blob([payloadBuffer], { type: 'application/octet-stream' }), input.storyName)
  form.set('file_name', input.storyName)
  form.set('md5', input.encoded.rawMd5)
  form.set('last_modified', String(Math.round(input.lastModifiedMs)))
  form.set('file_size', String(input.encoded.encodedBytes.byteLength))
  form.set('source', input.source)
  if (input.externalSessionId) {
    form.set('display_token_provider', mapSourceToTokenProvider(input.source) ?? input.source)
    form.set('display_token_external_session_id', input.externalSessionId)
  }
  if (input.tokenUsage) {
    form.set('display_token_total', String(input.tokenUsage.totalTokens))
    form.set('display_token_is_estimated', input.tokenUsage.isEstimated ? '1' : '0')
  }
  if (input.skillHits && input.skillHits.length > 0) {
    form.set('skill_hits_present', '1')
    form.set('skill_hits_json', JSON.stringify(input.skillHits))
  }
  return form
}
