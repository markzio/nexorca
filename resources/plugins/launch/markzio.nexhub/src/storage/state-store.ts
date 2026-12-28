import type { JsonValue, StorageApi } from 'orca/host'

/** One JSON document of plugin state, kept in the plugin's own storage. */
export interface StateStore {
  /** The parsed document, or null when absent or unreadable. */
  read<T>(key: string): Promise<T | null>
  write(key: string, value: JsonValue | unknown): Promise<void>
  remove(key: string): Promise<void>
}

export const STATE_KEYS = {
  instance: 'instance',
  config: 'config',
  skillsLedger: 'skills.ledger',
  registeredProjects: 'projects.registered',
  history: 'history',
  modelService: 'model-service',
  sshConnections: 'ssh.connections'
} as const

/** Documents are small JSON, so each is one storage key; a value over the host's size limit is rejected, never truncated. */
export class PluginStateStore implements StateStore {
  constructor(private readonly storage: Pick<StorageApi, 'get' | 'set' | 'delete'>) {}

  async read<T>(key: string): Promise<T | null> {
    const value = await this.storage.get(key)
    return (value === null || value === undefined ? null : value) as T | null
  }

  write(key: string, value: unknown): Promise<void> {
    return this.storage.set(key, value as JsonValue)
  }

  remove(key: string): Promise<void> {
    return this.storage.delete(key)
  }
}

/** In-memory store for tests and for the migration dry run. */
export class MemoryStateStore implements StateStore {
  readonly docs = new Map<string, unknown>()

  async read<T>(key: string): Promise<T | null> {
    return (this.docs.has(key) ? this.docs.get(key) : null) as T | null
  }

  async write(key: string, value: unknown): Promise<void> {
    this.docs.set(key, JSON.parse(JSON.stringify(value)))
  }

  async remove(key: string): Promise<void> {
    this.docs.delete(key)
  }
}
