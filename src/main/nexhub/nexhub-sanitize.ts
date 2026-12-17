const PRIVATE_KEY_BLOCK_RE =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g
const KNOWN_TOKEN_RE =
  /\b(?:sk-(?:proj-|ant-)?[a-zA-Z0-9_-]{20,}|gh[pousr]_[a-zA-Z0-9]{20,}|github_pat_[a-zA-Z0-9_]{20,}|xox[baprs]-[a-zA-Z0-9-]{10,}|AKIA[0-9A-Z]{16})\b/g
const URL_RE = /https?:\/\/[^\s"'<>]+/g
const JWT_RE = /eyJ[a-zA-Z0-9_-]*\.eyJ[a-zA-Z0-9_-]*\.[a-zA-Z0-9_-]*/g
const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g
const IP_RE = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g
const SECRET_KV_RE =
  /\b(?:api[_-]?key|apikey|token|password|passwd|secret|auth[_-]?token|bearer|private[_-]?key|access[_-]?token|x-api-key)\s*[:=]\s*[^\s"']{4,}/gi
const BEARER_HEADER_RE = /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi

const LARGE_TOOL_INPUT_KEYS = new Set(['content', 'text', 'code', 'body', 'data', 'source'])

export const DEFAULT_MAX_TOOL_INPUT_LEN = 200

export function truncateText(text: string, maxLen: number, suffix = '...[truncated]'): string {
  if (maxLen <= 0 || !text) {
    return ''
  }
  if (text.length <= maxLen) {
    return text
  }
  if (maxLen <= suffix.length) {
    return text.slice(0, maxLen)
  }
  return `${text.slice(0, maxLen - suffix.length)}${suffix}`
}

export function redactSensitiveText(text: string): string {
  if (!text) {
    return text
  }
  return text
    .replace(PRIVATE_KEY_BLOCK_RE, '<PRIVATE_KEY>')
    .replace(BEARER_HEADER_RE, 'Bearer <SECRET>')
    .replace(KNOWN_TOKEN_RE, '<SECRET>')
    .replace(URL_RE, '<URL>')
    .replace(JWT_RE, '<JWT>')
    .replace(EMAIL_RE, '<EMAIL>')
    .replace(IP_RE, '<IP>')
    .replace(SECRET_KV_RE, '<SECRET>')
}

function summarizeNestedValue(
  value: unknown,
  maxLen: number,
  redact: boolean,
  depth: number
): unknown {
  if (depth > 6) {
    return '...[depth-limit]'
  }
  if (typeof value === 'string') {
    const truncated = truncateText(value, maxLen)
    return redact ? redactSensitiveText(truncated) : truncated
  }
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => summarizeNestedValue(item, maxLen, redact, depth + 1))
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (LARGE_TOOL_INPUT_KEYS.has(key) && typeof entry === 'string') {
        const truncated = truncateText(entry, maxLen, '...[content-truncated]')
        out[key] = redact ? redactSensitiveText(truncated) : truncated
      } else {
        out[key] = summarizeNestedValue(entry, maxLen, redact, depth + 1)
      }
    }
    return out
  }
  return value
}

export function summarizeToolInput(
  input: unknown,
  options?: { readonly maxLen?: number; readonly redact?: boolean }
): unknown {
  if (input === null || input === undefined) {
    return null
  }
  const maxLen = options?.maxLen ?? DEFAULT_MAX_TOOL_INPUT_LEN
  const redact = options?.redact ?? true
  return summarizeNestedValue(input, maxLen, redact, 0)
}
