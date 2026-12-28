import type {
  NexHubModelProtocol,
  NexHubModelServicePublicConfig,
  NexHubModelTestResult,
  SaveNexHubModelServiceInput
} from '../contracts/nexhub-types'
import { isRecord } from './nexhub-catalog-parsers'
import {
  buildModelProbeRequest,
  isModelProtocol,
  normalizeModelBaseUrl,
  normalizeModelProvider
} from './nexhub-model-probe'
import { SECRET_NAMES, maskNexHubSecret, type SecretVault } from '../storage/secret-vault'
import { STATE_KEYS, type StateStore } from '../storage/state-store'

export { buildModelProbeRequest } from './nexhub-model-probe'

const MODEL_TEST_TIMEOUT_MS = 20_000

type StoredModelService = {
  readonly provider: string
  readonly model: string
  readonly baseUrl: string
  readonly protocol: NexHubModelProtocol
  readonly apiKeyRef: string
  readonly updatedAt: string
}

export class NexHubModelService {
  private readonly fetchFn: typeof fetch

  constructor(
    private readonly state: StateStore,
    private readonly vault: SecretVault,
    options: { readonly fetchFn?: typeof fetch } = {}
  ) {
    this.fetchFn = options.fetchFn ?? fetch
  }

  private async readStored(): Promise<StoredModelService | null> {
    try {
      const parsed: unknown = await this.state.read(STATE_KEYS.modelService)
      if (!isRecord(parsed)) {
        return null
      }
      if (
        typeof parsed.model !== 'string' ||
        typeof parsed.baseUrl !== 'string' ||
        !isModelProtocol(parsed.protocol) ||
        typeof parsed.apiKeyRef !== 'string'
      ) {
        return null
      }
      return {
        provider: typeof parsed.provider === 'string' && parsed.provider ? parsed.provider : 'custom',
        model: parsed.model,
        baseUrl: parsed.baseUrl,
        protocol: parsed.protocol,
        apiKeyRef: parsed.apiKeyRef,
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString()
      }
    } catch {
      return null
    }
  }

  private async toPublic(stored: StoredModelService | null): Promise<NexHubModelServicePublicConfig> {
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
    const decrypted = await this.vault.read(stored.apiKeyRef)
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
    const rawKey = input.apiKey?.trim() || (await this.vault.read(existing?.apiKeyRef)) || ''
    if (!rawKey) {
      throw new Error('API key is required.')
    }
    const next: StoredModelService = {
      provider,
      model,
      baseUrl,
      protocol: input.protocol,
      apiKeyRef: await this.vault.store(SECRET_NAMES.modelApiKey, rawKey),
      updatedAt: new Date().toISOString()
    }
    await this.state.write(STATE_KEYS.modelService, next)
    return this.toPublic(next)
  }

  async clear(): Promise<NexHubModelServicePublicConfig> {
    await this.state.remove(STATE_KEYS.modelService)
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
    const apiKey = await this.vault.read(stored.apiKeyRef)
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
