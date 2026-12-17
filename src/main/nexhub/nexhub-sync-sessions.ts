import type { AiVaultSession } from '../../shared/ai-vault/contracts/ai-vault-types'
import {
  fetchRemoteMd5,
  resolveProjectSlug,
  tryReadTranscriptFile,
  uploadNexHubMultipart,
  type SyncStateEntry
} from './nexhub-sync-io'
import {
  buildNexHubUploadFormData,
  encodeNexHubBinaryPayload,
  formatStatDateShanghai,
  mapSourceToTokenProvider,
  serializeAiVaultSessionToJsonl,
  type NexHubTokenUsageSessionRow
} from './nexhub-sync-payload'

export type SessionSyncCounters = {
  scanned: number
  pending: number
  skippedSynced: number
  failed: number
  uploaded: number
}

export async function syncScannedSessions(input: {
  readonly fetchFn: typeof fetch
  readonly serverUrl: string
  readonly token: string
  readonly sessions: readonly AiVaultSession[]
  readonly defaultWorkspaceRoot: string
  readonly cutoffMs: number | null
  readonly backfillCutoffMs: number
  readonly sanitize: boolean
  readonly reportTokens: boolean
  readonly dryRun: boolean
  readonly knownSkillNames: ReadonlySet<string>
  readonly syncState: Record<string, SyncStateEntry>
  readonly errors: string[]
}): Promise<{
  readonly counters: SessionSyncCounters
  readonly tokenRows: NexHubTokenUsageSessionRow[]
  readonly touchedProjects: Set<string>
  readonly skillHitsReported: number
  readonly stateDirty: boolean
}> {
  const counters: SessionSyncCounters = {
    scanned: 0,
    pending: 0,
    skippedSynced: 0,
    failed: 0,
    uploaded: 0
  }
  const tokenRows: NexHubTokenUsageSessionRow[] = []
  const touchedProjects = new Set<string>()
  let skillHitsReported = 0
  let stateDirty = false

  for (const session of input.sessions) {
    if (session.messageCount <= 0 && session.previewMessages.length === 0) {
      continue
    }
    const updatedMs = Date.parse(session.updatedAt ?? session.modifiedAt ?? '')
    if (input.cutoffMs !== null && Number.isFinite(updatedMs) && updatedMs < input.cutoffMs) {
      continue
    }
    const workspaceRoot = session.cwd || input.defaultWorkspaceRoot
    const slug = await resolveProjectSlug(workspaceRoot)
    const rawTranscriptText = await tryReadTranscriptFile(session.filePath)
    const serialized = serializeAiVaultSessionToJsonl({
      session,
      slug,
      sanitize: input.sanitize,
      rawTranscriptText,
      knownSkillNames: input.knownSkillNames
    })

    counters.scanned++
    touchedProjects.add(slug)

    if (input.reportTokens && serialized.lastModifiedMs >= input.backfillCutoffMs) {
      const tokenProvider = mapSourceToTokenProvider(serialized.source)
      if (tokenProvider !== null && serialized.tokenUsage.totalTokens > 0) {
        tokenRows.push({
          provider: tokenProvider,
          external_session_id: session.sessionId.slice(0, 128),
          stat_date: formatStatDateShanghai(serialized.lastModifiedMs),
          model: serialized.tokenUsage.model.slice(0, 128),
          input_tokens: serialized.tokenUsage.inputTokens,
          output_tokens: serialized.tokenUsage.outputTokens,
          cache_read_tokens: serialized.tokenUsage.cacheReadTokens,
          cache_creation_tokens: serialized.tokenUsage.cacheCreationTokens,
          total_tokens: serialized.tokenUsage.totalTokens,
          is_estimated: serialized.tokenUsage.isEstimated ? 1 : 0,
          started_at: serialized.startedAt,
          ended_at: serialized.updatedAt
        })
      }
    }

    const encoded = encodeNexHubBinaryPayload(serialized.rawBytes)
    const cached = input.syncState[serialized.storyName]
    if (cached && cached.rawMd5 === encoded.rawMd5) {
      counters.skippedSynced++
      continue
    }
    const remoteMd5 = await fetchRemoteMd5(
      input.fetchFn,
      input.serverUrl,
      input.token,
      serialized.storyName
    )
    if (remoteMd5 !== null && (remoteMd5 === encoded.encodedMd5 || remoteMd5 === encoded.rawMd5)) {
      input.syncState[serialized.storyName] = {
        rawMd5: encoded.rawMd5,
        encodedMd5: encoded.encodedMd5,
        uploadedAt: new Date().toISOString()
      }
      stateDirty = true
      counters.skippedSynced++
      continue
    }

    counters.pending++
    if (input.dryRun) {
      continue
    }
    try {
      const form = buildNexHubUploadFormData({
        storyName: serialized.storyName,
        encoded,
        lastModifiedMs: serialized.lastModifiedMs,
        source: serialized.source,
        externalSessionId: session.sessionId,
        tokenUsage: serialized.tokenUsage,
        skillHits: serialized.skillHits
      })
      await uploadNexHubMultipart(input.fetchFn, input.serverUrl, input.token, form)
      counters.uploaded++
      skillHitsReported += serialized.skillHits.reduce((acc, item) => acc + item.use_count, 0)
      input.syncState[serialized.storyName] = {
        rawMd5: encoded.rawMd5,
        encodedMd5: encoded.encodedMd5,
        uploadedAt: new Date().toISOString()
      }
      stateDirty = true
    } catch (error) {
      counters.failed++
      input.errors.push(
        `${serialized.storyName}: ${error instanceof Error ? error.message : String(error)}`
      )
    }
  }

  return { counters, tokenRows, touchedProjects, skillHitsReported, stateDirty }
}
