import { createHash } from 'node:crypto'
import type { StateStore } from './state-store'

export type SyncStateEntry = {
  readonly rawMd5: string
  readonly encodedMd5: string
  readonly uploadedAt: string
  readonly sourceVersion?: string
}

export type SyncStateMap = Record<string, SyncStateEntry>

/** The host caps one storage value, so the map (one entry per uploaded file) is split into shards. */
const SHARD_COUNT = 32
const SHARD_PREFIX = 'sync-state/'

export function shardKey(storyName: string): string {
  const digest = createHash('sha256').update(storyName).digest('hex').slice(0, 8)
  return `${SHARD_PREFIX}${parseInt(digest, 16) % SHARD_COUNT}`
}

function parseEntry(value: unknown): SyncStateEntry | null {
  if (
    typeof value !== 'object' ||
    value === null ||
    typeof (value as SyncStateEntry).rawMd5 !== 'string' ||
    typeof (value as SyncStateEntry).encodedMd5 !== 'string' ||
    typeof (value as SyncStateEntry).uploadedAt !== 'string'
  ) {
    return null
  }
  const entry = value as SyncStateEntry
  return {
    rawMd5: entry.rawMd5,
    encodedMd5: entry.encodedMd5,
    uploadedAt: entry.uploadedAt,
    ...(entry.sourceVersion ? { sourceVersion: entry.sourceVersion } : {})
  }
}

/** Each shard as stored; null for an absent or empty shard. */
type ShardSnapshot = Map<string, string | null>

async function readShards(store: StateStore): Promise<(Record<string, unknown> | null)[]> {
  return Promise.all(
    Array.from({ length: SHARD_COUNT }, (_, index) =>
      store.read<Record<string, unknown>>(`${SHARD_PREFIX}${index}`)
    )
  )
}

function snapshotOf(shards: readonly (Record<string, unknown> | null)[]): ShardSnapshot {
  return new Map(
    shards.map((shard, index) => [
      `${SHARD_PREFIX}${index}`,
      shard && Object.keys(shard).length > 0 ? JSON.stringify(shard) : null
    ])
  )
}

/** What a map read with `readSyncState` looked like, so a later write touches only changed shards. */
const snapshots = new WeakMap<SyncStateMap, ShardSnapshot>()

export async function readSyncState(store: StateStore): Promise<SyncStateMap> {
  const shards = await readShards(store)
  const files: SyncStateMap = {}
  for (const shard of shards) {
    if (shard === null) {
      continue
    }
    for (const [storyName, entry] of Object.entries(shard)) {
      const parsed = parseEntry(entry)
      if (parsed !== null) {
        files[storyName] = parsed
      }
    }
  }
  snapshots.set(files, snapshotOf(shards))
  return files
}

export async function writeSyncState(store: StateStore, files: SyncStateMap): Promise<void> {
  const before = snapshots.get(files) ?? snapshotOf(await readShards(store))
  const next: (Record<string, SyncStateEntry> | null)[] = Array.from({ length: SHARD_COUNT }, () => null)
  for (const [storyName, entry] of Object.entries(files)) {
    const index = Number(shardKey(storyName).slice(SHARD_PREFIX.length))
    next[index] ??= {}
    next[index][storyName] = entry
  }
  await Promise.all(
    next.map(async (shard, index) => {
      const key = `${SHARD_PREFIX}${index}`
      const after = shard && Object.keys(shard).length > 0 ? JSON.stringify(shard) : null
      if (before.get(key) === after) {
        return
      }
      if (after === null) {
        await store.remove(key)
        return
      }
      await store.write(key, shard)
    })
  )
  snapshots.set(files, snapshotOf(next))
}
