import type React from 'react'
import type {
  NexHubExecutionRecord,
  NexHubSelfCheckReport
} from '../../../../../shared/nexhub/nexhub-types'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { SettingsGroup } from '../section-layout/SettingsGroup'

type NexHubDiagnosticsSectionProps = {
  readonly selfCheckReport: NexHubSelfCheckReport | null
  readonly history: readonly NexHubExecutionRecord[]
  readonly busy: string | null
  readonly onRunSelfCheck: () => void
  readonly onRefreshHistory: () => void
  readonly onOpenLogsDialog: () => void
}

function formatTime(iso: string): string {
  const parsed = new Date(iso)
  return Number.isNaN(parsed.getTime()) ? iso : parsed.toLocaleString()
}

export function NexHubDiagnosticsSection({
  selfCheckReport,
  history,
  busy,
  onRunSelfCheck,
  onRefreshHistory,
  onOpenLogsDialog
}: NexHubDiagnosticsSectionProps): React.JSX.Element {
  const t = useTranslate()

  return (
    <div className="space-y-6">
      <SettingsGroup
        title={t('settings.nexhub.selfCheckTitle', 'Deployment self-check')}
        description={t(
          'settings.nexhub.selfCheckDescription',
          'Read-only verification of NexHub connection, deployed skill files, client MCP syntax, heartbeat health, model config, and SSH profiles.'
        )}
        action={
          <Button size="sm" disabled={busy !== null} onClick={onRunSelfCheck}>
            {busy === 'self-check'
              ? t('settings.nexhub.checking', 'Checking...')
              : t('settings.nexhub.runSelfCheck', 'Run self-check')}
          </Button>
        }
      >
        <div className="space-y-3 py-3">
          {selfCheckReport ? (
            <>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Badge variant="default">
                  {t('settings.nexhub.checkOkCount', '{{count}} OK', {
                    count: selfCheckReport.summary.ok
                  })}
                </Badge>
                <Badge variant="secondary">
                  {t('settings.nexhub.checkWarnCount', '{{count}} Warning', {
                    count: selfCheckReport.summary.warn
                  })}
                </Badge>
                <Badge variant={selfCheckReport.summary.error > 0 ? 'destructive' : 'outline'}>
                  {t('settings.nexhub.checkErrorCount', '{{count}} Error', {
                    count: selfCheckReport.summary.error
                  })}
                </Badge>
                <span className="text-muted-foreground">
                  {formatTime(selfCheckReport.checkedAt)}
                </span>
              </div>

              <div className="divide-y divide-border rounded-md border border-border">
                {selfCheckReport.checks.map((item) => (
                  <div key={item.id} className="flex items-start justify-between gap-3 px-3 py-2 text-xs">
                    <div className="min-w-0 flex-1">
                      <div className="font-medium text-foreground">{item.label}</div>
                      <div className="mt-0.5 text-[11px] text-muted-foreground">{item.detail}</div>
                      {item.path ? (
                        <div className="mt-0.5 break-all font-mono text-[10px] text-muted-foreground">
                          {item.path}
                        </div>
                      ) : null}
                    </div>
                    <Badge
                      variant={
                        item.status === 'ok'
                          ? 'default'
                          : item.status === 'error'
                            ? 'destructive'
                            : 'secondary'
                      }
                      className="shrink-0 text-[10px] uppercase"
                    >
                      {item.status}
                    </Badge>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div className="rounded-md border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
              {t(
                'settings.nexhub.selfCheckEmpty',
                'Click "Run self-check" to inspect local NexHub receipts, MCP files, and service health.'
              )}
            </div>
          )}
        </div>
      </SettingsGroup>

      <SettingsGroup
        title={t('settings.nexhub.historyTitle', 'Recent executions & logs')}
        description={t(
          'settings.nexhub.historyDescription',
          'Latest 50 NexHub operations recorded locally with status, latency, and error diagnostics.'
        )}
        action={
          <div className="flex items-center gap-1.5">
            <Button size="sm" variant="outline" disabled={busy !== null} onClick={onRefreshHistory}>
              {t('settings.nexhub.refresh', 'Refresh')}
            </Button>
            <Button size="sm" variant="outline" disabled={busy !== null} onClick={onOpenLogsDialog}>
              {t('settings.nexhub.viewCollectorLogs', 'Collector logs')}
            </Button>
          </div>
        }
      >
        <div className="space-y-3 py-3">
          {history.length === 0 ? (
            <div className="rounded-md border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
              {t('settings.nexhub.noHistoryYet', 'No execution records yet.')}
            </div>
          ) : (
            <div className="max-h-80 divide-y divide-border overflow-auto rounded-md border border-border">
              {history.map((record) => (
                <div key={record.id} className="space-y-1 px-3 py-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono font-medium text-foreground">
                        {record.operation}
                      </span>
                      <Badge
                        variant={
                          record.status === 'success'
                            ? 'default'
                            : record.status === 'failed'
                              ? 'destructive'
                              : 'secondary'
                        }
                        className="text-[10px]"
                      >
                        {record.status}
                      </Badge>
                    </div>
                    <span className="text-[11px] text-muted-foreground">
                      {formatTime(record.finishedAt)} · {record.durationMs}ms · #{record.id}
                    </span>
                  </div>
                  <div className="text-[11px] text-muted-foreground">{record.summary}</div>
                  {record.error ? (
                    <div className="break-all rounded bg-destructive/10 px-2 py-1 text-[11px] text-destructive">
                      {record.error}
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </div>
      </SettingsGroup>
    </div>
  )
}
