/** A past agent session as the plugin sees it: metadata only; its transcript is read on demand. */
export type NexHubSessionMeta = {
  readonly id: string
  readonly agent: string
  readonly sessionId: string
  readonly title: string
  readonly cwd: string | null
  readonly branch: string | null
  readonly model: string | null
  readonly createdAt: string | null
  readonly updatedAt: string | null
  readonly modifiedAt: string
  readonly messageCount: number
  readonly totalTokens: number
  /** Changes whenever the transcript changes, or null when the host cannot tell. */
  readonly sourceVersion: string | null
  /** `local`, `ssh:…` or `runtime:…`; only local sessions can be exported. */
  readonly hostId: string
}

/** Reads transcripts through the host; `null` when the host cannot export one. */
export type SessionTranscriptReader = (
  session: NexHubSessionMeta
) => Promise<string | null>

export type SessionScan = {
  readonly supported: boolean
  /** Why sessions cannot be exported, when `supported` is false. */
  readonly reason: string | null
  readonly sessions: readonly NexHubSessionMeta[]
  readonly readTranscript: SessionTranscriptReader
}

export const UNSUPPORTED_SESSION_SCAN: SessionScan = Object.freeze({
  supported: false,
  reason: 'This Orca cannot export session transcripts.',
  sessions: Object.freeze([]) as readonly NexHubSessionMeta[],
  readTranscript: async () => null
}) as SessionScan
