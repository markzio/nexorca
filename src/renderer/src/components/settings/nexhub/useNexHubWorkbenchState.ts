import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import type {
  NexHubAssetKind,
  NexHubChannel,
  NexHubDeployAssetsOutcome,
  NexHubDeployment,
  NexHubExecutionRecord,
  NexHubLocalRecordsSnapshot,
  NexHubModelServicePublicConfig,
  NexHubModelTestResult,
  NexHubSelfCheckReport,
  NexHubSkillCatalog,
  NexHubSshListState,
  NexHubSshMcpSyncSummary,
  NexHubSshTestResult,
  NexHubStatus,
  NexHubSyncSummary
} from '../../../../../shared/nexhub/nexhub-types'

export type NexHubSubTab = 'overview' | 'sync' | 'assets' | 'services' | 'diagnostics'

const DEFAULT_SELECTED_KINDS: readonly NexHubAssetKind[] = ['skills', 'rules', 'agents', 'mcp']

export function nexHubErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function parseNexHubPositiveInt(raw: string, fallback: number): number {
  const parsed = Number.parseInt(raw.trim(), 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

export function useNexHubWorkbenchState() {
  const nexhubApi = window.api?.nexhub
  const initializedRef = useRef(false)

  const [activeTab, setActiveTab] = useState<NexHubSubTab>('overview')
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
  const [sinceDays, setSinceDays] = useState('')
  const [logsDialogOpen, setLogsDialogOpen] = useState(false)
  const [autoSyncIntervalSec, setAutoSyncIntervalSec] = useState('300')
  const [tokenSyncIntervalSec, setTokenSyncIntervalSec] = useState('3600')
  const [envHeartbeatEnabled, setEnvHeartbeatEnabled] = useState(true)
  const [envHeartbeatIntervalSec, setEnvHeartbeatIntervalSec] = useState('900')
  const [selectedTargets, setSelectedTargets] = useState<readonly string[]>([])
  const [selectedKinds, setSelectedKinds] = useState<readonly NexHubAssetKind[]>(
    DEFAULT_SELECTED_KINDS
  )
  const [skillFilter, setSkillFilter] = useState('')

  const [syncResult, setSyncResult] = useState<NexHubSyncSummary | null>(null)
  const [deployOutcome, setDeployOutcome] = useState<NexHubDeployAssetsOutcome | null>(null)
  const [autoSyncLog, setAutoSyncLog] = useState<string | null>(null)
  const [localRecords, setLocalRecords] = useState<NexHubLocalRecordsSnapshot | null>(null)
  const [loadingRecords, setLoadingRecords] = useState(false)
  const [selfCheckReport, setSelfCheckReport] = useState<NexHubSelfCheckReport | null>(null)
  const [history, setHistory] = useState<readonly NexHubExecutionRecord[]>([])
  const [modelConfig, setModelConfig] = useState<NexHubModelServicePublicConfig | null>(null)
  const [modelTestResult, setModelTestResult] = useState<NexHubModelTestResult | null>(null)
  const [sshState, setSshState] = useState<NexHubSshListState | null>(null)
  const [sshTestResult, setSshTestResult] = useState<NexHubSshTestResult | null>(null)
  const [sshMcpSync, setSshMcpSync] = useState<NexHubSshMcpSyncSummary | null>(null)

  const loadAll = useCallback(async () => {
    if (!nexhubApi) {
      return
    }
    const nextStatus = await nexhubApi.status()
    setStatus(nextStatus)
    setModelConfig(nextStatus.modelService)
    if (!initializedRef.current) {
      initializedRef.current = true
      setServerUrl(nextStatus.config.serverUrl ?? nextStatus.config.legacyServerUrl ?? '')
      setChannel(nextStatus.config.channel)
      setSanitizeSessions(nextStatus.config.sanitizeSessions)
      setReportTokens(nextStatus.config.reportTokenUsage)
      setAutoSyncIntervalSec(String(nextStatus.config.autoSyncIntervalSec))
      setTokenSyncIntervalSec(String(nextStatus.config.tokenSyncIntervalSec))
      setEnvHeartbeatEnabled(nextStatus.config.envHeartbeatEnabled)
      setEnvHeartbeatIntervalSec(String(nextStatus.config.envHeartbeatIntervalSec))
      if (nextStatus.config.defaultTargets.length > 0) {
        setSelectedTargets(nextStatus.config.defaultTargets)
      }
    }
    const [installedList, catalogData, historyList, sshList] = await Promise.all([
      nexhubApi.installedSkills().catch(() => [] as readonly NexHubDeployment[]),
      nextStatus.config.configured ? nexhubApi.catalog().catch(() => null) : Promise.resolve(null),
      nexhubApi.history(50).catch(() => [] as readonly NexHubExecutionRecord[]),
      nexhubApi.sshList().catch(() => null)
    ])
    setInstalled(installedList)
    setCatalog(catalogData)
    setHistory(historyList)
    if (sshList) {
      setSshState(sshList)
    }
  }, [nexhubApi])

  const loadLocalRecords = useCallback(async () => {
    if (!nexhubApi) {
      return
    }
    setLoadingRecords(true)
    try {
      setLocalRecords(await nexhubApi.localRecords())
    } catch (error) {
      toast.error(nexHubErrorMessage(error))
    } finally {
      setLoadingRecords(false)
    }
  }, [nexhubApi])

  useEffect(() => {
    void loadAll().catch((error) => {
      toast.error(nexHubErrorMessage(error))
    })
  }, [loadAll])

  useEffect(() => {
    if (activeTab === 'sync' && localRecords === null && !loadingRecords) {
      void loadLocalRecords()
    }
  }, [activeTab, localRecords, loadingRecords, loadLocalRecords])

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
        toast.error(nexHubErrorMessage(error))
      } finally {
        setBusy(null)
      }
    },
    [busy, nexhubApi]
  )

  return {
    nexhubApi,
    activeTab,
    setActiveTab,
    status,
    catalog,
    setCatalog,
    installed,
    busy,
    serverUrl,
    setServerUrl,
    apiKey,
    setApiKey,
    channel,
    setChannel,
    sanitizeSessions,
    setSanitizeSessions,
    reportTokens,
    setReportTokens,
    includeArtifacts,
    setIncludeArtifacts,
    sinceDays,
    setSinceDays,
    logsDialogOpen,
    setLogsDialogOpen,
    autoSyncIntervalSec,
    setAutoSyncIntervalSec,
    tokenSyncIntervalSec,
    setTokenSyncIntervalSec,
    envHeartbeatEnabled,
    setEnvHeartbeatEnabled,
    envHeartbeatIntervalSec,
    setEnvHeartbeatIntervalSec,
    selectedTargets,
    setSelectedTargets,
    selectedKinds,
    setSelectedKinds,
    skillFilter,
    setSkillFilter,
    syncResult,
    setSyncResult,
    deployOutcome,
    setDeployOutcome,
    autoSyncLog,
    setAutoSyncLog,
    localRecords,
    loadingRecords,
    selfCheckReport,
    setSelfCheckReport,
    history,
    modelConfig,
    setModelConfig,
    modelTestResult,
    setModelTestResult,
    sshState,
    setSshState,
    sshTestResult,
    setSshTestResult,
    sshMcpSync,
    setSshMcpSync,
    loadAll,
    loadLocalRecords,
    runAction
  }
}
