import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import type {
  NexHubSshConnectionPublic,
  NexHubSshDeleteOutcome,
  NexHubSshListState,
  NexHubSshMcpSyncSummary,
  NexHubSshSaveOutcome,
  NexHubSshTestResult,
  SaveNexHubSshConnectionInput
} from '../contracts/nexhub-types'
import type { NexHubConfigStore } from './nexhub-config-store'
import {
  buildSshMcpProfileName,
  deploySshPublicKeyWithPassword,
  ensureManagedSshKeyPair,
  hasSshControlOrSpace,
  sshFileExists,
  tryOpenSshKeyAuth
} from './nexhub-ssh-helpers'
import {
  readStoredSshState,
  type StoredSshConnection,
  writeSshMcpAndSyncTargets,
  writeStoredSshState
} from './nexhub-ssh-store'
import type { StateStore } from '../storage/state-store'
import { SECRET_NAMES, type SecretVault } from '../storage/secret-vault'

export { buildSshMcpProfileName, upsertManagedSshMcpToml } from './nexhub-ssh-helpers'

export class NexHubSshService {
  private readonly state: StateStore
  private readonly vault: SecretVault
  private readonly homeDir: string
  private readonly configStore: NexHubConfigStore

  constructor(options: {
    readonly state: StateStore
    readonly homeDir: string
    readonly configStore: NexHubConfigStore
    readonly vault: SecretVault
  }) {
    this.state = options.state
    this.vault = options.vault
    this.homeDir = options.homeDir
    this.configStore = options.configStore
  }

  getSshMcpConfigPath(): string {
    return join(this.homeDir, '.config', 'ssh-mcp', 'config.toml')
  }

  private resolveKeyPath(raw: string | null | undefined): string | null {
    const trimmed = raw?.trim()
    if (!trimmed) {
      return null
    }
    const expanded =
      trimmed.startsWith('~/') || trimmed.startsWith('~\\')
        ? join(this.homeDir, trimmed.slice(2))
        : trimmed
    return isAbsolute(expanded) ? resolve(expanded) : resolve(this.homeDir, expanded)
  }

  private async toPublic(
    conn: StoredSshConnection,
    defaultId: string | null
  ): Promise<NexHubSshConnectionPublic> {
    const resolvedKey = this.resolveKeyPath(conn.keyPath)
    const keyExists = resolvedKey ? await sshFileExists(resolvedKey) : false
    return {
      id: conn.id,
      name: conn.name,
      host: conn.host,
      user: conn.user,
      port: conn.port,
      keyPath: resolvedKey,
      keyExists,
      hasPassword: Boolean(this.vault.read(conn.passwordRef)),
      isDefault: conn.id === defaultId,
      profileName: buildSshMcpProfileName(conn),
      lastTestedAt: conn.lastTestedAt,
      lastTestOk: conn.lastTestOk,
      updatedAt: conn.updatedAt
    }
  }

  async list(): Promise<NexHubSshListState> {
    const state = await readStoredSshState(this.state)
    const connections = await Promise.all(
      state.connections.map((conn) => this.toPublic(conn, state.defaultId))
    )
    const profiles = connections
      .filter((conn) => conn.keyExists && conn.keyPath)
      .map((conn) => conn.profileName)
    return { connections, defaultId: state.defaultId, configPath: this.getSshMcpConfigPath(), profiles }
  }

  async syncMcpProfiles(): Promise<NexHubSshMcpSyncSummary> {
    const state = await readStoredSshState(this.state)
    const configPath = this.getSshMcpConfigPath()
    const entries: {
      readonly profileName: string
      readonly host: string
      readonly port: number
      readonly user: string
      readonly keyPath: string
    }[] = []
    for (const conn of state.connections) {
      const resolvedKey = this.resolveKeyPath(conn.keyPath)
      if (resolvedKey && (await sshFileExists(resolvedKey))) {
        entries.push({
          profileName: buildSshMcpProfileName(conn),
          host: conn.host,
          port: conn.port,
          user: conn.user,
          keyPath: resolvedKey
        })
      }
    }

    const storedConfig = await this.configStore.get().catch(() => null)
    return writeSshMcpAndSyncTargets({
      homeDir: this.homeDir,
      configPath,
      defaultTargets: storedConfig?.defaultTargets ?? [],
      entries
    })
  }

