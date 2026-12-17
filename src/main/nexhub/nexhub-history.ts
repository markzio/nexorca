import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type {
  NexHubExecutionRecord,
  NexHubExecutionStatus
} from '../../shared/nexhub/nexhub-types'
import { isRecord } from './nexhub-catalog-parsers'

const MAX_HISTORY_RECORDS = 50

function normalizeRecord(raw: unknown): NexHubExecutionRecord | null {
  if (!isRecord(raw)) {
    return null
  }
  const status = raw.status
  if (status !== 'success' && status !== 'partial' && status !== 'failed') {
    return null
  }
  if (
    typeof raw.id !== 'string' ||
    typeof raw.operation !== 'string' ||
    typeof raw.startedAt !== 'string' ||
    typeof raw.finishedAt !== 'string' ||
    typeof raw.durationMs !== 'number' ||
    typeof raw.summary !== 'string'
  ) {
    return null
  }
  return {
    id: raw.id,
    operation: raw.operation,
    status,
    startedAt: raw.startedAt,
    finishedAt: raw.finishedAt,
    durationMs: raw.durationMs,
    summary: raw.summary,
    ...(typeof raw.error === 'string' && raw.error ? { error: raw.error } : {})
  }
}

export class NexHubExecutionHistory {
  private readonly filePath: string
  private loaded = false
  private records: NexHubExecutionRecord[] = []

  constructor(stateDir: string) {
    this.filePath = join(stateDir, 'nexhub', 'execution-history.json')
  }

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) {
      return
    }
    this.loaded = true
    try {
      const raw = await readFile(this.filePath, 'utf8')
      const parsed: unknown = JSON.parse(raw)
      if (isRecord(parsed) && Array.isArray(parsed.records)) {
        this.records = parsed.records
          .map(normalizeRecord)
          .filter((item): item is NexHubExecutionRecord => item !== null)
          .slice(0, MAX_HISTORY_RECORDS)
      }
    } catch {
      this.records = []
    }
  }

  private async persist(): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true })
    await writeFile(
      this.filePath,
      `${JSON.stringify({ version: 1, records: this.records }, null, 2)}\n`,
      'utf8'
    )
  }

  async append(entry: {
    readonly operation: string
    readonly status: NexHubExecutionStatus
    readonly startedAtMs: number
    readonly summary: string
    readonly error?: string
  }): Promise<NexHubExecutionRecord> {
    await this.ensureLoaded()
    const finishedAtMs = Date.now()
    const record: NexHubExecutionRecord = {
      id: randomUUID().slice(0, 12),
      operation: entry.operation,
      status: entry.status,
      startedAt: new Date(entry.startedAtMs).toISOString(),
      finishedAt: new Date(finishedAtMs).toISOString(),
      durationMs: Math.max(0, finishedAtMs - entry.startedAtMs),
      summary: entry.summary,
      ...(entry.error ? { error: entry.error.slice(0, 500) } : {})
    }
    this.records = [record, ...this.records].slice(0, MAX_HISTORY_RECORDS)
    await this.persist().catch(() => {})
    return record
  }

  async list(limit = MAX_HISTORY_RECORDS): Promise<readonly NexHubExecutionRecord[]> {
    await this.ensureLoaded()
    const count = Math.max(1, Math.min(MAX_HISTORY_RECORDS, Math.round(limit)))
    return this.records.slice(0, count)
  }
}
