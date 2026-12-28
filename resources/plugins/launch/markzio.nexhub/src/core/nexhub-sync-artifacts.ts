import { readFile } from 'node:fs/promises'
import {
  collectWorkspaceArtifacts,
  fetchRemoteMd5,
  resolveProjectSlug,
  uploadNexHubMultipart
} from './nexhub-sync-io'
import type { SyncStateEntry } from '../storage/sync-state-store'
import { buildNexHubUploadFormData, encodeNexHubBinaryPayload } from './nexhub-sync-payload'

export type ArtifactSyncCounters = {
  scanned: number
  pending: number
  skippedSynced: number
  failed: number
  uploaded: number
}

export async function syncProjectArtifacts(input: {
  readonly fetchFn: typeof fetch
  readonly serverUrl: string
  readonly token: string
  readonly projects: readonly { readonly path: string; readonly slug?: string }[]
  readonly cutoffMs: number | null
  readonly dryRun: boolean
  readonly syncState: Record<string, SyncStateEntry>
  readonly errors: string[]
}): Promise<{ readonly counters: ArtifactSyncCounters; readonly stateDirty: boolean }> {
  const counters: ArtifactSyncCounters = {
    scanned: 0,
    pending: 0,
    skippedSynced: 0,
    failed: 0,
    uploaded: 0
  }
  let stateDirty = false

  for (const project of input.projects) {
    const slug = project.slug?.trim() || (await resolveProjectSlug(project.path))
    const artifacts = await collectWorkspaceArtifacts(project.path, slug)
    for (const artifact of artifacts) {
      if (input.cutoffMs !== null && artifact.mtimeMs < input.cutoffMs) {
        continue
      }
      counters.scanned++
      const rawBytes = await readFile(artifact.filePath).catch(() => null)
      if (!rawBytes) {
        counters.failed++
        continue
      }
      const encoded = encodeNexHubBinaryPayload(new Uint8Array(rawBytes))
      const cached = input.syncState[artifact.storyName]
      if (cached && cached.rawMd5 === encoded.rawMd5) {
        counters.skippedSynced++
        continue
      }
      const remoteMd5 = await fetchRemoteMd5(
        input.fetchFn,
        input.serverUrl,
        input.token,
        artifact.storyName
      )
      if (
        remoteMd5 !== null &&
        (remoteMd5 === encoded.encodedMd5 || remoteMd5 === encoded.rawMd5)
      ) {
        input.syncState[artifact.storyName] = {
          rawMd5: encoded.rawMd5,
          encodedMd5: encoded.encodedMd5,
          uploadedAt: new Date().toISOString()
        }
        stateDirty = true
        counters.skippedSynced++
        continue
      }
      counters.pending++
      if (input.dryRun) {
        continue
      }
      try {
        const form = buildNexHubUploadFormData({
          storyName: artifact.storyName,
          encoded,
          lastModifiedMs: artifact.mtimeMs,
          source: 'nex'
        })
        await uploadNexHubMultipart(input.fetchFn, input.serverUrl, input.token, form)
        counters.uploaded++
        input.syncState[artifact.storyName] = {
          rawMd5: encoded.rawMd5,
          encodedMd5: encoded.encodedMd5,
          uploadedAt: new Date().toISOString()
        }
        stateDirty = true
      } catch (error) {
        counters.failed++
        input.errors.push(
          `${artifact.storyName}: ${error instanceof Error ? error.message : String(error)}`
        )
      }
    }
  }

  return { counters, stateDirty }
}
