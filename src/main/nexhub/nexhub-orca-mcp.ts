import { readFile } from 'node:fs/promises'
import type {
  NexHubMcpServerConfig,
  NexHubMcpVariable
} from '../../shared/nexhub/nexhub-types'
import { botToolsPath } from '../bots/bot-tools-path'
import { mcpHostListFolder } from '../mcp-servers/mcp-host-list-folder'
import { isRecord } from './nexhub-catalog-parsers'

function toVars(obj: unknown): NexHubMcpVariable[] {
  if (!isRecord(obj)) {
    return []
  }
  const out: NexHubMcpVariable[] = []
  for (const [name, value] of Object.entries(obj)) {
    if (typeof value === 'string') {
      out.push({ name, value })
    }
  }
  return out
}

export async function readOrcaHostMcpServers(): Promise<Record<string, NexHubMcpServerConfig>> {
  try {
    const raw = await readFile(botToolsPath(mcpHostListFolder()), 'utf8')
    const parsed: unknown = JSON.parse(raw)
    if (!isRecord(parsed) || !Array.isArray(parsed.servers)) {
      return {}
    }
    const result: Record<string, NexHubMcpServerConfig> = {}
    for (const entry of parsed.servers) {
      if (!isRecord(entry)) {
        continue
      }
      const name = typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim() : null
      if (!name) {
        continue
      }
      const enabled = entry.enabled !== false
      if (typeof entry.command === 'string' && entry.command.trim()) {
        const args = Array.isArray(entry.args)
          ? entry.args.filter((item): item is string => typeof item === 'string')
          : []
        result[name] = {
          enabled,
          transport: {
            type: 'stdio',
            command: entry.command.trim(),
            args,
            env: toVars(entry.env)
          }
        }
      } else if (typeof entry.url === 'string' && entry.url.trim()) {
        result[name] = {
          enabled,
          transport: {
            type: 'http',
            url: entry.url.trim(),
            headers: toVars(entry.headers)
          }
        }
      }
    }
    return result
  } catch {
    return {}
  }
}
