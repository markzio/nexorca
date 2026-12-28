import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { platform } from 'node:os'
import { dirname } from 'node:path'
import type {
  NexHubMcpServerConfig,
  NexHubSshMcpSyncSummary,
  NexHubSshMcpTargetSync
} from '../contracts/nexhub-types'
import { isRecord } from './nexhub-catalog-parsers'
import { upsertSingleMcpServerToTarget } from './nexhub-mcp-deploy'
import { sshFileExists, upsertManagedSshMcpToml } from './nexhub-ssh-helpers'
import { STATE_KEYS, type StateStore } from '../storage/state-store'
import { detectAvailableTargets, resolveTargetMcpSpec } from './nexhub-targets'

const SSH_MCP_VERSION = '2.26.0'
const SSH_MCP_SERVER_NAME = 'ssh-mcp'

export type StoredSshConnection = {
  readonly id: string
  readonly name: string
  readonly host: string
  readonly user: string
  readonly port: number
  readonly keyPath: string | null
  readonly passwordRef: string | null
  readonly lastTestedAt: string | null
  readonly lastTestOk: boolean | null
  readonly updatedAt: string
}

export type StoredSshState = {
  readonly defaultId: string | null
  readonly connections: readonly StoredSshConnection[]
}

export async function readStoredSshState(state: StateStore): Promise<StoredSshState> {
  try {
    const parsed: unknown = await state.read(STATE_KEYS.sshConnections)
    if (!isRecord(parsed) || !Array.isArray(parsed.connections)) {
      return { defaultId: null, connections: [] }
    }
    const connections: StoredSshConnection[] = []
    for (const item of parsed.connections) {
      if (
        !isRecord(item) ||
        typeof item.id !== 'string' ||
        typeof item.name !== 'string' ||
        typeof item.host !== 'string' ||
        typeof item.user !== 'string' ||
        typeof item.port !== 'number'
      ) {
        continue
      }
      connections.push({
        id: item.id,
        name: item.name,
        host: item.host,
        user: item.user,
        port: item.port,
        keyPath: typeof item.keyPath === 'string' && item.keyPath ? item.keyPath : null,
        passwordRef:
          typeof item.passwordRef === 'string' && item.passwordRef ? item.passwordRef : null,
        lastTestedAt: typeof item.lastTestedAt === 'string' ? item.lastTestedAt : null,
        lastTestOk: typeof item.lastTestOk === 'boolean' ? item.lastTestOk : null,
        updatedAt:
          typeof item.updatedAt === 'string' ? item.updatedAt : new Date().toISOString()
      })
    }
    const defaultId =
      typeof parsed.defaultId === 'string' &&
      connections.some((conn) => conn.id === parsed.defaultId)
        ? parsed.defaultId
        : (connections[0]?.id ?? null)
    return { defaultId, connections }
  } catch {
    return { defaultId: null, connections: [] }
  }
}

export async function writeStoredSshState(
  store: StateStore,
  state: StoredSshState
): Promise<void> {
  await store.write(STATE_KEYS.sshConnections, state)
}

export async function writeSshMcpAndSyncTargets(input: {
  readonly homeDir: string
  readonly configPath: string
  readonly defaultTargets: readonly string[]
  readonly entries: readonly {
    readonly profileName: string
    readonly host: string
    readonly port: number
    readonly user: string
    readonly keyPath: string
  }[]
}): Promise<NexHubSshMcpSyncSummary> {
  const original = await readFile(input.configPath, 'utf8').catch(() => '')
  const { content, profiles } = upsertManagedSshMcpToml(original, input.entries)
  await mkdir(dirname(input.configPath), { recursive: true })
  if (content || original) {
    await writeFile(input.configPath, content, 'utf8')
    if (platform() !== 'win32') {
      await chmod(input.configPath, 0o600).catch(() => {})
    }
  }
  const written = await sshFileExists(input.configPath)
  const detected = await detectAvailableTargets(input.homeDir)
  const targetSet = new Set<string>([...detected, ...input.defaultTargets])
  const mcpServer: NexHubMcpServerConfig | null =
    profiles.length > 0
      ? {
          enabled: true,
          transport: {
            type: 'stdio',
            command: 'npx',
            args: ['--yes', `ssh-mcp@${SSH_MCP_VERSION}`, `--config=${input.configPath}`],
            env: []
          }
        }
      : null

  const targets: NexHubSshMcpTargetSync[] = []
  for (const target of [...targetSet].sort()) {
    if (!resolveTargetMcpSpec(target)) {
      continue
    }
    try {
      const res = await upsertSingleMcpServerToTarget({
        home: input.homeDir,
        target,
        name: SSH_MCP_SERVER_NAME,
        server: mcpServer
      })
      targets.push({ target, ok: true, configPath: res.configPath })
    } catch (error) {
      targets.push({
        target,
        ok: false,
        error: error instanceof Error ? error.message : String(error)
      })
    }
  }
  return { configPath: input.configPath, written, profiles, targets }
}
