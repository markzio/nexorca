import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type {
  NexHubModelProtocol,
  NexHubModelServicePublicConfig,
  NexHubModelTestResult,
  SaveNexHubModelServiceInput
} from '../../shared/nexhub/nexhub-types'
import { isRecord } from './nexhub-catalog-parsers'
import {
  buildModelProbeRequest,
  isModelProtocol,
  normalizeModelBaseUrl,
  normalizeModelProvider
} from './nexhub-model-probe'
import {
  decryptNexHubSecret,
  encryptNexHubSecret,
  maskNexHubSecret
} from './nexhub-secret-store'

export { buildModelProbeRequest } from './nexhub-model-probe'

const MODEL_TEST_TIMEOUT_MS = 20_000

type StoredModelService = {
  readonly provider: string
  readonly model: string
  readonly baseUrl: string
  readonly protocol: NexHubModelProtocol
  readonly encryptedApiKey: string
  readonly updatedAt: string
}

export class NexHubModelService {
  private readonly filePath: string
  private readonly fetchFn: typeof fetch

  constructor(options: { readonly stateDir: string; readonly fetchFn?: typeof fetch }) {
    this.filePath = join(options.stateDir, 'nexhub', 'model-service.json')
    this.fetchFn = options.fetchFn ?? fetch
  }

  private async readStored(): Promise<StoredModelService | null> {
    try {
      const raw = await readFile(this.filePath, 'utf8')
      const parsed: unknown = JSON.parse(raw)
      if (!isRecord(parsed)) {
        return null
      }
      if (
        typeof parsed.model !== 'string' ||
        typeof parsed.baseUrl !== 'string' ||
        !isModelProtocol(parsed.protocol) ||
        typeof parsed.encryptedApiKey !== 'string'
      ) {
        return null
      }
      return {
        provider: typeof parsed.provider === 'string' && parsed.provider ? parsed.provider : 'custom',
        model: parsed.model,
        baseUrl: parsed.baseUrl,
        protocol: parsed.protocol,
        encryptedApiKey: parsed.encryptedApiKey,
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString()
      }
    } catch {
      return null
    }
  }

  private toPublic(stored: StoredModelService | null): NexHubModelServicePublicConfig {
    if (!stored) {
      return {
        configured: false,
        provider: 'custom',
        model: '',
        baseUrl: '',
        protocol: 'openai',
        hasApiKey: false,
        apiKeyHint: null,
        updatedAt: null
      }
    }
    const decrypted = decryptNexHubSecret(stored.encryptedApiKey)
    return {
      configured: Boolean(stored.model && stored.baseUrl && decrypted),
      provider: stored.provider,
      model: stored.model,
      baseUrl: stored.baseUrl,
      protocol: stored.protocol,
      hasApiKey: Boolean(decrypted),
      apiKeyHint: maskNexHubSecret(decrypted),
      updatedAt: stored.updatedAt
    }
  }

  async get(): Promise<NexHubModelServicePublicConfig> {
    return this.toPublic(await this.readStored())
  }

  async save(input: SaveNexHubModelServiceInput): Promise<NexHubModelServicePublicConfig> {
    const existing = await this.readStored()
    const model = input.model.trim()
    if (!model) {
      throw new Error('Model name is required.')
    }
    if (!isModelProtocol(input.protocol)) {
      throw new Error('Invalid model protocol.')
    }
    const baseUrl = normalizeModelBaseUrl(input.baseUrl)
    const provider = normalizeModelProvider(input.provider ?? existing?.provider)
    const rawKey = input.apiKey?.trim() || decryptNexHubSecret(existing?.encryptedApiKey) || ''
    if (!rawKey) {
      throw new Error('API key is required.')
    }
    const next: StoredModelService = {
      provider,
      model,
      baseUrl,
      protocol: input.protocol,
      encryptedApiKey: encryptNexHubSecret(rawKey),
      updatedAt: new Date().toISOString()
    }
    await mkdir(dirname(this.filePath), { recursive: true })
    await writeFile(this.filePath, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
    return this.toPublic(next)
  }

  async clear(): Promise<NexHubModelServicePublicConfig> {
    await rm(this.filePath, { force: true }).catch(() => {})
    return this.toPublic(null)
  }

  async testConnection(): Promise<NexHubModelTestResult> {
    const startedAt = Date.now()
    const testedAt = new Date().toISOString()
    const stored = await this.readStored()
    if (!stored) {
      return {
        connected: false,
        model: '',
        protocol: 'openai',
        endpointHost: '',
        httpStatus: null,
        durationMs: 0,
        testedAt,
        error: 'Model service is not configured yet.'
      }
    }
    const apiKey = decryptNexHubSecret(stored.encryptedApiKey)
    const endpointHost = (() => {
      try {
        return new URL(stored.baseUrl).host
      } catch {
        return stored.baseUrl
      }
    })()
    if (!apiKey) {
      return {
        connected: false,
        model: stored.model,
        protocol: stored.protocol,
        endpointHost,
        httpStatus: null,
        durationMs: Date.now() - startedAt,
        testedAt,
        error: 'Saved API key could not be decrypted. Please re-enter and save.'
      }
    }

    const req = buildModelProbeRequest({
      baseUrl: stored.baseUrl,
      protocol: stored.protocol,
      model: stored.model,
      apiKey
    })
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), MODEL_TEST_TIMEOUT_MS)
    try {
      const response = await this.fetchFn(req.url, {
        method: 'POST',
        headers: req.headers,
        body: req.body,
        signal: controller.signal
      })
      const durationMs = Date.now() - startedAt
      if (response.ok) {
        return {
          connected: true,
          model: stored.model,
          protocol: stored.protocol,
          endpointHost,
          httpStatus: response.status,
          durationMs,
          testedAt
        }
      }
      if (response.status === 401 || response.status === 403) {
        return {
          connected: false,
          model: stored.model,
          protocol: stored.protocol,
          endpointHost,
          httpStatus: response.status,
          durationMs,
          testedAt,
          error: `Authentication failed (HTTP ${response.status}). Check your API key and permissions.`
        }
      }
      const bodyText = await response.text().catch(() => '')
      const cleanSnippet = bodyText.replace(/\s+/g, ' ').trim().slice(0, 180)
      return {
        connected: false,
        model: stored.model,
        protocol: stored.protocol,
        endpointHost,
        httpStatus: response.status,
        durationMs,
        testedAt,
        error: `HTTP ${response.status}${cleanSnippet ? `: ${cleanSnippet}` : ''}`
      }
    } catch (error) {
      return {
        connected: false,
        model: stored.model,
        protocol: stored.protocol,
        endpointHost,
        httpStatus: null,
        durationMs: Date.now() - startedAt,
        testedAt,
        error:
          error instanceof Error && error.name === 'AbortError'
            ? `Model test timed out after ${MODEL_TEST_TIMEOUT_MS / 1000}s.`
            : error instanceof Error
              ? error.message
              : String(error)
      }
    } finally {
      clearTimeout(timeout)
    }
  }
}
