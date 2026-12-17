import type React from 'react'
import { useMemo, useState } from 'react'
import type {
  NexHubLocalArtifactItem,
  NexHubLocalRecordsSnapshot,
  NexHubLocalSessionItem,
  NexHubRecordSyncStatus
} from '../../../../../shared/nexhub/nexhub-types'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { SettingsGroup } from '../section-layout/SettingsGroup'

type NexHubLocalRecordsSectionProps = {
  readonly records: NexHubLocalRecordsSnapshot | null
  readonly loading: boolean
  readonly onRefresh: () => void
}

const PAGE_SIZE = 8

function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

type SyncFilter = 'all' | 'synced' | 'pending'

function matchesSyncFilter(status: NexHubRecordSyncStatus, filter: SyncFilter): boolean {
  if (filter === 'all') {
    return true
  }
  if (filter === 'synced') {
    return status === 'synced'
  }
  return status === 'pending' || status === 'outdated'
}

function formatTime(iso: string | null | undefined): string {
  if (!iso) {
    return '—'
  }
  const parsed = new Date(iso)
  return Number.isNaN(parsed.getTime()) ? iso : parsed.toLocaleString()
}

export function NexHubLocalRecordsSection({
  records,
  loading,
  onRefresh
}: NexHubLocalRecordsSectionProps): React.JSX.Element {
  const t = useTranslate()
  const [kind, setKind] = useState<'sessions' | 'artifacts'>('sessions')
  const [query, setQuery] = useState('')
  const [syncFilter, setSyncFilter] = useState<SyncFilter>('all')
  const [page, setPage] = useState(0)
  const [selectedSession, setSelectedSession] = useState<NexHubLocalSessionItem | null>(null)
  const [selectedArtifact, setSelectedArtifact] = useState<NexHubLocalArtifactItem | null>(null)

  const normalizedQuery = query.trim().toLowerCase()

  const renderStatusBadge = (status: NexHubRecordSyncStatus): React.JSX.Element => {
    switch (status) {
      case 'synced':
        return (
          <Badge variant="default" className="text-[10px]">
            {t('settings.nexhub.statusSynced', 'Synced')}
          </Badge>
        )
      case 'outdated':
        return (
          <Badge variant="secondary" className="text-[10px]">
            {t('settings.nexhub.statusOutdated', 'Updated')}
          </Badge>
        )
      case 'pending':
        return (
          <Badge variant="outline" className="text-[10px]">
            {t('settings.nexhub.statusPending', 'Pending')}
          </Badge>
        )
      case 'unregistered':
        return (
          <Badge variant="outline" className="border-dashed text-[10px] text-muted-foreground">
            {t('settings.nexhub.statusUnregistered', 'Unregistered')}
          </Badge>
        )
    }
  }

  const filteredSessions = useMemo(() => {
    const items = records?.sessions ?? []
    return items.filter((item) => {
      if (!matchesSyncFilter(item.syncStatus, syncFilter)) {
        return false
      }
      if (!normalizedQuery) {
        return true
      }
      return (
        item.title.toLowerCase().includes(normalizedQuery) ||
        item.provider.toLowerCase().includes(normalizedQuery) ||
        item.projectSlug.toLowerCase().includes(normalizedQuery) ||
        item.sessionId.toLowerCase().includes(normalizedQuery)
      )
    })
  }, [records?.sessions, syncFilter, normalizedQuery])

  const filteredArtifacts = useMemo(() => {
    const items = records?.artifacts ?? []
    return items.filter((item) => {
      if (!matchesSyncFilter(item.syncStatus, syncFilter)) {
        return false
      }
      if (!normalizedQuery) {
        return true
      }
      return (
        item.relativePath.toLowerCase().includes(normalizedQuery) ||
        item.projectTitle.toLowerCase().includes(normalizedQuery) ||
        item.projectSlug.toLowerCase().includes(normalizedQuery)
      )
    })
  }, [records?.artifacts, syncFilter, normalizedQuery])

  const totalCount = kind === 'sessions' ? filteredSessions.length : filteredArtifacts.length
  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE))
  const safePage = Math.min(page, totalPages - 1)
  const pageSessions = filteredSessions.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE)
  const pageArtifacts = filteredArtifacts.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE)

  return (
    <SettingsGroup
      title={t('settings.nexhub.localRecordsTitle', 'Local sessions & artifacts')}
      description={t(
        'settings.nexhub.localRecordsDescription',
        'Inspect locally discovered coding sessions and .nex/workspace artifacts along with their NexHub upload status.'
      )}
      action={
        <Button size="sm" variant="outline" disabled={loading} onClick={onRefresh}>
          {loading
            ? t('settings.nexhub.scanning', 'Scanning...')
            : t('settings.nexhub.rescanRecords', 'Rescan')}
        </Button>
      }
    >
      <div className="space-y-3 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Button
              size="sm"
              variant={kind === 'sessions' ? 'default' : 'outline'}
              onClick={() => {
                setKind('sessions')
                setPage(0)
                setSelectedArtifact(null)
              }}
            >
              {t('settings.nexhub.localSessionsTab', 'Local sessions ({{count}})', {
                count: records?.sessions.length ?? 0
              })}
            </Button>
            <Button
              size="sm"
              variant={kind === 'artifacts' ? 'default' : 'outline'}
              onClick={() => {
                setKind('artifacts')
                setPage(0)
                setSelectedSession(null)
              }}
            >
              {t('settings.nexhub.localArtifactsTab', 'Local artifacts ({{count}})', {
                count: records?.artifacts.length ?? 0
              })}
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <Input
              className="h-8 w-48 text-xs"
              placeholder={t('settings.nexhub.filterRecordsPlaceholder', 'Filter by title, project, provider...')}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value)
                setPage(0)
              }}
            />
            {(['all', 'synced', 'pending'] as const).map((statusOption) => (
              <Button
                key={statusOption}
                size="sm"
                variant={syncFilter === statusOption ? 'default' : 'outline'}
                onClick={() => {
                  setSyncFilter(statusOption)
                  setPage(0)
                }}
              >
                {statusOption === 'all'
                  ? t('settings.nexhub.filterAll', 'All')
                  : statusOption === 'synced'
                    ? t('settings.nexhub.filterSynced', 'Synced')
                    : t('settings.nexhub.filterPending', 'Pending')}
              </Button>
            ))}
          </div>
        </div>

        {kind === 'sessions' ? (
          pageSessions.length === 0 ? (
            <div className="rounded-md border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
              {loading
                ? t('settings.nexhub.loadingSessions', 'Loading local sessions...')
                : t('settings.nexhub.noMatchingSessions', 'No matching local sessions found.')}
            </div>
          ) : (
            <div className="divide-y divide-border rounded-md border border-border">
              {pageSessions.map((item) => (
                <div
                  key={`${item.provider}:${item.sessionId}`}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate font-medium text-foreground">{item.title}</span>
                      <Badge variant="secondary" className="text-[10px]">
                        {item.provider}
                      </Badge>
                      {renderStatusBadge(item.syncStatus)}
                    </div>
                    <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                      {item.projectSlug} · {item.messageCount} msgs
                      {item.totalTokens > 0 ? ` · ${item.totalTokens.toLocaleString()} tokens` : ''} ·{' '}
                      {formatTime(item.updatedAt)}
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      setSelectedSession((prev) =>
                        prev?.sessionId === item.sessionId ? null : item
                      )
                    }
                  >
                    {selectedSession?.sessionId === item.sessionId
                      ? t('settings.nexhub.hideDetails', 'Hide')
                      : t('settings.nexhub.viewDetails', 'Details')}
                  </Button>
                </div>
              ))}
            </div>
          )
        ) : pageArtifacts.length === 0 ? (
          <div className="rounded-md border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
            {loading
              ? t('settings.nexhub.loadingArtifacts', 'Loading local artifacts...')
              : t('settings.nexhub.noMatchingArtifacts', 'No matching .nex/workspace artifacts found.')}
          </div>
        ) : (
          <div className="divide-y divide-border rounded-md border border-border">
            {pageArtifacts.map((item) => (
              <div
                key={item.storyName}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate font-medium text-foreground">{item.relativePath}</span>
                    {renderStatusBadge(item.syncStatus)}
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                    {item.projectTitle} · {formatBytes(item.sizeBytes)} · {formatTime(item.updatedAt)}
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    setSelectedArtifact((prev) =>
                      prev?.storyName === item.storyName ? null : item
                    )
                  }
                >
                  {selectedArtifact?.storyName === item.storyName
                    ? t('settings.nexhub.hideDetails', 'Hide')
                    : t('settings.nexhub.viewDetails', 'Details')}
                </Button>
              </div>
            ))}
          </div>
        )}

        {totalPages > 1 ? (
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>
              {t('settings.nexhub.paginationSummary', 'Page {{current}} of {{total}} ({{count}} items)', {
                current: safePage + 1,
                total: totalPages,
                count: totalCount
              })}
            </span>
            <div className="flex items-center gap-1.5">
              <Button
                size="sm"
                variant="outline"
                disabled={safePage <= 0}
                onClick={() => setPage((prev) => Math.max(0, prev - 1))}
              >
                {t('settings.nexhub.prevPage', 'Previous')}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={safePage >= totalPages - 1}
                onClick={() => setPage((prev) => Math.min(totalPages - 1, prev + 1))}
              >
                {t('settings.nexhub.nextPage', 'Next')}
              </Button>
            </div>
          </div>
        ) : null}

        {selectedSession ? (
          <div className="space-y-2 rounded-md border border-border bg-muted/30 p-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-medium text-foreground">{selectedSession.title}</span>
              <Button size="sm" variant="ghost" onClick={() => setSelectedSession(null)}>
                {t('settings.nexhub.close', 'Close')}
              </Button>
            </div>
            <div className="grid grid-cols-1 gap-1 text-[11px] text-muted-foreground sm:grid-cols-2">
              <div>Story: {selectedSession.storyName}</div>
              <div>Uploaded: {formatTime(selectedSession.uploadedAt)}</div>
              <div>Model: {selectedSession.model ?? '—'}</div>
              <div>Workspace: {selectedSession.workspacePath}</div>
            </div>
            <div className="truncate text-[11px] text-muted-foreground">
              File: {selectedSession.filePath}
            </div>
            {selectedSession.preview.length > 0 ? (
              <div className="max-h-40 space-y-1.5 overflow-auto border-t border-border pt-2">
                {selectedSession.preview.map((msg, index) => (
                  <div key={index} className="rounded bg-background/70 px-2 py-1 text-[11px]">
                    <span className="font-medium uppercase text-muted-foreground">{msg.role}: </span>
                    <span className="text-foreground">{msg.text}</span>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        {selectedArtifact ? (
          <div className="space-y-1.5 rounded-md border border-border bg-muted/30 p-3 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-medium text-foreground">{selectedArtifact.relativePath}</span>
              <Button size="sm" variant="ghost" onClick={() => setSelectedArtifact(null)}>
                {t('settings.nexhub.close', 'Close')}
              </Button>
            </div>
            <div className="text-[11px] text-muted-foreground">
              <div>Story: {selectedArtifact.storyName}</div>
              <div>Uploaded: {formatTime(selectedArtifact.uploadedAt)}</div>
              <div className="break-all">Path: {selectedArtifact.filePath}</div>
            </div>
          </div>
        ) : null}
      </div>
    </SettingsGroup>
  )
}
