import { ipcRenderer } from 'electron'
import type { NexHubPreloadApi } from '../../../shared/nexhub/nexhub-types'

export const nexhubApi: NexHubPreloadApi = {
  status: () => ipcRenderer.invoke('nexhub:status'),
  saveConfig: (input) => ipcRenderer.invoke('nexhub:saveConfig', input),
  updateSettings: (input) => ipcRenderer.invoke('nexhub:updateSettings', input),
  importLegacyConfig: () => ipcRenderer.invoke('nexhub:importLegacyConfig'),
  clearConfig: () => ipcRenderer.invoke('nexhub:clearConfig'),
  catalog: () => ipcRenderer.invoke('nexhub:catalog'),
  installedSkills: () => ipcRenderer.invoke('nexhub:installedSkills'),
  installSkill: (input) => ipcRenderer.invoke('nexhub:installSkill', input),
  removeSkill: (input) => ipcRenderer.invoke('nexhub:removeSkill', input),
  deployAssets: (input) => ipcRenderer.invoke('nexhub:deployAssets', input),
  sync: (options) => ipcRenderer.invoke('nexhub:sync', options),
  autoSyncStatus: () => ipcRenderer.invoke('nexhub:autoSyncStatus'),
  autoSyncAction: (action) => ipcRenderer.invoke('nexhub:autoSyncAction', action),
  autoSyncLog: (lines) => ipcRenderer.invoke('nexhub:autoSyncLog', lines)
}
