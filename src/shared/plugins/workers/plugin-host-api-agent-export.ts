import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { pluginAgentSessionIdSchema } from './plugin-host-api-panel-methods'
import { spec, WORKER_ONLY } from './plugin-host-method-spec'

/** Host API 1.11: the transcript of one past session on this computer, one page at a time. */

export const PLUGIN_SESSION_EXPORT_PAGE_MAX_BYTES = 1024 * 1024
/** A larger transcript is refused rather than returned in part. */
export const PLUGIN_SESSION_EXPORT_MAX_BYTES = 64 * 1024 * 1024
export const PLUGIN_SESSION_EXPORT_CURSOR_MAX_LENGTH = 32
const PLUGIN_SESSION_PROVIDER_MAX_LENGTH = 128

const agentExportSessionParams = lazyZodSchema(() =>
  z.strictObject({
    /** The id `agent.listSessions` reports. */
    sessionId: pluginAgentSessionIdSchema,
    /** Narrows the lookup when two agents report the same id. */
    agent: z.string().min(1).max(PLUGIN_SESSION_PROVIDER_MAX_LENGTH).optional(),
    /** The `nextCursor` of the previous page. */
    cursor: z
      .string()
      .min(1)
      .max(PLUGIN_SESSION_EXPORT_CURSOR_MAX_LENGTH)
      .regex(/^\d+$/, 'cursor must come from a previous answer')
      .optional(),
    /** At most this many bytes of transcript; 0 answers with the metadata alone. */
    maxBytes: z.number().int().min(0).max(PLUGIN_SESSION_EXPORT_PAGE_MAX_BYTES).optional()
  })
)

const agentExportSessionResult = lazyZodSchema(() =>
  z.object({
    sessionId: z.string(),
    provider: z.string().max(PLUGIN_SESSION_PROVIDER_MAX_LENGTH),
    /** Changes whenever the transcript does, so a caller can tell pages of one revision apart. */
    sourceVersion: z.string().min(1).max(64),
    updatedAt: z.string().nullable(),
    /** The folder the session ran in; null when the session does not record one. */
    cwd: z.string().nullable(),
    model: z.string().nullable(),
    /** Transcript lines, never cut in the middle of a line. */
    content: z.string().max(PLUGIN_SESSION_EXPORT_PAGE_MAX_BYTES),
    /** Pass back for the next page; null after the last. */
    nextCursor: z.string().nullable(),
    /** The transcript is longer than the host exports, so `content` stops short of its end. */
    truncated: z.boolean()
  })
)

export const PLUGIN_AGENT_EXPORT_API = {
  'agent.exportSession': spec({
    summary:
      "The transcript of one past session from this computer's Agent Session History, one page at a time: the session's folder, model and revision, and its lines. The session is named by the `sessionId` `agent.listSessions` reports, never by a file path. `cursor` continues a read and `sourceVersion` changes whenever the transcript does. The conversation itself is what this method hands out.",
    since: 11,
    scope: 'any-workspace',
    // Why an existing capability: a plugin declares what every Orca knows; a new kind would make the
    // manifest invalid on Orca without this method, and a trusted worker already reads the same files.
    capability: 'history:read',
    mutation: false,
    surfaces: WORKER_ONLY,
    params: agentExportSessionParams,
    result: agentExportSessionResult
  })
}
