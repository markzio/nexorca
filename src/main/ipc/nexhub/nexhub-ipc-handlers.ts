import type {
  NexHubDeployAssetsInput,
  NexHubInstallSkillInput,
  NexHubRemoveSkillInput,
  NexHubSyncOptions,
  RegisterNexHubProjectInput,
  SaveNexHubConfigInput,
  SaveNexHubModelServiceInput,
  SaveNexHubSshConnectionInput,
  UpdateNexHubSettingsInput
} from '../../../shared/nexhub/nexhub-types'
import { getNexHubService } from '../../nexhub/nexhub-service'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'
import { isFullTrustRendererSender } from '../renderer-requests/main-renderer-sender-trust'

function assertTrusted(sender: Electron.WebContents, channel: string): void {
  if (!isFullTrustRendererSender(sender)) {
    throw new Error(`Unauthorized ${channel} sender`)
  }
}

export function registerNexHubIpcHandlers(ipc: IpcHandleRegistrar): void {
  const service = getNexHubService()

  ipc.handle('nexhub:status', (event) => {
    assertTrusted(event.sender, 'nexhub:status')
    return service.status()
  })
  ipc.handle('nexhub:saveConfig', (event, input: SaveNexHubConfigInput) => {
    assertTrusted(event.sender, 'nexhub:saveConfig')
    return service.saveConfig(input)
  })
  ipc.handle('nexhub:updateSettings', (event, input: UpdateNexHubSettingsInput) => {
    assertTrusted(event.sender, 'nexhub:updateSettings')
    return service.updateSettings(input)
  })
  ipc.handle('nexhub:importLegacyConfig', (event) => {
    assertTrusted(event.sender, 'nexhub:importLegacyConfig')
    return service.importLegacyConfig()
  })
  ipc.handle('nexhub:clearConfig', (event) => {
    assertTrusted(event.sender, 'nexhub:clearConfig')
    return service.clearConfig()
  })
  ipc.handle('nexhub:catalog', (event) => {
    assertTrusted(event.sender, 'nexhub:catalog')
    return service.catalog()
  })
  ipc.handle('nexhub:installedSkills', (event) => {
    assertTrusted(event.sender, 'nexhub:installedSkills')
    return service.installedSkills()
  })
  ipc.handle('nexhub:installSkill', (event, input: NexHubInstallSkillInput) => {
    assertTrusted(event.sender, 'nexhub:installSkill')
    return service.installSkill(input)
  })
  ipc.handle('nexhub:removeSkill', (event, input: NexHubRemoveSkillInput) => {
    assertTrusted(event.sender, 'nexhub:removeSkill')
    return service.removeSkill(input)
  })
  ipc.handle('nexhub:deployAssets', (event, input: NexHubDeployAssetsInput) => {
    assertTrusted(event.sender, 'nexhub:deployAssets')
    return service.deployAssets(input)
  })
  ipc.handle('nexhub:sync', (event, options?: NexHubSyncOptions) => {
    assertTrusted(event.sender, 'nexhub:sync')
    return service.sync(options)
  })
  ipc.handle('nexhub:autoSyncStatus', (event) => {
    assertTrusted(event.sender, 'nexhub:autoSyncStatus')
    return service.autoSyncStatus()
  })
  ipc.handle('nexhub:autoSyncAction', (event, action: 'start' | 'stop' | 'restart') => {
    assertTrusted(event.sender, 'nexhub:autoSyncAction')
    return service.autoSyncAction(action)
  })
  ipc.handle('nexhub:autoSyncLog', (event, lines?: number) => {
    assertTrusted(event.sender, 'nexhub:autoSyncLog')
    return service.autoSyncLog(lines)
  })
  ipc.handle('nexhub:sendHeartbeat', (event) => {
    assertTrusted(event.sender, 'nexhub:sendHeartbeat')
    return service.sendHeartbeat()
  })
  ipc.handle('nexhub:selfCheck', (event) => {
    assertTrusted(event.sender, 'nexhub:selfCheck')
    return service.selfCheck()
  })
  ipc.handle('nexhub:history', (event, limit?: number) => {
    assertTrusted(event.sender, 'nexhub:history')
    return service.history(limit)
  })
  ipc.handle('nexhub:localRecords', (event) => {
    assertTrusted(event.sender, 'nexhub:localRecords')
    return service.localRecords()
  })
  ipc.handle('nexhub:registeredProjects', (event) => {
    assertTrusted(event.sender, 'nexhub:registeredProjects')
    return service.registeredProjects()
  })
  ipc.handle('nexhub:registerProject', (event, input: RegisterNexHubProjectInput) => {
    assertTrusted(event.sender, 'nexhub:registerProject')
    return service.registerProject(input)
  })
  ipc.handle('nexhub:unregisterProject', (event, projectPath: string) => {
    assertTrusted(event.sender, 'nexhub:unregisterProject')
    return service.unregisterProject(projectPath)
  })
  ipc.handle('nexhub:modelGet', (event) => {
    assertTrusted(event.sender, 'nexhub:modelGet')
    return service.modelGet()
  })
  ipc.handle('nexhub:modelSave', (event, input: SaveNexHubModelServiceInput) => {
    assertTrusted(event.sender, 'nexhub:modelSave')
    return service.modelSave(input)
  })
  ipc.handle('nexhub:modelClear', (event) => {
    assertTrusted(event.sender, 'nexhub:modelClear')
    return service.modelClear()
  })
  ipc.handle('nexhub:modelTest', (event) => {
    assertTrusted(event.sender, 'nexhub:modelTest')
    return service.modelTest()
  })
  ipc.handle('nexhub:sshList', (event) => {
    assertTrusted(event.sender, 'nexhub:sshList')
    return service.sshList()
  })
  ipc.handle('nexhub:sshSave', (event, input: SaveNexHubSshConnectionInput) => {
    assertTrusted(event.sender, 'nexhub:sshSave')
    return service.sshSave(input)
  })
  ipc.handle('nexhub:sshDelete', (event, id: string) => {
    assertTrusted(event.sender, 'nexhub:sshDelete')
    return service.sshDelete(id)
  })
  ipc.handle('nexhub:sshSetDefault', (event, id: string) => {
    assertTrusted(event.sender, 'nexhub:sshSetDefault')
    return service.sshSetDefault(id)
  })
  ipc.handle('nexhub:sshTest', (event, id: string) => {
    assertTrusted(event.sender, 'nexhub:sshTest')
    return service.sshTest(id)
  })
  ipc.handle('nexhub:sshSyncMcp', (event) => {
    assertTrusted(event.sender, 'nexhub:sshSyncMcp')
    return service.sshSyncMcp()
  })
}
