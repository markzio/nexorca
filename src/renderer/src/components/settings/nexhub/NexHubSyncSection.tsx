import type React from 'react'
import type {
  NexHubAutoSyncStatus,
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
  readonly sanitizeSessions: boolean
  readonly reportTokens: boolean
  readonly includeArtifacts: boolean
  readonly dryRun: boolean
  readonly sinceDays: string
  readonly syncResult: NexHubSyncSummary | null
  readonly autoSyncLog: string | null
  readonly busy: string | null
  readonly onSanitizeChange: (checked: boolean) => void
  readonly onReportTokensChange: (checked: boolean) => void
  readonly onIncludeArtifactsChange: (checked: boolean) => void
  readonly onDryRunChange: (checked: boolean) => void
  readonly onSinceDaysChange: (value: string) => void
  readonly onSyncNow: () => void
  readonly onAutoSyncAction: (action: 'start' | 'stop' | 'restart') => void
  readonly onLoadLog: () => void
}

export function NexHubSyncSection({
  configured,
  autoSync,
  sanitizeSessions,
  reportTokens,
  includeArtifacts,
  dryRun,
  sinceDays,
  syncResult,
  autoSyncLog,
  busy,
  onSanitizeChange,
  onReportTokensChange,
  onIncludeArtifactsChange,
  onDryRunChange,
  onSinceDaysChange,
  onSyncNow,
  onAutoSyncAction,
  onLoadLog
}: NexHubSyncSectionProps): React.JSX.Element {
  const t = useTranslate()
  const running = Boolean(autoSync?.running)

  return (
    <SettingsGroup
      title={t('settings.nexhub.syncTitle', 'Session & token sync')}
      description={t(
        'settings.nexhub.syncDescription',
        'Sanitize and upload local AI coding sessions, .nex/workspace artifacts, and token usage.'
      )}
      action={
        <Badge variant={running ? 'default' : 'secondary'}>
          {running
            ? t('settings.nexhub.autoSyncRunning', 'Auto-sync running')
            : t('settings.nexhub.autoSyncStopped', 'Auto-sync stopped')}
        </Badge>
      }
    >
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
        label={t('settings.nexhub.reportTokensLabel', 'Report token usage')}
        description={t(
          'settings.nexhub.reportTokensDescription',
          'Submit per-session token counts to NexHub usage analytics.'
        )}
        checked={reportTokens}
        disabled={busy !== null}
        onChange={onReportTokensChange}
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
        label={t('settings.nexhub.dryRunLabel', 'Dry run')}
        description={t(
          'settings.nexhub.dryRunDescription',
          'Scan and check deduplication without uploading data.'
        )}
        checked={dryRun}
        disabled={busy !== null}
        onChange={onDryRunChange}
      />

      <SettingsRow
        label={t('settings.nexhub.sinceDaysLabel', 'Lookback days')}
        description={t(
          'settings.nexhub.sinceDaysDescription',
          'Limit sync to recent days (leave empty to scan all sessions).'
        )}
        control={
          <div className="flex items-center gap-2">
            <Input
              className="w-24"
              placeholder={t('settings.nexhub.allDaysPlaceholder', 'All')}
              value={sinceDays}
              onChange={(event) => onSinceDaysChange(event.target.value)}
              disabled={busy !== null}
            />
            <Button size="sm" disabled={!configured || busy !== null} onClick={onSyncNow}>
              {busy === 'sync'
                ? t('settings.nexhub.syncing', 'Syncing...')
                : dryRun
                  ? t('settings.nexhub.previewSync', 'Preview sync')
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
              variant="outline"
              disabled={!configured || busy !== null}
              onClick={() => onAutoSyncAction(running ? 'stop' : 'start')}
            >
              {running
                ? t('settings.nexhub.stopAutoSync', 'Stop')
                : t('settings.nexhub.startAutoSync', 'Start')}
            </Button>
            {running ? (
              <Button
                size="sm"
                variant="outline"
                disabled={!configured || busy !== null}
                onClick={() => onAutoSyncAction('restart')}
              >
                {t('settings.nexhub.restartAutoSync', 'Restart')}
              </Button>
            ) : null}
            <Button size="sm" variant="outline" disabled={busy !== null} onClick={onLoadLog}>
              {t('settings.nexhub.viewLogs', 'Logs')}
            </Button>
          </div>
        }
      />

      {syncResult ? (
        <div className="border-t border-border py-3 text-xs text-muted-foreground">
          {t(
            'settings.nexhub.syncResultSummary',
            'Sessions: {{scanned}} scanned, {{uploaded}} uploaded, {{skipped}} skipped, {{failed}} failed · Artifacts: {{aUploaded}}/{{aScanned}} · Tokens: {{tAccepted}}/{{tAttempted}}',
            {
              scanned: syncResult.sessions.scanned,
              uploaded: syncResult.sessions.uploaded,
              skipped: syncResult.sessions.skippedSynced,
              failed: syncResult.sessions.failed,
              aUploaded: syncResult.artifacts.uploaded,
              aScanned: syncResult.artifacts.scanned,
              tAccepted: syncResult.tokenUsage.accepted,
              tAttempted: syncResult.tokenUsage.attempted
            }
          )}
        </div>
      ) : null}

      {autoSyncLog !== null ? (
        <pre className="max-h-40 overflow-auto rounded-md border border-border bg-muted/40 p-2.5 text-[11px] text-muted-foreground">
          {autoSyncLog || t('settings.nexhub.noLogsYet', 'No auto-sync logs yet.')}
        </pre>
      ) : null}
    </SettingsGroup>
  )
}
