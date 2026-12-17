import { readFile, stat } from 'node:fs/promises'
import { relative } from 'node:path'
import type { AiVaultSession } from '../../shared/ai-vault/contracts/ai-vault-types'
import type {
  NexHubLocalArtifactItem,
  NexHubLocalRecordsSnapshot,
  NexHubLocalSessionItem,
  NexHubRecordSyncStatus,
  NexHubRegisteredProject
} from '../../shared/nexhub/nexhub-types'
import { type DriveToUncMap, findRegisteredProjectOwner } from './nexhub-project-registry'
import {
  collectWorkspaceArtifacts,
  readSyncState,
  tryReadTranscriptFile
} from './nexhub-sync-io'
import {
  encodeNexHubBinaryPayload,
  serializeAiVaultSessionToJsonl
} from './nexhub-sync-payload'

function resolveSyncStatus(input: {
  readonly rawMd5: string
  readonly cachedMd5: string | undefined
}): NexHubRecordSyncStatus {
  if (!input.cachedMd5) {
    return 'pending'
  }
  return input.cachedMd5 === input.rawMd5 ? 'synced' : 'outdated'
}

export async function collectNexHubLocalRecords(options: {
  readonly syncStatePath: string
  readonly registeredProjects: readonly NexHubRegisteredProject[]
  readonly driveMap?: DriveToUncMap
  readonly sanitize: boolean
  readonly sessions: readonly AiVaultSession[]
}): Promise<NexHubLocalRecordsSnapshot> {
  const syncState = await readSyncState(options.syncStatePath)
  const sessionItems: NexHubLocalSessionItem[] = []

  for (const session of options.sessions) {
    if (session.messageCount <= 0 && session.previewMessages.length === 0) {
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
    const rawTranscript = await tryReadTranscriptFile(session.filePath)
    const serialized = serializeAiVaultSessionToJsonl({
      session,
      slug: projectSlug,
      sanitize: options.sanitize,
      rawTranscriptText: rawTranscript,
      knownSkillNames: new Set()
    })
    const encoded = encodeNexHubBinaryPayload(serialized.rawBytes)
    const syncEntry = syncState[serialized.storyName]
    const syncStatus = resolveSyncStatus({
      rawMd5: encoded.rawMd5,
      cachedMd5: syncEntry?.rawMd5
    })
    const updatedAt =
      session.updatedAt || session.modifiedAt || new Date(serialized.lastModifiedMs).toISOString()

    sessionItems.push({
      sessionId: session.sessionId,
      storyName: serialized.storyName,
      title: session.title || session.sessionId,
      provider: serialized.source,
      projectSlug,
      workspacePath,
      messageCount: session.messageCount,
      totalTokens: serialized.tokenUsage.totalTokens,
      model: serialized.tokenUsage.model || null,
      updatedAt,
      registered: true,
      syncStatus,
      synced: syncStatus === 'synced',
      uploadedAt: syncEntry?.uploadedAt ?? null,
      filePath: session.filePath,
      preview: session.previewMessages.slice(0, 6).map((msg) => ({
        role: msg.role,
        text: msg.text.slice(0, 320)
      }))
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
        cachedMd5: syncEntry?.rawMd5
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
