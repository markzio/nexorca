import { createRequire } from 'node:module'

const SAFE_PREFIX = 'safe:v1:'
const PLAIN_PREFIX = 'plain:v1:'

type SafeStorageLike = {
  isEncryptionAvailable: () => boolean
  encryptString: (plainText: string) => Buffer
  decryptString: (encrypted: Buffer) => string
}

let cachedSafeStorage: SafeStorageLike | null | undefined

function getSafeStorage(): SafeStorageLike | null {
  if (cachedSafeStorage !== undefined) {
    return cachedSafeStorage
  }
  if (!process.versions.electron) {
    cachedSafeStorage = null
    return null
  }
  try {
    const req = createRequire(import.meta.url)
    const electron = req('electron') as { safeStorage?: SafeStorageLike }
    if (
      electron?.safeStorage &&
      typeof electron.safeStorage.isEncryptionAvailable === 'function' &&
      electron.safeStorage.isEncryptionAvailable()
    ) {
      cachedSafeStorage = electron.safeStorage
      return cachedSafeStorage
    }
  } catch {
    // Running outside Electron (for example, unit tests or headless Node CLI)
  }
  cachedSafeStorage = null
  return null
}

export function encryptNexHubSecret(plainText: string): string {
  const safe = getSafeStorage()
  if (safe) {
    try {
      const encrypted = safe.encryptString(plainText)
      return `${SAFE_PREFIX}${encrypted.toString('base64')}`
    } catch {
      // Fall through to base64 encoding when OS keyring is unavailable
    }
  }
  return `${PLAIN_PREFIX}${Buffer.from(plainText, 'utf8').toString('base64')}`
}

export function decryptNexHubSecret(encoded: string | null | undefined): string | null {
  if (!encoded || typeof encoded !== 'string') {
    return null
  }
  if (encoded.startsWith(SAFE_PREFIX)) {
    const safe = getSafeStorage()
    if (!safe) {
      return null
    }
    try {
      const buf = Buffer.from(encoded.slice(SAFE_PREFIX.length), 'base64')
      return safe.decryptString(buf)
    } catch {
      return null
    }
  }
  if (encoded.startsWith(PLAIN_PREFIX)) {
    try {
      return Buffer.from(encoded.slice(PLAIN_PREFIX.length), 'base64').toString('utf8')
    } catch {
      return null
    }
  }
  return encoded
}

export function maskNexHubSecret(secret: string | null | undefined): string | null {
  const trimmed = secret?.trim()
  if (!trimmed) {
    return null
  }
  if (trimmed.length <= 6) {
    return '••••'
  }
  return `••••${trimmed.slice(-4)}`
}
