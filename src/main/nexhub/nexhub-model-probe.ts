import type { NexHubModelProtocol } from '../../shared/nexhub/nexhub-types'

const PROVIDER_REGEX = /^[a-zA-Z0-9._/-]{1,64}$/

export function isModelProtocol(value: unknown): value is NexHubModelProtocol {
  return value === 'anthropic' || value === 'openai' || value === 'openai-responses'
}

export function normalizeModelBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '')
  if (!trimmed) {
    throw new Error('Base URL is required.')
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error('Base URL must be a valid HTTP or HTTPS URL.')
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Base URL must start with http:// or https://.')
  }
  if (parsed.username || parsed.password) {
    throw new Error('Base URL must not embed credentials.')
  }
  if (parsed.search || parsed.hash) {
    throw new Error('Base URL must not contain query parameters or fragments.')
  }
  return parsed.toString().replace(/\/+$/, '')
}

export function normalizeModelProvider(raw: string | undefined): string {
  const value = (raw ?? '').trim() || 'custom'
  if (!PROVIDER_REGEX.test(value)) {
    throw new Error('Provider identifier may only contain letters, digits, ., _, /, and -.')
  }
  return value
}

export function buildModelProbeRequest(config: {
  readonly baseUrl: string
  readonly protocol: NexHubModelProtocol
  readonly model: string
  readonly apiKey: string
}): {
  readonly url: string
  readonly headers: Record<string, string>
  readonly body: string
} {
  const base = config.baseUrl.replace(/\/+$/, '')
  if (config.protocol === 'anthropic') {
    const url = base.endsWith('/messages')
      ? base
      : /\/v\d+$/.test(base)
        ? `${base}/messages`
        : `${base}/v1/messages`
    return {
      url,
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': config.apiKey,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model: config.model,
        max_tokens: 1,
        messages: [{ role: 'user', content: 'ping' }]
      })
    }
  }
  if (config.protocol === 'openai-responses') {
    const url = base.endsWith('/responses')
      ? base
      : /\/v\d+$/.test(base)
        ? `${base}/responses`
        : `${base}/v1/responses`
    return {
      url,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`
      },
      body: JSON.stringify({
        model: config.model,
        max_output_tokens: 16,
        input: 'ping'
      })
    }
  }
  const url = base.endsWith('/chat/completions')
    ? base
    : /\/v\d+$/.test(base)
      ? `${base}/chat/completions`
      : `${base}/v1/chat/completions`
  return {
    url,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.apiKey}`
    },
    body: JSON.stringify({
      model: config.model,
      max_tokens: 1,
      messages: [{ role: 'user', content: 'ping' }]
    })
  }
}
