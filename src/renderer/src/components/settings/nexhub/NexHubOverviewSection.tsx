import type React from 'react'
import type { NexHubStatus } from '../../../../../shared/nexhub/nexhub-types'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { SettingsGroup } from '../section-layout/SettingsGroup'

type NexHubOverviewSectionProps = {
  readonly status: NexHubStatus | null
  readonly busy: string | null
  readonly onRefresh: () => void
  readonly onQuickSync: () => void
  readonly onSendHeartbeat: () => void
  readonly onRunSelfCheck: () => void
  readonly onAutoSyncAction: (action: 'start' | 'stop' | 'restart') => void
}

function formatShortTime(iso: string | null | undefined): string {
  if (!iso) {
    return '—'
  }
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) {
    return iso
  }
  return date.toLocaleString()
}

export function NexHubOverviewSection({
  status,
  busy,
  onRefresh,
  onQuickSync,
  onSendHeartbeat,
  onRunSelfCheck,
  onAutoSyncAction
}: NexHubOverviewSectionProps): React.JSX.Element {
  const t = useTranslate()
  const configured = Boolean(status?.config.configured)
  const autoRunning = Boolean(status?.autoSync.running)
  const hb = status?.heartbeat
  const ssh = status?.sshSummary

  return (
    <SettingsGroup
      title={t('settings.nexhub.overviewTitle', 'Local workbench overview')}
      description={t(
        'settings.nexhub.overviewDescription',
        'Standalone NexHub status, background collector health, detected local clients, and quick actions.'
      )}
      action={
        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="sm" variant="outline" disabled={busy !== null} onClick={onRefresh}>
            {t('settings.nexhub.refresh', 'Refresh')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!configured || busy !== null}
            onClick={onSendHeartbeat}
          >
            {busy === 'heartbeat'
              ? t('settings.nexhub.sendingHeartbeat', 'Sending...')
              : t('settings.nexhub.sendHeartbeatNow', 'Send heartbeat')}
          </Button>
          <Button size="sm" variant="outline" disabled={busy !== null} onClick={onRunSelfCheck}>
            {busy === 'self-check'
              ? t('settings.nexhub.checking', 'Checking...')
              : t('settings.nexhub.runSelfCheckShort', 'Self-check')}
          </Button>
          <Button size="sm" disabled={!configured || busy !== null} onClick={onQuickSync}>
            {busy === 'sync'
              ? t('settings.nexhub.syncing', 'Syncing...')
              : t('settings.nexhub.syncNow', 'Sync now')}
          </Button>
        </div>
      }
    >
      <div className="grid grid-cols-1 gap-3 py-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-md border border-border bg-muted/20 p-3">
          <div className="text-xs text-muted-foreground">
            {t('settings.nexhub.overviewConnection', 'NexHub server')}
          </div>
          <div className="mt-1 flex items-center gap-2">
            <Badge variant={configured ? 'default' : 'secondary'}>
              {configured
                ? t('settings.nexhub.connected', 'Connected')
                : t('settings.nexhub.notConfigured', 'Not configured')}
            </Badge>
            <span className="text-xs text-muted-foreground">{status?.config.channel ?? 'stable'}</span>
          </div>
          <div className="mt-1.5 truncate text-[11px] text-muted-foreground">
            {status?.config.serverUrl ?? t('settings.nexhub.notSet', 'Not set')}
          </div>
        </div>

        <div className="rounded-md border border-border bg-muted/20 p-3">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs text-muted-foreground">
              {t('settings.nexhub.overviewCollector', 'Background collector')}
            </div>
            <span className="text-[11px] text-muted-foreground">
              {status?.autoSync.intervalSec ?? 300}s
            </span>
          </div>
          <div className="mt-1.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <span
                className={`inline-block size-2 rounded-full ${
                  autoRunning ? 'bg-emerald-500' : 'bg-red-500'
                }`}
              />
              <Badge
                variant={autoRunning ? 'default' : 'destructive'}
                className={autoRunning ? 'bg-emerald-600 text-white hover:bg-emerald-600' : undefined}
              >
                {autoRunning
                  ? t('settings.nexhub.running', 'Running')
                  : t('settings.nexhub.stopped', 'Stopped')}
              </Badge>
            </div>
            <Button
              size="sm"
              disabled={!configured || busy !== null}
              className={
                autoRunning
                  ? 'h-6 border-red-600 bg-red-600 px-2 text-[11px] text-white hover:bg-red-700'
                  : 'h-6 border-blue-600 bg-blue-600 px-2 text-[11px] text-white hover:bg-blue-700'
              }
              onClick={() => onAutoSyncAction(autoRunning ? 'stop' : 'start')}
            >
              {autoRunning
                ? t('settings.nexhub.stopAutoSync', 'Stop')
                : t('settings.nexhub.startAutoSync', 'Start')}
            </Button>
          </div>
          <div className="mt-1.5 truncate text-[11px] text-muted-foreground">
            {t('settings.nexhub.overviewHeartbeatLine', 'Heartbeat: {{status}}', {
              status: hb?.lastError
                ? hb.lastError
                : hb?.lastSentAt
                  ? formatShortTime(hb.lastSentAt)
                  : hb?.enabled
                    ? t('settings.nexhub.pending', 'Pending')
                    : t('settings.nexhub.disabled', 'Disabled')
            })}
          </div>
        </div>

        <div className="rounded-md border border-border bg-muted/20 p-3">
          <div className="text-xs text-muted-foreground">
            {t('settings.nexhub.overviewWorkspaces', 'Projects & clients')}
          </div>
          <div className="mt-1 text-base font-semibold text-foreground">
            {t('settings.nexhub.overviewProjectsCount', '{{projects}} projects · {{clients}} clients', {
              projects: status?.registeredProjects.length ?? status?.projects.length ?? 0,
              clients: status?.detectedTargets.length ?? 0
            })}
          </div>
          <div className="mt-1 truncate text-[11px] text-muted-foreground">
            {t('settings.nexhub.overviewInstalledSkills', '{{count}} tracked skill(s)', {
              count: status?.installedCount ?? 0
            })}
          </div>
        </div>

        <div className="rounded-md border border-border bg-muted/20 p-3">
          <div className="text-xs text-muted-foreground">
            {t('settings.nexhub.overviewServices', 'Model & SSH-MCP')}
          </div>
          <div className="mt-1 text-sm font-medium text-foreground">
            {status?.modelService.configured
              ? status.modelService.model
              : t('settings.nexhub.modelNotConfiguredShort', 'Model not set')}
          </div>
          <div className="mt-1 truncate text-[11px] text-muted-foreground">
            {t('settings.nexhub.overviewSshSummary', 'SSH: {{verified}}/{{total}} profile(s)', {
              verified: ssh?.verifiedCount ?? 0,
              total: ssh?.count ?? 0
            })}
          </div>
        </div>
      </div>

      {hb && hb.detectedClients.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-border py-2.5 text-xs text-muted-foreground">
          <span>{t('settings.nexhub.detectedCliVersions', 'Detected CLI versions:')}</span>
          {hb.detectedClients.map((client) => (
            <Badge key={client.name} variant="secondary" className="text-[11px]">
              {client.name} {client.version}
            </Badge>
          ))}
        </div>
      ) : null}
    </SettingsGroup>
  )
}
