import type { SecretsApi } from 'orca/host'

/**
 * Secrets never enter plugin state: a document holds only the reference a vault returns, and the
 * value lives in the plugin's encrypted secrets.
 */
export interface SecretVault {
  /** Stores `plainText` under a name of the caller's choosing and returns its reference. */
  store(name: string, plainText: string): Promise<string>
  /** The stored value, or null when absent or unreadable. */
  read(reference: string | null | undefined): Promise<string | null>
  remove(name: string): Promise<void>
}

export const SECRET_NAMES = {
  connectionToken: 'connection.token',
  modelApiKey: 'model.apiKey',
  sshPassword: (id: string) => `ssh.password.${id.replace(/[^a-zA-Z0-9_-]/g, '')}`
} as const

const REF_PREFIX = 'secret:v1:'

export class PluginSecretVault implements SecretVault {
  constructor(private readonly secrets: Pick<SecretsApi, 'get' | 'set' | 'delete'>) {}

  async store(name: string, plainText: string): Promise<string> {
    await this.secrets.set(name, plainText)
    return `${REF_PREFIX}${name}`
  }

  async read(reference: string | null | undefined): Promise<string | null> {
    if (typeof reference !== 'string' || !reference.startsWith(REF_PREFIX)) {
      return null
    }
    return this.secrets.get(reference.slice(REF_PREFIX.length))
  }

  remove(name: string): Promise<void> {
    return this.secrets.delete(name)
  }
}

/** Vault that keeps values in memory; for tests, where no key store exists. */
export class MemorySecretVault implements SecretVault {
  readonly values = new Map<string, string>()

  async store(name: string, plainText: string): Promise<string> {
    this.values.set(name, plainText)
    return `${REF_PREFIX}${name}`
  }

  async read(reference: string | null | undefined): Promise<string | null> {
    if (typeof reference !== 'string' || !reference.startsWith(REF_PREFIX)) {
      return null
    }
    return this.values.get(reference.slice(REF_PREFIX.length)) ?? null
  }

  async remove(name: string): Promise<void> {
    this.values.delete(name)
  }
}

export function maskNexHubSecret(secret: string | null | undefined): string | null {
  const trimmed = secret?.trim()
  if (!trimmed) {
    return null
  }
  return trimmed.length <= 6 ? '••••' : `••••${trimmed.slice(-4)}`
}
