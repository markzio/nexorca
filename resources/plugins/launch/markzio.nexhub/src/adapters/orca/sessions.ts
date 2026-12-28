import type { HostApi } from 'orca/host'
import type { NexHubSessionMeta, SessionScan } from '../../contracts/session'
import { UNSUPPORTED_SESSION_SCAN } from '../../contracts/session'
import { type ExtensionMethods, withExtensions } from './extensions'

type ExportPage = ExtensionMethods['agent.exportSession']['result']

/** The history API lists at most this many sessions, newest first. */
export const MAX_LISTED_SESSIONS = 200
/** One export page; kept well under the host's per-call limit. */
const EXPORT_PAGE_BYTES = 256 * 1024
/** Largest transcript the plugin uploads; a bigger one is reported, never cut. */
export const MAX_TRANSCRIPT_BYTES = 32 * 1024 * 1024

type SessionKey = { readonly sessionId: string; readonly agent: string }

/** One page, or null when the host refused or cannot answer. */
async function exportPage(
  ext: ReturnType<typeof withExtensions>,
  session: SessionKey,
  maxBytes: number,
  cursor?: string
): Promise<ExportPage | null> {
  try {
    return await ext.call('agent.exportSession', {
      sessionId: session.sessionId,
      agent: session.agent,
      ...(cursor ? { cursor } : {}),
      maxBytes
    })
  } catch {
    return null
  }
}

async function readTranscript(
  ext: ReturnType<typeof withExtensions>,
  session: NexHubSessionMeta
): Promise<string | null> {
  const parts: string[] = []
  let size = 0
  let cursor: string | undefined
  let version: string | null = null
  for (;;) {
    const page = await exportPage(ext, session, EXPORT_PAGE_BYTES, cursor)
    if (!page || page.truncated) {
      return null
    }
    if (version === null) {
      version = page.sourceVersion
    } else if (version !== page.sourceVersion) {
      // Why fail: pages of two revisions of one session would make a transcript that never existed.
      return null
    }
    parts.push(page.content)
    size += page.content.length
    if (size > MAX_TRANSCRIPT_BYTES) {
      return null
    }
    if (!page.nextCursor) {
      break
    }
    cursor = page.nextCursor
  }
  const text = parts.join('')
  return text.trim().length > 0 ? text : null
}

function iso(ms: number | null): string | null {
  return ms === null ? null : new Date(ms).toISOString()
}

/**
 * Past sessions through the host API only. A host without `agent.exportSession` can list
 * sessions but cannot place them in a project or read their text, so nothing is exported.
 */
export async function scanHostSessions(host: HostApi<'worker'>): Promise<SessionScan> {
  if (!host.has('agent.listSessions')) {
    return {
      ...UNSUPPORTED_SESSION_SCAN,
      reason: 'This Orca cannot list past agent sessions; Orca 1.4.259 or newer is needed.'
    }
  }
  if (!host.has('agent.exportSession')) {
    return {
      ...UNSUPPORTED_SESSION_SCAN,
      reason: 'This Orca cannot export session transcripts, so sessions are not uploaded.'
    }
  }
  const ext = withExtensions(host)
  const { sessions } = await host.call('agent.listSessions', { limit: MAX_LISTED_SESSIONS })
  const metas: NexHubSessionMeta[] = []
  for (const row of sessions) {
    // Why local only: the worker reads this computer; another host's sessions live on that host.
    if (row.hostId !== 'local' || row.messageCount <= 0) {
      continue
    }
    const page = await exportPage(ext, row, 0)
    if (!page) {
      continue
    }
    const updatedAt = iso(row.updatedAt)
    metas.push({
      id: `${row.agent}:${row.sessionId}`,
      agent: row.agent,
      sessionId: row.sessionId,
      title: row.title,
      cwd: page.cwd,
      branch: row.branch,
      model: page.model,
      createdAt: iso(row.createdAt),
      updatedAt,
      modifiedAt: updatedAt ?? new Date().toISOString(),
      messageCount: row.messageCount,
      totalTokens: row.totalTokens,
      sourceVersion: page.sourceVersion,
      hostId: row.hostId
    })
  }
  return {
    supported: true,
    reason: null,
    sessions: metas,
    readTranscript: (session) => readTranscript(ext, session)
  }
}
