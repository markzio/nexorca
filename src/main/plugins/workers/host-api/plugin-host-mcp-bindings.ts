import { readFile } from 'node:fs/promises'
import { botToolsPath } from '../../../bots/bot-tools-path'
import { mcpHostListFolder } from '../../../mcp-servers/mcp-host-list-folder'
import { PLUGIN_HOST_API } from '../../../../shared/plugins/workers/plugin-host-api'
import { bind, type BoundPluginHostMethod } from './plugin-host-method-bind'
import { PluginHostCallError } from './plugin-host-call-scope'

type HostServer = {
  name: string
  enabled: boolean
  transport: 'stdio' | 'http'
  command?: string
  args?: string[]
  env?: Record<string, string>
  url?: string
  headers?: Record<string, string>
}

function strings(value: unknown): Record<string, string> | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined
  }
  const out: Record<string, string> = {}
  for (const [name, item] of Object.entries(value as Record<string, unknown>)) {
    if (typeof item === 'string') {
      out[name] = item
    }
  }
  return out
}

/** Orca's own MCP host list; an unreadable list reads as no server rather than failing the call. */
async function hostServers(): Promise<HostServer[]> {
  let parsed: unknown
  try {
    parsed = JSON.parse(await readFile(botToolsPath(mcpHostListFolder()), 'utf8'))
  } catch {
    return []
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !Array.isArray((parsed as { servers?: unknown }).servers)
  ) {
    return []
  }
  const servers: HostServer[] = []
  for (const entry of (parsed as { servers: unknown[] }).servers) {
    if (typeof entry !== 'object' || entry === null) {
      continue
    }
    const row = entry as Record<string, unknown>
    const name = typeof row.name === 'string' ? row.name.trim() : ''
    if (!name) {
      continue
    }
    if (typeof row.command === 'string' && row.command.trim()) {
      servers.push({
        name,
        enabled: row.enabled !== false,
        transport: 'stdio',
        command: row.command.trim(),
        args: Array.isArray(row.args)
          ? row.args.filter((item): item is string => typeof item === 'string')
          : [],
        env: strings(row.env)
      })
    } else if (typeof row.url === 'string' && row.url.trim()) {
      servers.push({
        name,
        enabled: row.enabled !== false,
        transport: 'http',
        url: row.url.trim(),
        headers: strings(row.headers)
      })
    }
  }
  return servers
}

export const PLUGIN_MCP_HANDLERS = {
  'mcp.listServers': bind(PLUGIN_HOST_API['mcp.listServers'], async () => ({
    servers: (await hostServers()).map(({ name, enabled, transport }) => ({
      id: name,
      name,
      enabled,
      transport
    }))
  })),
  'mcp.exportServers': bind(PLUGIN_HOST_API['mcp.exportServers'], async (params) => {
    const wanted = new Set(params.serverIds)
    const servers = (await hostServers()).filter((server) => wanted.has(server.name))
    if (servers.length !== wanted.size) {
      const found = new Set(servers.map((server) => server.name))
      throw new PluginHostCallError(
        'invalid_params',
        `No MCP server is named ${[...wanted].filter((id) => !found.has(id)).join(', ')}.`
      )
    }
    return {
      servers: servers.map((server) => ({
        id: server.name,
        name: server.name,
        enabled: server.enabled,
        transport: server.transport,
        ...(server.command ? { command: server.command } : {}),
        ...(server.transport === 'stdio' ? { args: server.args ?? [] } : {}),
        ...(server.env ? { env: server.env } : {}),
        ...(server.url ? { url: server.url } : {}),
        ...(server.headers ? { headers: server.headers } : {})
      }))
    }
  })
} satisfies Record<string, BoundPluginHostMethod>
