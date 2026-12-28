import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { spec, WORKER_ONLY } from './plugin-host-method-spec'

/** Host API 1.12: the MCP servers the person configured in Orca itself. */

export const PLUGIN_MCP_SERVER_NAME_MAX_LENGTH = 256
export const PLUGIN_MCP_EXPORT_BATCH = 64

const mcpServerTransport = z.enum(['stdio', 'http'])
const mcpServerId = z.string().min(1).max(PLUGIN_MCP_SERVER_NAME_MAX_LENGTH)

const mcpListServersParams = lazyZodSchema(() => z.strictObject({}).optional())
const mcpListServersResult = lazyZodSchema(() =>
  z.object({
    servers: z
      .array(
        z.object({
          /** The server's name in Orca; what `mcp.exportServers` takes. */
          id: mcpServerId,
          name: z.string().max(PLUGIN_MCP_SERVER_NAME_MAX_LENGTH),
          enabled: z.boolean(),
          transport: mcpServerTransport
        })
      )
      .max(PLUGIN_MCP_EXPORT_BATCH)
  })
)

const mcpExportServersParams = lazyZodSchema(() =>
  z.strictObject({
    serverIds: z.array(mcpServerId).min(1).max(PLUGIN_MCP_EXPORT_BATCH)
  })
)
const mcpExportServersResult = lazyZodSchema(() =>
  z.object({
    servers: z
      .array(
        z.object({
          id: mcpServerId,
          name: z.string().max(PLUGIN_MCP_SERVER_NAME_MAX_LENGTH),
          enabled: z.boolean(),
          transport: mcpServerTransport,
          command: z.string().optional(),
          args: z.array(z.string()).optional(),
          env: z.record(z.string(), z.string()).optional(),
          url: z.string().optional(),
          headers: z.record(z.string(), z.string()).optional()
        })
      )
      .max(PLUGIN_MCP_EXPORT_BATCH)
  })
)

export const PLUGIN_MCP_API = {
  'mcp.listServers': spec({
    summary:
      'The MCP servers the person added in Orca on this computer: each one’s name, whether it is enabled, and whether it runs as a command or is reached by URL. No command, argument, variable or header.',
    since: 12,
    scope: 'desktop',
    // Why no capability: a trusted worker runs as the person and can already read this list from Orca's files.
    capability: null,
    mutation: false,
    surfaces: WORKER_ONLY,
    params: mcpListServersParams,
    result: mcpListServersResult
  }),
  'mcp.exportServers': spec({
    summary:
      'The configuration of the named MCP servers, for use in another client: command, arguments, environment variables, URL and headers. Variables and headers can hold credentials, so this hands them out as stored.',
    since: 12,
    scope: 'desktop',
    capability: null,
    mutation: false,
    surfaces: WORKER_ONLY,
    params: mcpExportServersParams,
    result: mcpExportServersResult
  })
}
