import { atom, Button, Collapsible, Heading, Input, Stack, Switch, Text, read, set } from 'orca'
import type { NexHubRecordSyncStatus } from '../contracts/nexhub-types'
import { text } from './i18n'
import { busy, locale, localRecords, refreshStatus, run, status, syncResult } from './state'
import { ErrorCallout, NoticeCallout, formatBytes, formatTime, readInt, showNotice } from './shared'

const dryRun = atom('sync.dryRun', false)
const sinceDays = atom('sync.sinceDays', '')
const includeArtifacts = atom('sync.includeArtifacts', true)
const autoLog = atom('sync.autoLog', '')
const recordsLoading = atom('sync.recordsLoading', false)

const STATUS_LABEL: Record<NexHubRecordSyncStatus, 'sync.synced' | 'sync.outdated' | 'sync.pending'> = {
  synced: 'sync.synced',
  outdated: 'sync.outdated',
  pending: 'sync.pending',
  unregistered: 'sync.pending'
}

function KeyValueLine(props: { readonly label: string; readonly value: string }) {
  return (
    <Text size="sm">
      {props.label}: {props.value}
    </Text>
  )
}

export function Sync() {
  const l = read(locale)
  const current = read(status)
  const result = read(syncResult)
  const records = read(localRecords)
  const inFlight = read(busy) !== null
  if (!current) {
    return null
  }
  const auto = current.autoSync
  const recordStatus = (value: NexHubRecordSyncStatus) => text(l, STATUS_LABEL[value])
  return (
    <Stack gap="md">
      <NoticeCallout />
      <ErrorCallout />
      <Collapsible title={text(l, 'sync.options')} defaultOpen>
        <Stack gap="sm">
          <Switch
            label={text(l, 'sync.dryRun')}
            checked={read(dryRun)}
            onChange={(checked) => set(dryRun, checked)}
          />
          <Text muted size="xs">
            {text(l, 'sync.dryRunHint')}
          </Text>
          <Input
            label={`${text(l, 'sync.sinceDays')} (${text(l, 'sync.sinceDaysHint')})`}
            value={read(sinceDays)}
            onChange={(value) => set(sinceDays, value)}
          />
          <Switch
            label={text(l, 'sync.includeArtifacts')}
            checked={read(includeArtifacts)}
            onChange={(checked) => set(includeArtifacts, checked)}
          />
          <Button
            disabled={inFlight || !current.config.configured}
            onPress={async () => {
              const days = readInt(read(sinceDays), 0)
              const outcome = await run(text(l, 'sync.run'), 'nexhub.sync', {
                dryRun: read(dryRun),
                ...(days > 0 ? { sinceDays: days } : {}),
                includeArtifacts: read(includeArtifacts)
              })
              if (outcome) {
                set(syncResult, outcome)
                await refreshStatus()
              }
            }}
          >
            {text(l, 'sync.run')}
          </Button>
        </Stack>
      </Collapsible>
      {result ? (
        <Collapsible title={text(l, 'sync.lastResult')} defaultOpen>
          <Stack gap="xs">
            <KeyValueLine
              label={text(l, 'sync.sessions')}
              value={`${text(l, 'sync.uploaded')} ${result.sessions.uploaded} / ${text(l, 'sync.scanned')} ${result.sessions.scanned}`}
            />
            <KeyValueLine label={text(l, 'sync.skipped')} value={`${result.sessions.skippedSynced}`} />
            <KeyValueLine
              label={text(l, 'sync.artifacts')}
              value={`${text(l, 'sync.uploaded')} ${result.artifacts.uploaded} / ${text(l, 'sync.scanned')} ${result.artifacts.scanned}`}
            />
            <KeyValueLine label={text(l, 'sync.failed')} value={`${result.sessions.failed + result.artifacts.failed}`} />
            <KeyValueLine label={text(l, 'sync.skillHits')} value={`${result.skillHitsReported}`} />
            <KeyValueLine
              label={text(l, 'sync.tokens')}
              value={`${result.tokenUsage.accepted} / ${result.tokenUsage.attempted}`}
            />
            {result.errors.map((line) => (
              <Text key={line} tone="danger" size="sm">
                {line}
              </Text>
            ))}
          </Stack>
        </Collapsible>
      ) : null}
      <Collapsible title={text(l, 'sync.autoTitle')} defaultOpen>
        <Stack gap="sm">
          <Text size="sm">
            {auto.running ? text(l, 'common.running') : text(l, 'common.stopped')}
            {auto.running ? ` · ${text(l, 'sync.autoInterval')} ${auto.intervalSec}s` : ''}
          </Text>
          <Button
            size="sm"
            disabled={inFlight || auto.running || !current.config.configured}
            onPress={async () => {
              if ((await run(text(l, 'sync.autoStart'), 'nexhub.autoSyncAction', 'start')) !== undefined) {
                await refreshStatus()
              }
            }}
          >
            {text(l, 'sync.autoStart')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={inFlight || !auto.running}
            onPress={async () => {
              if ((await run(text(l, 'sync.autoStop'), 'nexhub.autoSyncAction', 'stop')) !== undefined) {
                await refreshStatus()
              }
            }}
          >
            {text(l, 'sync.autoStop')}
          </Button>
          <Collapsible title={text(l, 'sync.autoLog')}>
            <Stack gap="xs">
              <Button
                size="sm"
                variant="ghost"
                disabled={inFlight}
                onPress={async () => {
                  const log = await run(text(l, 'sync.autoLog'), 'nexhub.autoSyncLog', 200)
                  if (typeof log === 'string') {
                    set(autoLog, log)
                  }
                }}
              >
                {text(l, 'common.refresh')}
              </Button>
              <Text size="xs">
                {read(autoLog) || text(l, 'common.none')}
              </Text>
            </Stack>
          </Collapsible>
        </Stack>
      </Collapsible>
      <Collapsible title={text(l, 'sync.recordsTitle')}>
        <Stack gap="sm">
          <Text muted size="xs">
            {text(l, 'sync.recordsHint')}
          </Text>
          <Button
            size="sm"
            disabled={inFlight || read(recordsLoading)}
            onPress={async () => {
              set(recordsLoading, true)
              const loaded = await run(text(l, 'sync.recordsTitle'), 'nexhub.localRecords', undefined)
              set(recordsLoading, false)
              if (loaded) {
                set(localRecords, loaded)
              }
            }}
          >
            {text(l, 'common.refresh')}
          </Button>
          {records ? (
            <Stack gap="sm">
              <Heading level={3}>{text(l, 'sync.sessionsTable')}</Heading>
              {records.sessions.length === 0 ? (
                <Text muted size="sm">
                  {text(l, 'common.none')}
                </Text>
              ) : (
                records.sessions.map((session) => (
                  <Stack key={session.storyName} gap="none">
                    <Text size="sm" weight="medium">
                      {session.title}
                    </Text>
                    <Text muted size="xs">
                      {session.projectSlug} · {session.messageCount} · {session.totalTokens} tokens ·{' '}
                      {recordStatus(session.syncStatus)} · {formatTime(session.updatedAt)}
                    </Text>
                  </Stack>
                ))
              )}
              <Heading level={3}>{text(l, 'sync.artifactsTable')}</Heading>
              {records.artifacts.length === 0 ? (
                <Text muted size="sm">
                  {text(l, 'common.none')}
                </Text>
              ) : (
                records.artifacts.map((artifact) => (
                  <Stack key={artifact.storyName} gap="none">
                    <Text size="sm" weight="medium">
                      {artifact.relativePath}
                    </Text>
                    <Text muted size="xs">
                      {artifact.projectTitle} · {formatBytes(artifact.sizeBytes)} ·{' '}
                      {recordStatus(artifact.syncStatus)} · {formatTime(artifact.updatedAt)}
                    </Text>
                  </Stack>
                ))
              )}
            </Stack>
          ) : null}
        </Stack>
      </Collapsible>
    </Stack>
  )
}
