import { Button, Callout, Collapsible, Stack, Text, read, set } from 'orca'
import { text } from './i18n'
import { busy, environment, history, locale, migration, refresh, run } from './state'
import { ErrorCallout, NoticeCallout, formatTime, showNotice } from './shared'

const RESULT_TONE: Record<string, 'success' | 'warning' | 'danger'> = {
  success: 'success',
  partial: 'warning',
  failed: 'danger'
}

function Capability(props: { readonly label: string; readonly ok: boolean }) {
  const l = read(locale)
  return (
    <Text size="sm">
      {props.label}: {props.ok ? text(l, 'common.yes') : text(l, 'common.no')}
    </Text>
  )
}

export function Diagnostics() {
  const l = read(locale)
  const env = read(environment)
  const records = read(history)
  const migrationState = read(migration)
  const inFlight = read(busy) !== null
  const counts = migrationState?.counts
  return (
    <Stack gap="md">
      <NoticeCallout />
      <ErrorCallout />
      <Collapsible title={text(l, 'diagnostics.environment')} defaultOpen>
        <Stack gap="xs">
          {env ? (
            <>
              <Text size="sm">
                {text(l, 'diagnostics.hostApi')}: {env.hostApi.major}.{env.hostApi.minor}
              </Text>
              <Capability label={text(l, 'diagnostics.sessionExport')} ok={env.canExportSessions} />
              <Capability label={text(l, 'diagnostics.hostMcp')} ok={env.canReadHostMcp} />
              <Capability
                label={text(l, 'diagnostics.secretStorage')}
                ok={env.secretsProtection === 'os-keyring'}
              />
            </>
          ) : null}
        </Stack>
      </Collapsible>
      <Collapsible title={text(l, 'diagnostics.migration')}>
        <Stack gap="sm">
          {migrationState === null || !migrationState.available ? (
            <Text muted size="sm">
              {text(l, 'diagnostics.migrationNone')}
            </Text>
          ) : migrationState.alreadyImported ? (
            <Text size="sm">{text(l, 'diagnostics.migrationDone')}</Text>
          ) : (
            <>
              <Text size="sm">{text(l, 'diagnostics.migrationAvailable')}</Text>
              {counts ? (
                <Text muted size="xs">
                  {text(l, 'diagnostics.migrationCounts')}: {text(l, 'assets.installed')} {counts.skills},{' '}
                  {text(l, 'projects.registeredTitle')} {counts.projects}, {text(l, 'diagnostics.history')}{' '}
                  {counts.historyRecords}, {text(l, 'ssh.title')} {counts.sshConnections}, {text(l, 'sync.status')}{' '}
                  {counts.syncedFiles}
                </Text>
              ) : null}
              {migrationState.secretsToReenter.length > 0 ? (
                <Callout tone="warning">
                  <Text size="sm">
                    {text(l, 'diagnostics.migrationSecrets')} {migrationState.secretsToReenter.join(', ')}
                  </Text>
                </Callout>
              ) : null}
              <Button
                size="sm"
                disabled={inFlight}
                onPress={async () => {
                  const result = await run(text(l, 'diagnostics.migrationRun'), 'nexhub.runMigration', {
                    confirmServerUrl: migrationState.serverUrl ?? ''
                  })
                  if (result) {
                    showNotice(
                      `${text(l, 'diagnostics.migrationImported')}: ${result.imported.join(', ') || text(l, 'common.none')}${
                        result.skipped.length > 0 ? ` · ${text(l, 'diagnostics.migrationSkipped')}: ${result.skipped.join('; ')}` : ''
                      }`
                    )
                    await refresh()
                  }
                }}
              >
                {text(l, 'diagnostics.migrationRun')}
              </Button>
            </>
          )}
        </Stack>
      </Collapsible>
      <Collapsible title={text(l, 'diagnostics.history')}>
        <Stack gap="sm">
          <Button
            size="sm"
            variant="ghost"
            disabled={inFlight}
            onPress={async () => {
              const loaded = await run(text(l, 'diagnostics.history'), 'nexhub.history', 50)
              if (loaded) {
                set(history, loaded)
              }
            }}
          >
            {text(l, 'common.refresh')}
          </Button>
          {records.length === 0 ? (
            <Text muted size="sm">
              {text(l, 'diagnostics.historyEmpty')}
            </Text>
          ) : (
            records.map((record) => (
              <Stack key={record.id} gap="none">
                <Text size="sm" weight="medium" tone={RESULT_TONE[record.status] ?? 'neutral'}>
                  {record.operation} · {record.status}
                </Text>
                <Text muted size="xs">
                  {formatTime(record.startedAt)} · {record.summary}
                </Text>
                {record.error ? (
                  <Text size="xs" tone="danger">
                    {record.error}
                  </Text>
                ) : null}
              </Stack>
            ))
          )}
        </Stack>
      </Collapsible>
    </Stack>
  )
}
