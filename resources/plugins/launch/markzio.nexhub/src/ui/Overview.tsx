import { atom, read, set, Button, Callout, Heading, KeyValue, Row, Spinner, Stack, Table, Text } from 'orca'
import type { NexHubSelfCheckReport } from '../contracts/nexhub-types'
import { text } from './i18n'
import { busy, environment, locale, refreshStatus, run, selfCheck, status, tab } from './state'
import { ErrorCallout, NoticeCallout, formatTime, showNotice } from './shared'

const loading = atom('overview.loading', false)

const statusTone = (value: 'ok' | 'warn' | 'error'): 'success' | 'warning' | 'danger' =>
  value === 'ok' ? 'success' : value === 'warn' ? 'warning' : 'danger'

function formatCheck(report: NexHubSelfCheckReport): string {
  const { ok, warn, error } = report.summary
  return `${ok} ok, ${warn} warn, ${error} error`
}

export function Overview() {
  const l = read(locale)
  const current = read(status)
  const env = read(environment)
  const report = read(selfCheck)
  if (!current) {
    return <Spinner label={text(l, 'common.loading')} />
  }
  const autoSync = current.autoSync
  const heartbeat = current.heartbeat
  const limits: string[] = []
  if (env && !env.canExportSessions) {
    limits.push(text(l, 'overview.noSessionExport'))
  }
  if (env && !env.canReadHostMcp) {
    limits.push(text(l, 'overview.noHostMcp'))
  }
  if (env && env.secretsProtection === 'unavailable') {
    limits.push(text(l, 'overview.noKeyStore'))
  }
  return (
    <Stack gap="md">
      <NoticeCallout />
      <ErrorCallout />
      {!current.config.configured ? (
        <Callout tone="warning" title={text(l, 'common.notConfigured')}>
          <Text size="sm">{text(l, 'overview.connect')}</Text>
          <Button size="sm" onPress={() => set(tab, 'connection')}>
            {text(l, 'tabs.connection')}
          </Button>
        </Callout>
      ) : null}
      <KeyValue
        label={text(l, 'overview.title')}
        items={[
          { label: text(l, 'overview.server'), value: current.config.serverUrl ?? text(l, 'common.none'), code: true },
          { label: text(l, 'overview.channel'), value: current.config.channel },
          { label: text(l, 'overview.installedSkills'), value: current.installedCount },
          { label: text(l, 'overview.registeredProjects'), value: current.registeredProjects.length },
          {
            label: text(l, 'overview.autoSync'),
            value: autoSync.running ? text(l, 'common.running') : text(l, 'common.stopped'),
            tone: autoSync.running ? 'success' : 'neutral'
          },
          {
            label: text(l, 'overview.heartbeat'),
            value: heartbeat.lastSentAt ? formatTime(heartbeat.lastSentAt) : text(l, 'common.none'),
            tone: heartbeat.lastError ? 'danger' : 'neutral'
          },
          {
            label: text(l, 'overview.modelService'),
            value: current.modelService.configured ? current.modelService.model : text(l, 'common.notConfigured')
          },
          {
            label: text(l, 'overview.ssh'),
            value: `${current.sshSummary.verifiedCount}/${current.sshSummary.count}`
          }
        ]}
      />
      {heartbeat.lastError ? (
        <Callout tone="danger" title={text(l, 'overview.heartbeat')}>
          <Text size="sm">{heartbeat.lastError}</Text>
        </Callout>
      ) : null}
      {limits.length > 0 ? (
        <Callout tone="warning" title={text(l, 'overview.limitedHost')}>
          <Stack gap="xs">
            {limits.map((line) => (
              <Text key={line} size="sm">
                {line}
              </Text>
            ))}
          </Stack>
        </Callout>
      ) : null}
      <Row gap="sm" wrap>
        <Button
          icon="refresh"
          disabled={read(busy) !== null || !current.config.configured}
          onPress={() => void run(text(l, 'overview.syncNow'), 'nexhub.sync', { includeArtifacts: true }).then((result) => { if (result) showNotice(`${text(l,'sync.uploaded')} ${result.sessions.uploaded + result.artifacts.uploaded}`); void refreshStatus() })}
        >
          {text(l, 'overview.syncNow')}
        </Button>
        <Button
          variant="outline"
          disabled={read(busy) !== null || !current.config.configured}
          onPress={() => void run(text(l, 'overview.sendHeartbeat'), 'nexhub.sendHeartbeat', undefined).then((result) => { if (result) { showNotice(result.lastError ?? `${text(l,'overview.heartbeat')} OK`); void refreshStatus() } })}
        >
          {text(l, 'overview.sendHeartbeat')}
        </Button>
      </Row>
      <Stack gap="sm">
        <Row justify="between">
          <Heading level={3}>{text(l, 'overview.selfCheck')}</Heading>
          <Button
            variant="ghost"
            size="sm"
            disabled={read(busy) !== null}
            onPress={async () => {
              set(loading, true)
              const report = await run(text(l, 'overview.selfCheckRun'), 'nexhub.selfCheck', undefined)
              set(loading, false)
              if (report) {
                set(selfCheck, report)
              }
            }}
          >
            {text(l, 'overview.selfCheckRun')}
          </Button>
        </Row>
        {read(loading) ? <Spinner label={text(l, 'common.working')} labelHidden /> : null}
        {report ? (
          <Stack gap="xs">
            <Text size="sm" weight="semibold">
              {formatCheck(report)}
            </Text>
            <Table
              label={text(l, 'overview.selfCheck')}
              columns={[
                { key: 'item', label: text(l, 'overview.selfCheckItem'), minWidth: 'md' },
                { key: 'status', label: text(l, 'overview.selfCheckStatus') },
                { key: 'detail', label: text(l, 'overview.selfCheckDetail'), hideBelow: 'md' }
              ]}
              rows={report.checks.map((check) => ({
                key: check.id,
                cells: {
                  item: check.label,
                  status: check.status,
                  detail: check.detail
                }
              }))}
            />
          </Stack>
        ) : null}
      </Stack>
    </Stack>
  )
}
