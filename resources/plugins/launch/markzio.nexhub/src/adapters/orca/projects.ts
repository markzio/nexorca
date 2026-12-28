import type { HostApi } from 'orca/host'
import type { NexHubMcpServerConfig, NexHubMcpVariable } from '../../contracts/nexhub-types'
import type { SyncProjectDescriptor } from '../../core/nexhub-sync'
import { withExtensions } from './extensions'

/** Projects this computer's worker can reach; SSH, paired and WSL hosts hold their own files. */
export async function listHostProjects(host: HostApi<'worker'>): Promise<SyncProjectDescriptor[]> {
  if (!host.has('project.list')) {
    return []
  }
  const { projects } = await host.call('project.list')
  return projects
    .filter(
      (project) =>
        (project.hostId === 'local' || project.hostId === null) && !isRemoteRuntimePath(project.path)
    )
    .map((project) => ({
      projectId: project.id,
      title: project.name,
      path: project.path
    }))
}

export function isRemoteRuntimePath(path: string): boolean {
  return /^(?:\\\\wsl(?:\.localhost|\$)|\/\/wsl\.localhost)\\/i.test(path)
}

type ExportedServer = {
  readonly transport: 'stdio' | 'http' | 'sse'
  readonly name: string
  readonly enabled: boolean
  readonly command?: string
  readonly args?: readonly string[]
  readonly env?: Readonly<Record<string, string>>
  readonly url?: string
  readonly headers?: Readonly<Record<string, string>>
}

function toVars(record: Readonly<Record<string, string>> | undefined): NexHubMcpVariable[] {
  return Object.entries(record ?? {}).map(([name, value]) => ({ name, value }))
}

function toConfig(server: ExportedServer): NexHubMcpServerConfig | null {
  if (server.transport === 'stdio') {
    if (!server.command) {
      return null
    }
    return {
      enabled: server.enabled,
      transport: {
        type: 'stdio',
        command: server.command,
        args: server.args ?? [],
        env: toVars(server.env)
      }
    }
  }
  if (!server.url) {
    return null
  }
  return {
    enabled: server.enabled,
    transport: { type: 'http', url: server.url, headers: toVars(server.headers) }
  }
}

/** The MCP servers the person added in Orca, for reuse by other clients; empty where the host has no such API. */
export function createHostMcpReader(host: HostApi<'worker'>) {
  return async (): Promise<Record<string, NexHubMcpServerConfig>> => {
    if (!host.has('mcp.listServers') || !host.has('mcp.exportServers')) {
      return {}
    }
    const ext = withExtensions(host)
    const listed = await ext.call('mcp.listServers')
    const servers: Record<string, NexHubMcpServerConfig> = {}
    for (const chunk of chunks(listed.servers, 20)) {
      const { servers: exported } = await ext.call('mcp.exportServers', {
        serverIds: chunk.map((server) => server.id)
      })
      for (const server of exported) {
        const name = server.name.trim()
        const config = toConfig(server)
        if (name && config) {
          servers[name] = config
        }
      }
    }
    return servers
  }
}

function* chunks<T>(items: readonly T[], size: number): Generator<T[]> {
  for (let index = 0; index < items.length; index += size) {
    yield items.slice(index, index + size)
  }
}
