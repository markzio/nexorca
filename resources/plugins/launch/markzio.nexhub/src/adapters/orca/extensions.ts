import type { HostApi, HostCallOptions } from 'orca/host'

/**
 * Host methods NexOrca adds to Orca's plugin API (host API 1.11 and 1.12). Official Orca does not
 * have them: the plugin checks `host.has` first and switches the feature off when they are absent.
 * Each must match the host's own definition.
 */
export type ExtensionMethods = {
  /** Host API 1.11. The transcript of one past session on this computer, one page at a time. */
  'agent.exportSession': {
    params: {
      sessionId: string
      agent?: string
      /** Opaque; the `nextCursor` of the previous page, or absent for the first. */
      cursor?: string
      /** At most this many bytes of transcript; 0 (or absent) returns the metadata alone. */
      maxBytes?: number
    }
    result: {
      sessionId: string
      provider: string
      /** Changes whenever the transcript changes. */
      sourceVersion: string
      updatedAt: string | null
      cwd: string | null
      model: string | null
      /** Transcript lines, cut only at a line end. */
      content: string
      nextCursor: string | null
      /** The transcript is longer than the host exports; `content` is not the whole session. */
      truncated: boolean
    }
  }
  /** Host API 1.12. The MCP servers the person configured in Orca; names and kinds only. */
  'mcp.listServers': {
    params: undefined
    result: {
      servers: { id: string; name: string; enabled: boolean; transport: 'stdio' | 'http' | 'sse' }[]
    }
  }
  /** Host API 1.12. The same servers with command, arguments, variables and headers. */
  'mcp.exportServers': {
    params: { serverIds: string[] }
    result: {
      servers: {
        id: string
        name: string
        enabled: boolean
        transport: 'stdio' | 'http' | 'sse'
        command?: string
        args?: string[]
        env?: Record<string, string>
        url?: string
        headers?: Record<string, string>
      }[]
    }
  }
}

export type ExtensionHost = HostApi<'worker'> & {
  call<M extends keyof ExtensionMethods>(
    method: M,
    ...args: undefined extends ExtensionMethods[M]['params']
      ? [params?: ExtensionMethods[M]['params'], options?: HostCallOptions]
      : [params: ExtensionMethods[M]['params'], options?: HostCallOptions]
  ): Promise<ExtensionMethods[M]['result']>
}

/** The same host object, typed with the extension methods. */
export function withExtensions(host: HostApi<'worker'>): ExtensionHost {
  return host as ExtensionHost
}
