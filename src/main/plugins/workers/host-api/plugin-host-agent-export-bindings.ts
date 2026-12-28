import { open, stat } from 'node:fs/promises'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { PLUGIN_HOST_API } from '../../../../shared/plugins/workers/plugin-host-api'
import {
  PLUGIN_SESSION_EXPORT_MAX_BYTES,
  PLUGIN_SESSION_EXPORT_PAGE_MAX_BYTES
} from '../../../../shared/plugins/workers/plugin-host-api-agent-export'
import { pluginAgentHistory } from './plugin-agent-history'
import { bind, type BoundPluginHostMethod } from './plugin-host-method-bind'
import { PluginHostCallError } from './plugin-host-call-scope'
import { pluginHostRpc as rpc } from './plugin-host-runtime-call'

const DEFAULT_PAGE_BYTES = 256 * 1024

type Page = {
  content: string
  nextCursor: number | null
  truncated: boolean
}

/** Bytes from `start` to the last line end that fits in `maxBytes`; a page never splits a line. */
async function readPage(filePath: string, start: number, maxBytes: number): Promise<Page> {
  const handle = await open(filePath, 'r')
  try {
    const { size } = await handle.stat()
    if (start >= size) {
      return { content: '', nextCursor: null, truncated: false }
    }
    const wanted = Math.min(size - start, maxBytes)
    const buffer = Buffer.alloc(wanted)
    let read = 0
    while (read < wanted) {
      const { bytesRead } = await handle.read(buffer, read, wanted - read, start + read)
      if (bytesRead === 0) {
        break
      }
      read += bytesRead
    }
    if (start + read < size) {
      const lineEnd = buffer.lastIndexOf(10, read - 1)
      // Why refuse: a caller appends pages as whole lines, so one line longer than a page cannot be handed over in order.
      if (lineEnd === -1) {
        throw new PluginHostCallError(
          'too_large',
          `A line of this session is longer than ${PLUGIN_SESSION_EXPORT_PAGE_MAX_BYTES} bytes.`
        )
      }
      return {
        content: buffer.subarray(0, lineEnd + 1).toString('utf8'),
        nextCursor: start + lineEnd + 1,
        truncated: false
      }
    }
    return { content: buffer.toString('utf8'), nextCursor: null, truncated: false }
  } finally {
    await handle.close()
  }
}

export const PLUGIN_AGENT_EXPORT_HANDLERS = {
  'agent.exportSession': bind(PLUGIN_HOST_API['agent.exportSession'], async (params, ctx) => {
    const call = rpc(ctx.services)
    const history = await pluginAgentHistory(call, ctx.services.runtimeRpc ?? call, null)
    // The id alone names the session: the caller never supplies a path, and none is returned.
    const session = history.sessions.find(
      (row) =>
        row.hostId === LOCAL_EXECUTION_HOST_ID &&
        row.sessionId === params.sessionId &&
        (params.agent === undefined || row.agent === params.agent)
    )
    if (!session) {
      throw new PluginHostCallError(
        'action_failed',
        'No past session of this agent has this id on this computer.'
      )
    }
    if (!/\.(?:jsonl|json)$/i.test(session.filePath)) {
      throw new PluginHostCallError(
        'action_failed',
        'The transcript of this session is not stored as text and cannot be exported.'
      )
    }
    const info = await stat(session.filePath).catch(() => null)
    if (!info?.isFile()) {
      throw new PluginHostCallError(
        'action_failed',
        'The transcript of this session is no longer available.'
      )
    }
    if (info.size > PLUGIN_SESSION_EXPORT_MAX_BYTES) {
      throw new PluginHostCallError(
        'too_large',
        `This session is larger than ${PLUGIN_SESSION_EXPORT_MAX_BYTES} bytes and cannot be exported.`
      )
    }
    const maxBytes = params.maxBytes ?? DEFAULT_PAGE_BYTES
    const start = params.cursor === undefined ? 0 : Number(params.cursor)
    const page =
      maxBytes === 0
        ? { content: '', nextCursor: null, truncated: false }
        : await readPage(session.filePath, start, maxBytes)
    return {
      sessionId: session.sessionId,
      provider: session.agent,
      sourceVersion: `${info.size}:${Math.trunc(info.mtimeMs)}`,
      updatedAt: session.updatedAt > 0 ? new Date(session.updatedAt).toISOString() : null,
      cwd: session.cwd,
      model: null,
      content: page.content,
      nextCursor: page.nextCursor === null ? null : String(page.nextCursor),
      truncated: page.truncated
    }
  })
} satisfies Record<string, BoundPluginHostMethod>
