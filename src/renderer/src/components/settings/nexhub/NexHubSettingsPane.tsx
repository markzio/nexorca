import type React from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { NexHubAssetsSection } from './NexHubAssetsSection'
import { NexHubConnectionSection } from './NexHubConnectionSection'
import { NexHubDiagnosticsSection } from './NexHubDiagnosticsSection'
import { NexHubLocalRecordsSection } from './NexHubLocalRecordsSection'
import { NexHubLogsDialog } from './NexHubLogsDialog'
import { NexHubOverviewSection } from './NexHubOverviewSection'
import { NexHubRegisteredProjectsSection } from './NexHubRegisteredProjectsSection'
import { NexHubServicesTab } from './NexHubServicesTab'
import { NexHubSyncSection } from './NexHubSyncSection'
import {
  type NexHubSubTab,
  parseNexHubPositiveInt,
  useNexHubWorkbenchState
} from './useNexHubWorkbenchState'

export function NexHubSettingsPane(): React.JSX.Element {
  const t = useTranslate()
  const state = useNexHubWorkbenchState()
  const { nexhubApi } = state

  if (!nexhubApi) {
    return (
      <div className="py-4 text-sm text-muted-foreground">
        {t(
          'settings.nexhub.desktopOnlyNotice',
          'NexHub management is available in the desktop app.'
        )}
      </div>
    )
  }

  const configured = Boolean(state.status?.config.configured)

  const runSync = (dryRun: boolean): void => {
    void state.runAction(dryRun ? 'sync-preview' : 'sync', async () => {
      const parsedDays =
        state.sinceDays.trim() && /^\d+$/.test(state.sinceDays.trim())
          ? Number.parseInt(state.sinceDays.trim(), 10)
          : undefined
      const result = await nexhubApi.sync({
        dryRun,
        includeArtifacts: state.includeArtifacts,
        sanitize: state.sanitizeSessions,
        reportTokens: state.reportTokens,
        ...(parsedDays !== undefined ? { sinceDays: parsedDays } : {})
      })
      state.setSyncResult(result)
      await state.loadAll()
      if (state.activeTab === 'sync') {
        void state.loadLocalRecords()
      }
      return dryRun
        ? t('settings.nexhub.dryRunCompleteToast', 'Sync preview completed.')
        : t('settings.nexhub.syncCompleteToast', 'NexHub sync completed.')
    })
  }

  const handleAutoSyncAction = (action: 'start' | 'stop' | 'restart'): void => {
    void state.runAction(`autosync-${action}`, async () => {
      await nexhubApi.autoSyncAction(action)
      await state.loadAll()
      return t('settings.nexhub.autoSyncUpdatedToast', 'Auto-sync updated.')
    })
  }

  const handleSendHeartbeat = (): void => {
    void state.runAction('heartbeat', async () => {
      const hb = await nexhubApi.sendHeartbeat()
      await state.loadAll()
      if (hb.lastError) {
        throw new Error(hb.lastError)
      }
      return t('settings.nexhub.heartbeatSentToast', 'Environment heartbeat reported.')
    })
  }

  const handleRunSelfCheck = (switchToDiagnostics = false): void => {
    if (switchToDiagnostics) {
      state.setActiveTab('diagnostics')
    }
    void state.runAction('self-check', async () => {
      const report = await nexhubApi.selfCheck()
      state.setSelfCheckReport(report)
      await state.loadAll()
      return t('settings.nexhub.selfCheckDoneToast', 'Deployment self-check completed.')
    })
  }

  const handleRefresh = (): void => {
    void state.runAction('refresh', async () => {
      await state.loadAll()
      return t('settings.nexhub.refreshedToast', 'NexHub status refreshed.')
    })
  }

  const handleOpenLogsDialog = (): void => {
    state.setLogsDialogOpen(true)
    void state.runAction('load-log', async () => {
      state.setAutoSyncLog(await nexhubApi.autoSyncLog(120))
      return null
    })
  }

  const tabs: readonly { readonly id: NexHubSubTab; readonly label: string }[] = [
    { id: 'overview', label: t('settings.nexhub.tabOverview', 'Overview') },
    { id: 'sync', label: t('settings.nexhub.tabSync', 'Sync & Sessions') },
    { id: 'assets', label: t('settings.nexhub.tabAssets', 'Assets') },
    { id: 'services', label: t('settings.nexhub.tabServices', 'Model & SSH') },
    { id: 'diagnostics', label: t('settings.nexhub.tabDiagnostics', 'Status & Logs') }
  ]

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-1.5 border-b border-border pb-3">
        {tabs.map((tab) => (
          <Button
            key={tab.id}
            size="sm"
            variant={state.activeTab === tab.id ? 'default' : 'ghost'}
            onClick={() => state.setActiveTab(tab.id)}
          >
            {tab.label}
          </Button>
        ))}
      </div>

      {state.activeTab === 'overview' ? (
        <div className="space-y-6">
          <NexHubOverviewSection
            status={state.status}
            busy={state.busy}
            onRefresh={handleRefresh}
            onQuickSync={() => runSync(false)}
            onSendHeartbeat={handleSendHeartbeat}
            onRunSelfCheck={() => handleRunSelfCheck(true)}
            onAutoSyncAction={handleAutoSyncAction}
          />
          <NexHubConnectionSection
            status={state.status}
            serverUrl={state.serverUrl}
            apiKey={state.apiKey}
            channel={state.channel}
            busy={state.busy}
            onServerUrlChange={state.setServerUrl}
            onApiKeyChange={state.setApiKey}
            onChannelChange={state.setChannel}
            onRefresh={handleRefresh}
            onSave={() =>
              void state.runAction('save-config', async () => {
                const saved = await nexhubApi.saveConfig({
                  serverUrl: state.serverUrl.trim(),
                  ...(state.apiKey.trim() ? { token: state.apiKey.trim() } : {}),
                  channel: state.channel,
                  sanitizeSessions: state.sanitizeSessions,
                  reportTokenUsage: state.reportTokens,
                  autoSyncIntervalSec: parseNexHubPositiveInt(state.autoSyncIntervalSec, 300),
                  tokenSyncIntervalSec: parseNexHubPositiveInt(state.tokenSyncIntervalSec, 3600),
                  envHeartbeatEnabled: state.envHeartbeatEnabled,
                  envHeartbeatIntervalSec: parseNexHubPositiveInt(
                    state.envHeartbeatIntervalSec,
                    900
                  )
                })
                state.setApiKey('')
                state.setServerUrl(saved.serverUrl ?? state.serverUrl.trim())
                await state.loadAll()
                return t('settings.nexhub.connectedToast', 'Connected and verified NexHub.')
              })
            }
            onImportLegacy={() =>
              void state.runAction('import-legacy', async () => {
                const saved = await nexhubApi.importLegacyConfig()
                state.setApiKey('')
                state.setServerUrl(saved.serverUrl ?? '')
                state.setChannel(saved.channel)
                await state.loadAll()
                return t('settings.nexhub.importedToast', 'Imported credentials from ~/.nex.')
              })
            }
            onClear={() =>
              void state.runAction('clear-config', async () => {
                await nexhubApi.clearConfig()
                state.setApiKey('')
                state.setCatalog(null)
                await state.loadAll()
                return t('settings.nexhub.disconnectedToast', 'Disconnected from NexHub.')
              })
            }
          />
        </div>
      ) : null}

      {state.activeTab === 'sync' ? (
        <div className="space-y-6">
          <NexHubSyncSection
            configured={configured}
            autoSync={state.status?.autoSync ?? null}
            heartbeat={state.status?.heartbeat ?? null}
            sanitizeSessions={state.sanitizeSessions}
            reportTokens={state.reportTokens}
            includeArtifacts={state.includeArtifacts}
            sinceDays={state.sinceDays}
            autoSyncIntervalSec={state.autoSyncIntervalSec}
            tokenSyncIntervalSec={state.tokenSyncIntervalSec}
            envHeartbeatEnabled={state.envHeartbeatEnabled}
            envHeartbeatIntervalSec={state.envHeartbeatIntervalSec}
            syncResult={state.syncResult}
            busy={state.busy}
            onSanitizeChange={(checked) => {
              state.setSanitizeSessions(checked)
              if (configured) {
                void nexhubApi.updateSettings({ sanitizeSessions: checked }).catch(() => {})
              }
            }}
            onReportTokensChange={(checked) => {
              state.setReportTokens(checked)
              if (configured) {
                void nexhubApi.updateSettings({ reportTokenUsage: checked }).catch(() => {})
              }
            }}
            onIncludeArtifactsChange={state.setIncludeArtifacts}
            onSinceDaysChange={state.setSinceDays}
            onAutoSyncIntervalChange={state.setAutoSyncIntervalSec}
            onTokenSyncIntervalChange={state.setTokenSyncIntervalSec}
            onEnvHeartbeatEnabledChange={(checked) => {
              state.setEnvHeartbeatEnabled(checked)
              if (configured) {
                void nexhubApi
                  .updateSettings({ envHeartbeatEnabled: checked })
                  .then(() => state.loadAll())
                  .catch(() => {})
              }
            }}
            onEnvHeartbeatIntervalChange={state.setEnvHeartbeatIntervalSec}
            onSaveSchedule={() =>
              void state.runAction('save-schedule', async () => {
                const updated = await nexhubApi.updateSettings({
                  autoSyncIntervalSec: parseNexHubPositiveInt(state.autoSyncIntervalSec, 300),
                  tokenSyncIntervalSec: parseNexHubPositiveInt(state.tokenSyncIntervalSec, 3600),
                  envHeartbeatEnabled: state.envHeartbeatEnabled,
                  envHeartbeatIntervalSec: parseNexHubPositiveInt(
                    state.envHeartbeatIntervalSec,
                    900
                  )
                })
                state.setAutoSyncIntervalSec(String(updated.autoSyncIntervalSec))
                state.setTokenSyncIntervalSec(String(updated.tokenSyncIntervalSec))
                state.setEnvHeartbeatIntervalSec(String(updated.envHeartbeatIntervalSec))
                await state.loadAll()
                return t('settings.nexhub.scheduleSavedToast', 'Scheduler intervals saved.')
              })
            }
            onSendHeartbeat={handleSendHeartbeat}
            onSyncNow={() => runSync(false)}
            onPreviewSync={() => runSync(true)}
            onAutoSyncAction={handleAutoSyncAction}
            onOpenLogsDialog={handleOpenLogsDialog}
          />
          <NexHubRegisteredProjectsSection
            registeredProjects={state.status?.registeredProjects ?? []}
            workspaceProjects={state.status?.projects ?? []}
            busy={state.busy}
            onRegister={async (input) => {
              await state.runAction('project-register', async () => {
                await nexhubApi.registerProject(input)
                await state.loadAll()
                void state.loadLocalRecords()
                return t('settings.nexhub.projectRegisteredToast', 'Project registered for sync.')
              })
            }}
            onUnregister={async (projectPath) => {
              await state.runAction('project-unregister', async () => {
                await nexhubApi.unregisterProject(projectPath)
                await state.loadAll()
                void state.loadLocalRecords()
                return t(
                  'settings.nexhub.projectUnregisteredToast',
                  'Project removed from sync scope.'
                )
              })
            }}
          />
          <NexHubLocalRecordsSection
            records={state.localRecords}
            loading={state.loadingRecords}
            onRefresh={() => void state.loadLocalRecords()}
          />
        </div>
      ) : null}

      {state.activeTab === 'assets' ? (
        <NexHubAssetsSection
          configured={configured}
          availableTargets={state.status?.availableTargets ?? []}
          selectedTargets={state.selectedTargets}
          selectedKinds={state.selectedKinds}
          skillFilter={state.skillFilter}
          catalog={state.catalog}
          installed={state.installed}
          deployOutcome={state.deployOutcome}
          busy={state.busy}
          onSelectedTargetsChange={(nextTargets) => {
            state.setSelectedTargets(nextTargets)
            if (configured) {
              void nexhubApi.updateSettings({ defaultTargets: nextTargets }).catch(() => {})
            }
          }}
          onSelectedKindsChange={state.setSelectedKinds}
          onSkillFilterChange={state.setSkillFilter}
          onDeployAssets={() =>
            void state.runAction('deploy-assets', async () => {
              if (state.selectedTargets.length === 0 || state.selectedKinds.length === 0) {
                return null
              }
              const outcome = await nexhubApi.deployAssets({
                kinds: state.selectedKinds,
                targets: state.selectedTargets
              })
              state.setDeployOutcome(outcome)
              await state.loadAll()
              return t(
                'settings.nexhub.assetsSyncedToast',
                'Synced selected Nex assets to {{count}} platform(s).',
                { count: outcome.targets.length }
              )
            })
          }
          onInstallSkill={(skillId) =>
            void state.runAction(`install:${skillId}`, async () => {
              if (state.selectedTargets.length === 0) {
                throw new Error(
                  t('settings.nexhub.selectTargetFirst', 'Select at least one target platform first.')
                )
              }
              const res = await nexhubApi.installSkill({
                skill: skillId,
                targets: state.selectedTargets
              })
              await state.loadAll()
              return t('settings.nexhub.skillInstalledToast', 'Installed {{skill}}@{{version}}.', {
                skill: res.skill,
                version: res.version
              })
            })
          }
          onRemoveSkill={(skillId) =>
            void state.runAction(`remove:${skillId}`, async () => {
              const res = await nexhubApi.removeSkill({ skill: skillId })
              await state.loadAll()
              return t('settings.nexhub.skillRemovedToast', 'Removed {{skill}}.', {
                skill: res.skill
              })
            })
          }
        />
      ) : null}

      {state.activeTab === 'services' ? (
        <NexHubServicesTab
          nexhubApi={nexhubApi}
          busy={state.busy}
          modelConfig={state.modelConfig}
          modelTestResult={state.modelTestResult}
          sshState={state.sshState}
          sshTestResult={state.sshTestResult}
          sshMcpSync={state.sshMcpSync}
          onModelConfigChange={state.setModelConfig}
          onModelTestResultChange={state.setModelTestResult}
          onSshStateChange={state.setSshState}
          onSshTestResultChange={state.setSshTestResult}
          onSshMcpSyncChange={state.setSshMcpSync}
          runAction={state.runAction}
          loadAll={state.loadAll}
        />
      ) : null}

      {state.activeTab === 'diagnostics' ? (
        <NexHubDiagnosticsSection
          selfCheckReport={state.selfCheckReport}
          history={state.history}
          busy={state.busy}
          onRunSelfCheck={() => handleRunSelfCheck(false)}
          onRefreshHistory={handleRefresh}
          onOpenLogsDialog={handleOpenLogsDialog}
        />
      ) : null}

      <NexHubLogsDialog
        open={state.logsDialogOpen}
        logText={state.autoSyncLog}
        busy={state.busy}
        onOpenChange={state.setLogsDialogOpen}
        onRefresh={handleOpenLogsDialog}
      />
    </div>
  )
}
