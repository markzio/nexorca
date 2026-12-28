import { read, set, Callout, Text } from 'orca'
import { text } from './i18n'
import { error, locale, notice } from './state'

/** The error of the last request, if it failed. */
export function ErrorCallout() {
  const message = read(error)
  if (!message) {
    return null
  }
  return (
    <Callout tone="danger" title={text(read(locale), 'common.failed')}>
      <Text size="sm">{message}</Text>
    </Callout>
  )
}

export function NoticeCallout() {
  const message = read(notice)
  if (!message) {
    return null
  }
  return (
    <Callout tone="success">
      <Text size="sm">{message}</Text>
    </Callout>
  )
}

export function showNotice(message: string): void {
  set(notice, message)
}

export function clearNotice(): void {
  set(notice, null)
}

/** A whole number from a text field, or `fallback` when empty or not a number. */
export function readInt(raw: string, fallback: number): number {
  const parsed = Number.parseInt(raw.trim(), 10)
  return Number.isFinite(parsed) ? parsed : fallback
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`
  }
  const units = ['KB', 'MB', 'GB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit]}`
}

export function formatTime(iso: string | number | null): string {
  if (!iso) {
    return '—'
  }
  const ms = typeof iso === 'number' ? iso : Date.parse(iso)
  return Number.isFinite(ms) ? new Date(ms).toLocaleString() : String(iso)
}
