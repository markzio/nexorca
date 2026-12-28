import { readFile, stat } from 'node:fs/promises'
import { relative } from 'node:path'
import type { NexHubSessionMeta, SessionTranscriptReader } from '../contracts/session'
import type {
  NexHubLocalArtifactItem,
  NexHubLocalRecordsSnapshot,
  NexHubLocalSessionItem,
  NexHubRecordSyncStatus,
  NexHubRegisteredProject
} from '../contracts/nexhub-types'
import type { StateStore } from '../storage/state-store'
import { readSyncState, type SyncStateEntry, type SyncStateMap } from '../storage/sync-state-store'
import { type DriveToUncMap, findRegisteredProjectOwner } from './nexhub-project-registry'
import { collectWorkspaceArtifacts } from './nexhub-sync-io'
import {
  encodeNexHubBinaryPayload,
  mapAgentToSource,
  serializeNexHubSessionToJsonl,
  sessionStoryName
} from './nexhub-sync-payload'

function resolveSyncStatus(input: {
  readonly rawMd5: string
  readonly cached: SyncStateEntry | undefined
  readonly sourceVersion: string | null
}): NexHubRecordSyncStatus {
  const cached = input.cached
  if (!cached) {
    return 'pending'
  }
  if (cached.sourceVersion && input.sourceVersion && cached.sourceVersion === input.sourceVersion) {
    return 'synced'
  }
  return cached.rawMd5 === input.rawMd5 ? 'synced' : 'outdated'
}

/**
 * Session rows: one transcript read per session that is synced, needed only when the host gave
 * no version to compare by; artifacts: scanned from the registered project folders.
 */
export async function collectNexHubLocalRecords(options: {
  readonly state: StateStore
  readonly registeredProjects: readonly NexHubRegisteredProject[]
  readonly driveMap?: DriveToUncMap
  readonly sanitize: boolean
  readonly sessions: readonly NexHubSessionMeta[]
  readonly readTranscript: SessionTranscriptReader
}): Promise<NexHubLocalRecordsSnapshot> {
  const syncState = await readSyncState(options.state)
  const sessionItems: NexHubLocalSessionItem[] = []

  for (const session of options.sessions) {
    if (session.messageCount <= 0) {
      continue
    }
    const workspacePath = session.cwd || ''
    const owner = await findRegisteredProjectOwner({
      cwd: workspacePath,
      registeredProjects: options.registeredProjects,
      driveMap: options.driveMap
    })
    if (!owner) {
      continue
    }
    const projectSlug = owner.slug
    const storyName = sessionStoryName(session, projectSlug)
    const syncEntry = syncState[storyName]
    let syncStatus = resolveSyncStatus({
      rawMd5: '',
      cached: syncEntry,
      sourceVersion: session.sourceVersion
    })
    if (syncStatus !== 'synced') {
      const transcript = await options.readTranscript(session)
      syncStatus = transcript
        ? resolveSyncStatus({
            rawMd5: encodeNexHubBinaryPayload(
              serializeNexHubSessionToJsonl({
                session,
                slug: projectSlug,
                sanitize: options.sanitize,
                rawTranscriptText: transcript,
                knownSkillNames: new Set()
              }).rawBytes
            ).rawMd5,
            cached: syncEntry,
            sourceVersion: null
          })
        : 'pending'
    }

    sessionItems.push({
      sessionId: session.sessionId,
      storyName,
      title: session.title || session.sessionId,
      provider: mapAgentToSource(session.agent),
      projectSlug,
      workspacePath,
      messageCount: session.messageCount,
      totalTokens: session.totalTokens,
      model: session.model || null,
      updatedAt: session.updatedAt || session.modifiedAt,
      registered: true,
      syncStatus,
      synced: syncStatus === 'synced',
      uploadedAt: syncEntry?.uploadedAt ?? null
    })
  }
  sessionItems.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))

  const artifactItems: NexHubLocalArtifactItem[] = []
  for (const project of options.registeredProjects) {
    if (!project.available) {
      continue
    }
    const entries = await collectWorkspaceArtifacts(project.path, project.slug)
    for (const entry of entries) {
      const [info, rawBytes] = await Promise.all([
        stat(entry.filePath).catch(() => null),
        readFile(entry.filePath).catch(() => null)
      ])
      const rawMd5 = rawBytes ? encodeNexHubBinaryPayload(new Uint8Array(rawBytes)).rawMd5 : ''
      const syncEntry = syncState[entry.storyName]
      const syncStatus = resolveSyncStatus({
        rawMd5,
        cached: syncEntry,
        sourceVersion: null
      })
      artifactItems.push({
        storyName: entry.storyName,
        projectSlug: project.slug,
        projectTitle: project.displayName,
        relativePath: relative(project.path, entry.filePath).replaceAll('\\', '/'),
        filePath: entry.filePath,
        sizeBytes: info?.size ?? 0,
        updatedAt: new Date(entry.mtimeMs).toISOString(),
        registered: true,
        syncStatus,
        synced: syncStatus === 'synced',
        uploadedAt: syncEntry?.uploadedAt ?? null
      })
    }
  }
  artifactItems.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))

  return {
    scannedAt: new Date().toISOString(),
    sessions: sessionItems,
    artifacts: artifactItems
  }
}
