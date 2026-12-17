import { registerLazyIpcHandleGroup } from '../lazy-ipc-handle-group'

const NEXHUB_HANDLE_CHANNELS = [
  'nexhub:status',
  'nexhub:saveConfig',
  'nexhub:updateSettings',
  'nexhub:importLegacyConfig',
  'nexhub:clearConfig',
  'nexhub:catalog',
  'nexhub:installedSkills',
  'nexhub:installSkill',
  'nexhub:removeSkill',
  'nexhub:deployAssets',
  'nexhub:sync',
  'nexhub:autoSyncStatus',
  'nexhub:autoSyncAction',
  'nexhub:autoSyncLog',
  'nexhub:sendHeartbeat',
  'nexhub:selfCheck',
  'nexhub:history',
  'nexhub:localRecords',
  'nexhub:registeredProjects',
  'nexhub:registerProject',
  'nexhub:unregisterProject',
  'nexhub:modelGet',
  'nexhub:modelSave',
  'nexhub:modelClear',
  'nexhub:modelTest',
  'nexhub:sshList',
  'nexhub:sshSave',
  'nexhub:sshDelete',
  'nexhub:sshSetDefault',
  'nexhub:sshTest',
  'nexhub:sshSyncMcp'
] as const

let registered = false

export function registerLazyNexHubHandlers(): void {
  if (registered) {
    return
  }
  registered = true
  registerLazyIpcHandleGroup(NEXHUB_HANDLE_CHANNELS, async (ipc) => {
    const { registerNexHubIpcHandlers } = await import('./nexhub-ipc-handlers')
    registerNexHubIpcHandlers(ipc)
  })
}

export function startNexHubAutoSyncIfConfigured(): void {
  void import('../../nexhub/nexhub-service')
    .then(({ getNexHubService }) => getNexHubService().startAutoSyncIfEnabled())
    .catch((error: unknown) => {
      console.warn('[nexhub] startup auto-sync skipped:', error)
    })
}

export function initializeNexHubInMainProcess(): void {
  registerLazyNexHubHandlers()
  startNexHubAutoSyncIfConfigured()
}
