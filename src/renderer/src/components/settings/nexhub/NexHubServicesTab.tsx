import type React from 'react'
import type {
  NexHubModelServicePublicConfig,
  NexHubModelTestResult,
  NexHubPreloadApi,
  NexHubSshConnectionPublic,
  NexHubSshListState,
  NexHubSshMcpSyncSummary,
  NexHubSshTestResult
} from '../../../../../shared/nexhub/nexhub-types'
import { useTranslate } from '@/i18n/use-translate'
import { NexHubModelServiceSection } from './NexHubModelServiceSection'
import { NexHubSshSection } from './NexHubSshSection'

type NexHubServicesTabProps = {
  readonly nexhubApi: NexHubPreloadApi
  readonly busy: string | null
  readonly modelConfig: NexHubModelServicePublicConfig | null
  readonly modelTestResult: NexHubModelTestResult | null
  readonly sshState: NexHubSshListState | null
  readonly sshTestResult: NexHubSshTestResult | null
  readonly sshMcpSync: NexHubSshMcpSyncSummary | null
  readonly onModelConfigChange: (value: NexHubModelServicePublicConfig) => void
  readonly onModelTestResultChange: (value: NexHubModelTestResult | null) => void
  readonly onSshStateChange: (value: NexHubSshListState) => void
  readonly onSshTestResultChange: (value: NexHubSshTestResult | null) => void
  readonly onSshMcpSyncChange: (value: NexHubSshMcpSyncSummary) => void
  readonly runAction: (key: string, fn: () => Promise<string | null>) => Promise<void>
  readonly loadAll: () => Promise<void>
}

export function NexHubServicesTab({
  nexhubApi,
  busy,
  modelConfig,
  modelTestResult,
  sshState,
  sshTestResult,
  sshMcpSync,
  onModelConfigChange,
  onModelTestResultChange,
  onSshStateChange,
  onSshTestResultChange,
  onSshMcpSyncChange,
  runAction,
  loadAll
}: NexHubServicesTabProps): React.JSX.Element {
  const t = useTranslate()

  return (
    <div className="space-y-6">
      <NexHubModelServiceSection
        modelConfig={modelConfig}
        testResult={modelTestResult}
        busy={busy}
        onSave={async (input) => {
          await runAction('model-save', async () => {
            const saved = await nexhubApi.modelSave(input)
            onModelConfigChange(saved)
            onModelTestResultChange(null)
            await loadAll()
            return t('settings.nexhub.modelSavedToast', 'Model service configuration saved.')
          })
        }}
        onTest={async () => {
          await runAction('model-test', async () => {
            const res = await nexhubApi.modelTest()
            onModelTestResultChange(res)
            await loadAll()
            if (!res.connected) {
              throw new Error(res.error || 'Model test failed.')
            }
            return t('settings.nexhub.modelTestSuccessToast', 'Model service connectivity verified.')
          })
        }}
        onClear={async () => {
          await runAction('model-clear', async () => {
            const cleared = await nexhubApi.modelClear()
            onModelConfigChange(cleared)
            onModelTestResultChange(null)
            await loadAll()
            return t('settings.nexhub.modelClearedToast', 'Model service configuration cleared.')
          })
        }}
      />

      <NexHubSshSection
        sshState={sshState}
        lastTestResult={sshTestResult}
        lastMcpSync={sshMcpSync}
        busy={busy}
        onSave={async (input) => {
          let savedConn: NexHubSshConnectionPublic | null = null
          await runAction('ssh-save', async () => {
            const outcome = await nexhubApi.sshSave(input)
            savedConn = outcome.connection
            onSshMcpSyncChange(outcome.mcpSync)
            await loadAll()
            return t('settings.nexhub.sshSavedToast', 'SSH host saved and ssh-mcp synced.')
          })
          return savedConn
        }}
        onDelete={async (id) => {
          await runAction('ssh-delete', async () => {
            const outcome = await nexhubApi.sshDelete(id)
            onSshMcpSyncChange(outcome.mcpSync)
            onSshTestResultChange(null)
            await loadAll()
            return t('settings.nexhub.sshDeletedToast', 'SSH host deleted.')
          })
        }}
        onSetDefault={async (id) => {
          await runAction('ssh-default', async () => {
            const next = await nexhubApi.sshSetDefault(id)
            onSshStateChange(next)
            await loadAll()
            return t('settings.nexhub.sshDefaultUpdatedToast', 'Default SSH host updated.')
          })
        }}
        onTest={async (id) => {
          await runAction('ssh-test', async () => {
            const result = await nexhubApi.sshTest(id)
            onSshTestResultChange(result)
            if (result.mcpSync) {
              onSshMcpSyncChange(result.mcpSync)
            }
            await loadAll()
            if (!result.keyVerified) {
              throw new Error(result.errors[0] || result.message)
            }
            return t('settings.nexhub.sshTestSuccessToast', 'SSH key verified and ssh-mcp synced.')
          })
        }}
        onSyncMcp={async () => {
          await runAction('ssh-sync', async () => {
            const summary = await nexhubApi.sshSyncMcp()
            onSshMcpSyncChange(summary)
            await loadAll()
            return t('settings.nexhub.sshSyncDoneToast', 'ssh-mcp profiles synced to clients.')
          })
        }}
      />
    </div>
  )
}