  async save(input: SaveNexHubSshConnectionInput): Promise<NexHubSshSaveOutcome> {
    const name = input.name.trim()
    const host = input.host.trim()
    const user = input.user.trim()
    const port = Math.round(input.port)
    if (!name || !host || !user || hasSshControlOrSpace(host) || hasSshControlOrSpace(user)) {
      throw new Error('SSH name, host, and user must be non-empty without whitespace.')
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('SSH port must be between 1 and 65535.')
    }

    const state = await readStoredSshState(this.state)
    const existing = input.id ? state.connections.find((item) => item.id === input.id) : undefined
    const id = existing?.id ?? randomUUID().slice(0, 12)
    const nextConn: StoredSshConnection = {
      id,
      name,
      host,
      user,
      port,
      keyPath:
        input.keyPath !== undefined
          ? this.resolveKeyPath(input.keyPath)
          : (existing?.keyPath ?? null),
      passwordRef:
        input.password && input.password.length > 0
          ? await this.vault.store(SECRET_NAMES.sshPassword(id), input.password)
          : (existing?.passwordRef ?? null),
      lastTestedAt: existing?.lastTestedAt ?? null,
      lastTestOk: existing?.lastTestOk ?? null,
      updatedAt: new Date().toISOString()
    }
    const nextConnections = existing
      ? state.connections.map((item) => (item.id === id ? nextConn : item))
      : [...state.connections, nextConn]
    const nextDefaultId = input.setDefault || !state.defaultId ? id : state.defaultId
    await writeStoredSshState(this.state, { defaultId: nextDefaultId, connections: nextConnections })
    const mcpSync = await this.syncMcpProfiles()
    return { connection: await this.toPublic(nextConn, nextDefaultId), mcpSync }
  }

  async setDefault(id: string): Promise<NexHubSshListState> {
    const state = await readStoredSshState(this.state)
    if (!state.connections.some((item) => item.id === id)) {
      throw new Error(`SSH connection ${id} was not found.`)
    }
    await writeStoredSshState(this.state, { defaultId: id, connections: state.connections })
    return this.list()
  }

  async remove(id: string): Promise<NexHubSshDeleteOutcome> {
    const state = await readStoredSshState(this.state)
    const remaining = state.connections.filter((item) => item.id !== id)
    if (remaining.length === state.connections.length) {
      throw new Error(`SSH connection ${id} was not found.`)
    }
    const nextDefaultId = state.defaultId === id ? (remaining[0]?.id ?? null) : state.defaultId
    await this.vault.remove(SECRET_NAMES.sshPassword(id)).catch(() => undefined)
    await writeStoredSshState(this.state, { defaultId: nextDefaultId, connections: remaining })
    const mcpSync = await this.syncMcpProfiles()
    return { deletedId: id, defaultId: nextDefaultId, mcpSync }
  }

  async testConnection(id: string): Promise<NexHubSshTestResult> {
    const startedAt = Date.now()
    const testedAt = new Date().toISOString()
    const state = await readStoredSshState(this.state)
    const conn = state.connections.find((item) => item.id === id)
    if (!conn) {
      throw new Error(`SSH connection ${id} was not found.`)
    }

    const errors: string[] = []
    let keyPath = this.resolveKeyPath(conn.keyPath)
    let keyVerified = false
    let keyDeployed = false
    let connected = false

    const candidates = [
      ...(keyPath ? [keyPath] : []),
      join(this.homeDir, '.ssh', 'nex_ed25519'),
      join(this.homeDir, '.ssh', 'id_ed25519'),
      join(this.homeDir, '.ssh', 'id_rsa')
    ]
    for (const candidate of candidates) {
      if ((await sshFileExists(candidate)) && (await tryOpenSshKeyAuth(conn, candidate))) {
        keyPath = candidate
        keyVerified = true
        connected = true
        break
      }
    }

    if (!keyVerified) {
      const password = await this.vault.read(conn.passwordRef)
      if (!password) {
        errors.push('Passwordless key login failed and no password is saved.')
      } else {
        try {
          const pair = await ensureManagedSshKeyPair(this.homeDir)
          const pubText = await readFile(pair.publicKey, 'utf8')
          await deploySshPublicKeyWithPassword(conn, password, pubText)
          connected = true
          keyDeployed = true
          if (await tryOpenSshKeyAuth(conn, pair.privateKey)) {
            keyPath = pair.privateKey
            keyVerified = true
          } else {
            errors.push('Public key appended, but key-based SSH verification still failed.')
          }
        } catch (error) {
          errors.push(error instanceof Error ? error.message : String(error))
        }
      }
    }

    const updatedConn: StoredSshConnection = {
      ...conn,
      keyPath: keyVerified ? keyPath : conn.keyPath,
      lastTestedAt: testedAt,
      lastTestOk: keyVerified,
      updatedAt: testedAt
    }
    await writeStoredSshState(this.state, {
      defaultId: state.defaultId,
      connections: state.connections.map((item) => (item.id === id ? updatedConn : item))
    })

    let mcpSync: NexHubSshMcpSyncSummary | undefined
    if (keyVerified) {
      mcpSync = await this.syncMcpProfiles()
      for (const target of mcpSync.targets) {
        if (!target.ok && target.error) {
          errors.push(`${target.target}: ${target.error}`)
        }
      }
    }
    const message = keyVerified
      ? keyDeployed
        ? 'Password login succeeded, SSH key deployed & verified, and ssh-mcp profiles refreshed.'
        : 'Passwordless SSH key verified and ssh-mcp profiles refreshed.'
      : connected
        ? 'Password login succeeded, but passwordless key verification did not complete.'
        : 'SSH connection test failed.'
    return {
      connectionId: id,
      connected,
      keyVerified,
      keyDeployed,
      keyPath: keyVerified ? keyPath : conn.keyPath,
      durationMs: Date.now() - startedAt,
      testedAt,
      message,
      ...(mcpSync ? { mcpSync } : {}),
      errors
    }
  }
}
