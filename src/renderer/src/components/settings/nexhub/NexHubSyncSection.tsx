import type React from 'react'
import { useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import type {
  NexHubAutoSyncStatus,
  NexHubHeartbeatStatus,
  NexHubSyncSummary
} from '../../../../../shared/nexhub/nexhub-types'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { SettingsRow, SettingsSwitchRow } from '../form-controls/SettingsFormControls'
import { SettingsGroup } from '../section-layout/SettingsGroup'

type NexHubSyncSectionProps = {
  readonly configured: boolean
  readonly autoSync: NexHubAutoSyncStatus | null
  readonly heartbeat: NexHubHeartbeatStatus | null
  readonly sanitizeSessions: boolean
  readonly reportTokens: boolean
  readonly includeArtifacts: boolean
  readonly sinceDays: string
  readonly autoSyncIntervalSec: string
  readonly tokenSyncIntervalSec: string
  readonly envHeartbeatEnabled: boolean
  readonly envHeartbeatIntervalSec: string
  readonly syncResult: NexHubSyncSummary | null
  readonly busy: string | null
  readonly onSanitizeChange: (checked: boolean) => void
  readonly onReportTokensChange: (checked: boolean) => void
  readonly onIncludeArtifactsChange: (checked: boolean) => void
  readonly onSinceDaysChange: (value: string) => void
  readonly onAutoSyncIntervalChange: (value: string) => void
  readonly onTokenSyncIntervalChange: (value: string) => void
  readonly onEnvHeartbeatEnabledChange: (checked: boolean) => void
  readonly onEnvHeartbeatIntervalChange: (value: string) => void
  readonly onSaveSchedule: () => void
  readonly onSendHeartbeat: () => void
  readonly onSyncNow: () => void
  readonly onPreviewSync: () => void
  readonly onAutoSyncAction: (action: 'start' | 'stop' | 'restart') => void
  readonly onOpenLogsDialog: () => void
}

export function NexHubSyncSection({
  configured,
  autoSync,
  heartbeat,
  sanitizeSessions,
  reportTokens,
  includeArtifacts,
  sinceDays,
  autoSyncIntervalSec,
  tokenSyncIntervalSec,
  envHeartbeatEnabled,
  envHeartbeatIntervalSec,
  syncResult,
  busy,
  onSanitizeChange,
  onReportTokensChange,
  onIncludeArtifactsChange,
  onSinceDaysChange,
  onAutoSyncIntervalChange,
  onTokenSyncIntervalChange,
  onEnvHeartbeatEnabledChange,
  onEnvHeartbeatIntervalChange,
  onSaveSchedule,
  onSendHeartbeat,
  onSyncNow,
  onPreviewSync,
  onAutoSyncAction,
  onOpenLogsDialog
}: NexHubSyncSectionProps): React.JSX.Element {
  const t = useTranslate()
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const running = Boolean(autoSync?.running)

  return (
    <SettingsGroup
      title={t('settings.nexhub.syncTitle', 'Session & token sync')}
      description={t(
        'settings.nexhub.syncDescription',
        'Sanitize and upload local AI coding sessions, .nex/workspace artifacts, token usage, and periodic environment health heartbeats.'
      )}
      action={
        <Badge
          variant={running ? 'default' : 'destructive'}
          className={running ? 'bg-emerald-600 text-white hover:bg-emerald-600' : undefined}
        >
          {running
            ? t('settings.nexhub.autoSyncRunning', 'Auto-sync running')
            : t('settings.nexhub.autoSyncStopped', 'Auto-sync stopped')}
        </Badge>
      }
    >
      <SettingsRow
        label={t('settings.nexhub.sinceDaysLabel', 'Lookback days')}
        description={t(
          'settings.nexhub.sinceDaysUnitDescription',
          'Number of recent days to scan (leave empty to scan all history). Use Preview sync to check pending items without uploading.'
        )}
        control={
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5">
              <Input
                className="w-28"
                type="number"
                min={1}
                placeholder={t('settings.nexhub.emptyMeansAllPlaceholder', 'Empty = all')}
                value={sinceDays}
                onChange={(event) => onSinceDaysChange(event.target.value)}
                disabled={busy !== null}
              />
              <span className="text-xs text-muted-foreground">
                {t('settings.nexhub.daysUnit', 'days')}
              </span>
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={!configured || busy !== null}
              onClick={onPreviewSync}
            >
              {busy === 'sync-preview'
                ? t('settings.nexhub.previewingSync', 'Previewing...')
                : t('settings.nexhub.previewSync', 'Preview sync')}
            </Button>
            <Button size="sm" disabled={!configured || busy !== null} onClick={onSyncNow}>
              {busy === 'sync'
                ? t('settings.nexhub.syncing', 'Syncing...')
                : t('settings.nexhub.syncNow', 'Sync now')}
            </Button>
          </div>
        }
      />

      <SettingsRow
        label={t('settings.nexhub.autoSyncLabel', 'Background auto-sync')}
        description={
          autoSync?.lastUpload
            ? t(
                'settings.nexhub.lastUploadInfo',
                'Last upload {{at}}: {{uploaded}} uploaded, {{skipped}} skipped, {{errors}} errors.',
                {
                  at: autoSync.lastUpload.at,
                  uploaded: autoSync.lastUpload.uploaded,
                  skipped: autoSync.lastUpload.skippedSynced,
                  errors: autoSync.lastUpload.errors
                }
              )
            : t(
                'settings.nexhub.autoSyncIntervalInfo',
                'Runs automatically every {{sec}}s while connected.',
                { sec: autoSync?.intervalSec ?? 300 }
              )
        }
        control={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              disabled={!configured || busy !== null}
              className={
                running
                  ? 'border-red-600 bg-red-600 text-white hover:bg-red-700'
                  : 'border-blue-600 bg-blue-600 text-white hover:bg-blue-700'
              }
              onClick={() => onAutoSyncAction(running ? 'stop' : 'start')}
            >
              {running
                ? t('settings.nexhub.stopAutoSync', 'Stop')
                : t('settings.nexhub.startAutoSync', 'Start')}
            </Button>
            {running ? (
              <Button
                size="sm"
                disabled={!configured || busy !== null}
                className="border-blue-600 bg-blue-600 text-white hover:bg-blue-700"
                onClick={() => onAutoSyncAction('restart')}
              >
                {t('settings.nexhub.restartAutoSync', 'Restart')}
              </Button>
            ) : null}
            <Button size="sm" variant="outline" disabled={busy !== null} onClick={onOpenLogsDialog}>
              {t('settings.nexhub.viewLogs', 'Logs')}
            </Button>
          </div>
        }
      />

      <SettingsSwitchRow
        label={t('settings.nexhub.envHeartbeatLabel', 'Environment health heartbeat')}
        description={
          heartbeat?.lastError
            ? t('settings.nexhub.heartbeatLastError', 'Last heartbeat failed: {{error}}', {
                error: heartbeat.lastError
              })
            : heartbeat?.lastSentAt
              ? t(
                  'settings.nexhub.heartbeatLastSent',
                  'Reports minimal OS & client versions to /api/heartbeat. Last sent: {{at}} (HTTP {{code}}).',
                  { at: heartbeat.lastSentAt, code: heartbeat.lastHttpStatus ?? 200 }
                )
              : t(
                  'settings.nexhub.envHeartbeatDescription',
                  'Periodically reports minimal OS and installed AI client versions to NexHub /api/heartbeat.'
                )
        }
        checked={envHeartbeatEnabled}
        disabled={busy !== null}
        onChange={onEnvHeartbeatEnabledChange}
      />

      <SettingsRow
        label={t('settings.nexhub.scheduleIntervalsLabel', 'Scheduler intervals (seconds)')}
        description={t(
          'settings.nexhub.scheduleIntervalsDescription',
          'Upload interval (30–86400s), token sync interval (300–86400s), and heartbeat interval (60–1800s).'
        )}
        control={
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 text-xs text-muted-foreground">
              <span>{t('settings.nexhub.uploadSecShort', 'Upload')}</span>
              <Input
                className="h-8 w-20 text-xs"
                type="number"
                min={30}
                max={86400}
                value={autoSyncIntervalSec}
                disabled={busy !== null}
                onChange={(event) => onAutoSyncIntervalChange(event.target.value)}
              />
            </div>
            <div className="flex items-center gap-1 text-xs text-muted-foreground">
              <span>{t('settings.nexhub.tokenSecShort', 'Token')}</span>
              <Input
                className="h-8 w-20 text-xs"
                type="number"
                min={300}
                max={86400}
                value={tokenSyncIntervalSec}
                disabled={busy !== null}
                onChange={(event) => onTokenSyncIntervalChange(event.target.value)}
              />
            </div>
            <div className="flex items-center gap-1 text-xs text-muted-foreground">
              <span>{t('settings.nexhub.heartbeatSecShort', 'Heartbeat')}</span>
              <Input
                className="h-8 w-20 text-xs"
                type="number"
                min={60}
                max={1800}
                value={envHeartbeatIntervalSec}
                disabled={busy !== null}
                onChange={(event) => onEnvHeartbeatIntervalChange(event.target.value)}
              />
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={!configured || busy !== null}
              onClick={onSaveSchedule}
            >
              {busy === 'save-schedule'
                ? t('settings.nexhub.saving', 'Saving...')
                : t('settings.nexhub.saveSchedule', 'Save intervals')}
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
          </div>
        }
      />

      <div className="border-t border-border py-2.5">
        <button
          type="button"
          className="flex w-full cursor-pointer items-center justify-between text-xs font-medium text-muted-foreground hover:text-foreground"
          onClick={() => setAdvancedOpen((prev) => !prev)}
        >
          <span className="inline-flex items-center gap-1.5">
            {advancedOpen ? (
              <ChevronDown className="size-3.5" />
            ) : (
              <ChevronRight className="size-3.5" />
            )}
            {t('settings.nexhub.advancedSyncOptions', 'Advanced options')}
          </span>
          <span className="text-[11px] font-normal text-muted-foreground">
            {t(
              'settings.nexhub.advancedSyncSummary',
              'Sanitize: {{sanitize}} · Artifacts: {{artifacts}} · Tokens: {{tokens}}',
              {
                sanitize: sanitizeSessions
                  ? t('settings.nexhub.stateOn', 'On')
                  : t('settings.nexhub.stateOff', 'Off'),
                artifacts: includeArtifacts
                  ? t('settings.nexhub.stateOn', 'On')
                  : t('settings.nexhub.stateOff', 'Off'),
                tokens: reportTokens
                  ? t('settings.nexhub.stateOn', 'On')
                  : t('settings.nexhub.stateOff', 'Off')
              }
            )}
          </span>
        </button>

        {advancedOpen ? (
          <div className="mt-2 divide-y divide-border rounded-md border border-border px-3">
            <SettingsSwitchRow
              label={t('settings.nexhub.sanitizeLabel', 'Sanitize sensitive data')}
              description={t(
                'settings.nexhub.sanitizeDescription',
                'Redact private keys, tokens, JWTs, URLs, emails, and IPs before upload.'
              )}
              checked={sanitizeSessions}
              disabled={busy !== null}
              onChange={onSanitizeChange}
            />
            <SettingsSwitchRow
              label={t('settings.nexhub.includeArtifactsLabel', 'Include .nex/workspace artifacts')}
              description={t(
                'settings.nexhub.includeArtifactsDescription',
                'Upload files stored under each project’s .nex/workspace directory.'
              )}
              checked={includeArtifacts}
              disabled={busy !== null}
              onChange={onIncludeArtifactsChange}
            />
            <SettingsSwitchRow
              label={t('settings.nexhub.reportTokensLabel', 'Report token usage')}
              description={t(
                'settings.nexhub.reportTokensDescription',
                'Submit per-session token counts to NexHub usage analytics.'
              )}
              checked={reportTokens}
              disabled={busy !== null}
              onChange={onReportTokensChange}
            />
          </div>
        ) : null}
      </div>

      {syncResult ? (
        <div className="border-t border-border py-3 text-xs text-muted-foreground">
          {syncResult.dryRun
            ? t('settings.nexhub.syncPreviewPrefix', '[Preview] ')
            : ''}
          {t(
            'settings.nexhub.syncResultSummaryWithScope',
            'Sessions: {{scanned}} in-scope, {{uploaded}} uploaded, {{skipped}} synced, {{unregistered}} unregistered, {{failed}} failed · Artifacts: {{aUploaded}}/{{aScanned}} · Tokens: {{tAccepted}}/{{tAttempted}}',
            {
              scanned: syncResult.sessions.scanned,
              uploaded: syncResult.sessions.uploaded,
              skipped: syncResult.sessions.skippedSynced,
              unregistered: syncResult.sessions.skippedUnregistered,
              failed: syncResult.sessions.failed,
              aUploaded: syncResult.artifacts.uploaded,
              aScanned: syncResult.artifacts.scanned,
              tAccepted: syncResult.tokenUsage.accepted,
              tAttempted: syncResult.tokenUsage.attempted
            }
          )}
        </div>
      ) : null}
    </SettingsGroup>
  )
}
