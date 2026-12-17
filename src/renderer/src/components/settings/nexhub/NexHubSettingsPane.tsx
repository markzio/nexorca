import type React from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import type {
  NexHubAssetKind,
  NexHubChannel,
  NexHubDeployAssetsOutcome,
  NexHubDeployment,
  NexHubSkillCatalog,
  NexHubStatus,
  NexHubSyncSummary
} from '../../../../../shared/nexhub/nexhub-types'
import { useTranslate } from '@/i18n/use-translate'
import { NexHubAssetsSection } from './NexHubAssetsSection'
import { NexHubConnectionSection } from './NexHubConnectionSection'
import { NexHubSyncSection } from './NexHubSyncSection'

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

const DEFAULT_SELECTED_KINDS: readonly NexHubAssetKind[] = ['skills', 'rules', 'agents', 'mcp']

export function NexHubSettingsPane(): React.JSX.Element {
  const t = useTranslate()
  const nexhubApi = window.api?.nexhub
  const initializedRef = useRef(false)

  const [status, setStatus] = useState<NexHubStatus | null>(null)
  const [catalog, setCatalog] = useState<NexHubSkillCatalog | null>(null)
  const [installed, setInstalled] = useState<readonly NexHubDeployment[]>([])
  const [busy, setBusy] = useState<string | null>(null)

  const [serverUrl, setServerUrl] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [channel, setChannel] = useState<NexHubChannel>('stable')
  const [sanitizeSessions, setSanitizeSessions] = useState(true)
  const [reportTokens, setReportTokens] = useState(true)
  const [includeArtifacts, setIncludeArtifacts] = useState(true)
  const [dryRun, setDryRun] = useState(false)
  const [sinceDays, setSinceDays] = useState('')
  const [selectedTargets, setSelectedTargets] = useState<readonly string[]>([])
  const [selectedKinds, setSelectedKinds] = useState<readonly NexHubAssetKind[]>(
    DEFAULT_SELECTED_KINDS
  )
  const [skillFilter, setSkillFilter] = useState('')

  const [syncResult, setSyncResult] = useState<NexHubSyncSummary | null>(null)
  const [deployOutcome, setDeployOutcome] = useState<NexHubDeployAssetsOutcome | null>(null)
  const [autoSyncLog, setAutoSyncLog] = useState<string | null>(null)

  const loadAll = useCallback(async () => {
    if (!nexhubApi) {
      return
    }
    const nextStatus = await nexhubApi.status()
    setStatus(nextStatus)
    if (!initializedRef.current) {
      initializedRef.current = true
      setServerUrl(nextStatus.config.serverUrl ?? nextStatus.config.legacyServerUrl ?? '')
      setChannel(nextStatus.config.channel)
      setSanitizeSessions(nextStatus.config.sanitizeSessions)
      setReportTokens(nextStatus.config.reportTokenUsage)
      if (nextStatus.config.defaultTargets.length > 0) {
        setSelectedTargets(nextStatus.config.defaultTargets)
      }
    }
    const [installedList, catalogData] = await Promise.all([
      nexhubApi.installedSkills().catch(() => [] as readonly NexHubDeployment[]),
      nextStatus.config.configured ? nexhubApi.catalog().catch(() => null) : Promise.resolve(null)
    ])
    setInstalled(installedList)
    setCatalog(catalogData)
  }, [nexhubApi])

  useEffect(() => {
    void loadAll().catch((error) => {
      toast.error(errorMessage(error))
    })
  }, [loadAll])

  const runAction = useCallback(
    async (key: string, fn: () => Promise<string | null>) => {
      if (!nexhubApi || busy !== null) {
        return
      }
      setBusy(key)
      try {
        const message = await fn()
        if (message) {
          toast.success(message)
        }
      } catch (error) {
        toast.error(errorMessage(error))
      } finally {
        setBusy(null)
      }
    },
    [busy, nexhubApi]
  )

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

  const configured = Boolean(status?.config.configured)

  return (
    <div className="space-y-6">
      <NexHubConnectionSection
        status={status}
        serverUrl={serverUrl}
        apiKey={apiKey}
        channel={channel}
        busy={busy}
        onServerUrlChange={setServerUrl}
        onApiKeyChange={setApiKey}
        onChannelChange={setChannel}
        onRefresh={() =>
          void runAction('refresh', async () => {
            await loadAll()
            return t('settings.nexhub.refreshedToast', 'NexHub status refreshed.')
          })
        }
        onSave={() =>
          void runAction('save-config', async () => {
            const saved = await nexhubApi.saveConfig({
              serverUrl: serverUrl.trim(),
              ...(apiKey.trim() ? { token: apiKey.trim() } : {}),
              channel,
              sanitizeSessions,
              reportTokenUsage: reportTokens
            })
            setApiKey('')
            setServerUrl(saved.serverUrl ?? serverUrl.trim())
            await loadAll()
            return t('settings.nexhub.connectedToast', 'Connected and verified NexHub.')
          })
        }
        onImportLegacy={() =>
          void runAction('import-legacy', async () => {
            const saved = await nexhubApi.importLegacyConfig()
            setApiKey('')
            setServerUrl(saved.serverUrl ?? '')
            setChannel(saved.channel)
            await loadAll()
            return t('settings.nexhub.importedToast', 'Imported credentials from ~/.nex.')
          })
        }
        onClear={() =>
          void runAction('clear-config', async () => {
            await nexhubApi.clearConfig()
            setApiKey('')
            setCatalog(null)
            await loadAll()
            return t('settings.nexhub.disconnectedToast', 'Disconnected from NexHub.')
          })
        }
      />

      <NexHubSyncSection
        configured={configured}
        autoSync={status?.autoSync ?? null}
        sanitizeSessions={sanitizeSessions}
        reportTokens={reportTokens}
        includeArtifacts={includeArtifacts}
        dryRun={dryRun}
        sinceDays={sinceDays}
        syncResult={syncResult}
        autoSyncLog={autoSyncLog}
        busy={busy}
        onSanitizeChange={(checked) => {
          setSanitizeSessions(checked)
          if (configured) {
            void nexhubApi.updateSettings({ sanitizeSessions: checked }).catch(() => {})
          }
        }}
        onReportTokensChange={(checked) => {
          setReportTokens(checked)
          if (configured) {
            void nexhubApi.updateSettings({ reportTokenUsage: checked }).catch(() => {})
          }
        }}
        onIncludeArtifactsChange={setIncludeArtifacts}
        onDryRunChange={setDryRun}
        onSinceDaysChange={setSinceDays}
        onSyncNow={() =>
          void runAction('sync', async () => {
            const parsedDays =
              sinceDays.trim() && /^\d+$/.test(sinceDays.trim())
                ? Number.parseInt(sinceDays.trim(), 10)
                : undefined
            const result = await nexhubApi.sync({
              dryRun,
              includeArtifacts,
              sanitize: sanitizeSessions,
              reportTokens,
              ...(parsedDays !== undefined ? { sinceDays: parsedDays } : {})
            })
            setSyncResult(result)
            await loadAll()
            return dryRun
              ? t('settings.nexhub.dryRunCompleteToast', 'Sync preview completed.')
              : t('settings.nexhub.syncCompleteToast', 'NexHub sync completed.')
          })
        }
        onAutoSyncAction={(action) =>
          void runAction(`autosync-${action}`, async () => {
            await nexhubApi.autoSyncAction(action)
            await loadAll()
            return t('settings.nexhub.autoSyncUpdatedToast', 'Auto-sync updated.')
          })
        }
        onLoadLog={() =>
          void runAction('load-log', async () => {
            const text = await nexhubApi.autoSyncLog(80)
            setAutoSyncLog(text)
            return null
          })
        }
      />

      <NexHubAssetsSection
        configured={configured}
        availableTargets={status?.availableTargets ?? []}
        selectedTargets={selectedTargets}
        selectedKinds={selectedKinds}
        skillFilter={skillFilter}
        catalog={catalog}
        installed={installed}
        deployOutcome={deployOutcome}
        busy={busy}
        onSelectedTargetsChange={(nextTargets) => {
          setSelectedTargets(nextTargets)
          if (configured) {
            void nexhubApi.updateSettings({ defaultTargets: nextTargets }).catch(() => {})
          }
        }}
        onSelectedKindsChange={setSelectedKinds}
        onSkillFilterChange={setSkillFilter}
        onDeployAssets={() =>
          void runAction('deploy-assets', async () => {
            if (selectedTargets.length === 0 || selectedKinds.length === 0) {
              return null
            }
            const outcome = await nexhubApi.deployAssets({
              kinds: selectedKinds,
              targets: selectedTargets,
              dryRun
            })
            setDeployOutcome(outcome)
            await loadAll()
            return t('settings.nexhub.deployCompleteToast', 'NexHub asset distribution finished.')
          })
        }
        onInstallSkill={(skillId) =>
          void runAction(`install-${skillId}`, async () => {
            if (selectedTargets.length === 0) {
              return null
            }
            await nexhubApi.installSkill({
              skill: skillId,
              targets: selectedTargets,
              dryRun
            })
            await loadAll()
            return t('settings.nexhub.skillInstalledToast', 'Installed skill {{skill}}.', {
              skill: skillId
            })
          })
        }
        onRemoveSkill={(skillId) =>
          void runAction(`remove-${skillId}`, async () => {
            if (selectedTargets.length === 0) {
              return null
            }
            await nexhubApi.removeSkill({
              skill: skillId,
              targets: selectedTargets,
              dryRun
            })
            await loadAll()
            return t('settings.nexhub.skillRemovedToast', 'Removed skill {{skill}}.', {
              skill: skillId
            })
          })
        }
      />
    </div>
  )
}
