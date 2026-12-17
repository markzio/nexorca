import type React from 'react'
import { useEffect, useState } from 'react'
import type {
  NexHubSshConnectionPublic,
  NexHubSshListState,
  NexHubSshMcpSyncSummary,
  NexHubSshTestResult,
  SaveNexHubSshConnectionInput
} from '../../../../../shared/nexhub/nexhub-types'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { SettingsGroup } from '../section-layout/SettingsGroup'

type NexHubSshSectionProps = {
  readonly sshState: NexHubSshListState | null
  readonly lastTestResult: NexHubSshTestResult | null
  readonly lastMcpSync: NexHubSshMcpSyncSummary | null
  readonly busy: string | null
  readonly onSave: (input: SaveNexHubSshConnectionInput) => Promise<NexHubSshConnectionPublic | null>
  readonly onDelete: (id: string) => Promise<void>
  readonly onSetDefault: (id: string) => Promise<void>
  readonly onTest: (id: string) => Promise<void>
  readonly onSyncMcp: () => Promise<void>
}

type SshDraft = {
  readonly id?: string
  readonly name: string
  readonly host: string
  readonly user: string
  readonly port: string
  readonly keyPath: string
  readonly password: string
}

function emptyDraft(): SshDraft {
  return { name: '', host: '', user: '', port: '22', keyPath: '', password: '' }
}

function draftFromConnection(conn: NexHubSshConnectionPublic): SshDraft {
  return {
    id: conn.id,
    name: conn.name,
    host: conn.host,
    user: conn.user,
    port: String(conn.port),
    keyPath: conn.keyPath ?? '',
    password: ''
  }
}

export function NexHubSshSection({
  sshState,
  lastTestResult,
  lastMcpSync,
  busy,
  onSave,
  onDelete,
  onSetDefault,
  onTest,
  onSyncMcp
}: NexHubSshSectionProps): React.JSX.Element {
  const t = useTranslate()
  const [draft, setDraft] = useState<SshDraft>(emptyDraft)
  const [initialized, setInitialized] = useState(false)

  const connections = sshState?.connections ?? []
  const selectedConn = draft.id ? connections.find((item) => item.id === draft.id) ?? null : null

  useEffect(() => {
    if (!sshState || initialized) {
      return
    }
    setInitialized(true)
    const defaultConn =
      sshState.connections.find((item) => item.id === sshState.defaultId) ?? sshState.connections[0]
    if (defaultConn) {
      setDraft(draftFromConnection(defaultConn))
    }
  }, [sshState, initialized])

  const mcpSummary = lastTestResult?.mcpSync ?? lastMcpSync

  return (
    <SettingsGroup
      title={t('settings.nexhub.sshTitle', 'SSH connections & ssh-mcp')}
      description={t(
        'settings.nexhub.sshDescription',
        'Manage remote SSH hosts, verify or deploy passwordless OpenSSH keys, and automatically sync ~/.config/ssh-mcp/config.toml across detected AI clients.'
      )}
      action={
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="sm"
            variant="outline"
            disabled={busy !== null}
            onClick={() => setDraft(emptyDraft())}
          >
            {t('settings.nexhub.sshNewConnection', 'New host')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={busy !== null}
            onClick={() => void onSyncMcp()}
          >
            {busy === 'ssh-sync'
              ? t('settings.nexhub.syncing', 'Syncing...')
              : t('settings.nexhub.sshSyncMcpNow', 'Sync ssh-mcp')}
          </Button>
        </div>
      }
    >
      <div className="space-y-4 py-3">
        <div className="text-[11px] text-muted-foreground">
          {t(
            'settings.nexhub.sshConfigPathHint',
            'Shared profile file: {{path}} · Active profiles: {{count}}',
            {
              path: sshState?.configPath ?? '~/.config/ssh-mcp/config.toml',
              count: sshState?.profiles.length ?? 0
            }
          )}
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(220px,0.85fr)_minmax(0,1.35fr)]">
          <div className="space-y-2">
            {connections.length === 0 ? (
              <div className="rounded-md border border-dashed border-border p-3 text-xs text-muted-foreground">
                {t(
                  'settings.nexhub.sshEmptyList',
                  'No SSH hosts saved yet. Add a host on the right, save it, then run "Test & setup key".'
                )}
              </div>
            ) : (
              connections.map((conn) => (
                <button
                  key={conn.id}
                  type="button"
                  disabled={busy !== null}
                  onClick={() => setDraft(draftFromConnection(conn))}
                  className={cn(
                    'w-full cursor-pointer rounded-md border p-2.5 text-left text-xs transition-colors',
                    draft.id === conn.id
                      ? 'border-primary bg-primary/10'
                      : 'border-border bg-muted/15 hover:border-foreground/30'
                  )}
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium text-foreground">{conn.name}</span>
                    {conn.isDefault ? (
                      <Badge variant="default" className="text-[10px]">
                        {t('settings.nexhub.defaultBadge', 'Default')}
                      </Badge>
                    ) : null}
                    <Badge
                      variant={conn.keyExists ? 'secondary' : 'outline'}
                      className="text-[10px]"
                    >
                      {conn.keyExists
                        ? t('settings.nexhub.sshKeyReady', 'Key ready')
                        : t('settings.nexhub.sshKeyUnset', 'No key')}
                    </Badge>
                  </div>
                  <div className="mt-1 font-mono text-[11px] text-muted-foreground">
                    {conn.user}@{conn.host}:{conn.port}
                  </div>
                  <div className="mt-0.5 truncate text-[10px] text-muted-foreground">
                    {conn.profileName}
                  </div>
                </button>
              ))
            )}
          </div>

          <div className="space-y-3 rounded-md border border-border bg-muted/10 p-3">
            <div className="text-xs font-medium text-foreground">
              {selectedConn
                ? t('settings.nexhub.sshEditHost', 'Edit SSH host')
                : t('settings.nexhub.sshCreateHost', 'Add SSH host')}
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="text-[11px] text-muted-foreground">
                  {t('settings.nexhub.sshNameLabel', 'Connection name')}
                </label>
                <Input
                  value={draft.name}
                  placeholder="build-server"
                  disabled={busy !== null}
                  onChange={(event) => setDraft((prev) => ({ ...prev, name: event.target.value }))}
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-muted-foreground">
                  {t('settings.nexhub.sshHostLabel', 'Host / IP')}
                </label>
                <Input
                  value={draft.host}
                  placeholder="192.168.161.47"
                  disabled={busy !== null}
                  onChange={(event) => setDraft((prev) => ({ ...prev, host: event.target.value }))}
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-muted-foreground">
                  {t('settings.nexhub.sshUserLabel', 'Username')}
                </label>
                <Input
                  value={draft.user}
                  placeholder="dfz"
                  disabled={busy !== null}
                  onChange={(event) => setDraft((prev) => ({ ...prev, user: event.target.value }))}
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-muted-foreground">
                  {t('settings.nexhub.sshPortLabel', 'Port')}
                </label>
                <Input
                  type="number"
                  min={1}
                  max={65535}
                  value={draft.port}
                  disabled={busy !== null}
                  onChange={(event) => setDraft((prev) => ({ ...prev, port: event.target.value }))}
                />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <label className="text-[11px] text-muted-foreground">
                  {t('settings.nexhub.sshKeyPathLabel', 'Private key path (optional)')}
                </label>
                <Input
                  value={draft.keyPath}
                  placeholder="~/.ssh/id_ed25519"
                  disabled={busy !== null}
                  onChange={(event) =>
                    setDraft((prev) => ({ ...prev, keyPath: event.target.value }))
                  }
                />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <label className="text-[11px] text-muted-foreground">
                  {selectedConn?.hasPassword
                    ? t(
                        'settings.nexhub.sshPasswordSavedLabel',
                        'Password (saved locally; leave blank to keep)'
                      )
                    : t(
                        'settings.nexhub.sshPasswordLabel',
                        'Password (optional — used to auto-deploy ~/.ssh/nex_ed25519.pub)'
                      )}
                </label>
                <Input
                  type="password"
                  value={draft.password}
                  placeholder={selectedConn?.hasPassword ? '••••••••' : ''}
                  disabled={busy !== null}
                  onChange={(event) =>
                    setDraft((prev) => ({ ...prev, password: event.target.value }))
                  }
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button
                size="sm"
                disabled={busy !== null}
                onClick={() => {
                  const parsedPort = Number.parseInt(draft.port, 10)
                  void onSave({
                    ...(draft.id ? { id: draft.id } : {}),
                    name: draft.name.trim(),
                    host: draft.host.trim(),
                    user: draft.user.trim(),
                    port: Number.isFinite(parsedPort) ? parsedPort : 22,
                    keyPath: draft.keyPath.trim(),
                    ...(draft.password ? { password: draft.password } : {})
                  }).then((saved) => {
                    if (saved) {
                      setDraft(draftFromConnection(saved))
                    }
                  })
                }}
              >
                {busy === 'ssh-save'
                  ? t('settings.nexhub.saving', 'Saving...')
                  : t('settings.nexhub.sshSaveButton', 'Save host')}
              </Button>

              {selectedConn ? (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy !== null}
                    onClick={() => void onTest(selectedConn.id)}
                  >
                    {busy === 'ssh-test'
                      ? t('settings.nexhub.testing', 'Testing...')
                      : t('settings.nexhub.sshTestSetupKey', 'Test & setup key')}
                  </Button>
                  {!selectedConn.isDefault ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy !== null}
                      onClick={() => void onSetDefault(selectedConn.id)}
                    >
                      {t('settings.nexhub.sshSetDefault', 'Set default')}
                    </Button>
                  ) : null}
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy !== null}
                    onClick={() =>
                      void onDelete(selectedConn.id).then(() => {
                        setDraft(emptyDraft())
                      })
                    }
                  >
                    {t('settings.nexhub.delete', 'Delete')}
                  </Button>
                </>
              ) : null}
            </div>

            {lastTestResult && selectedConn?.id === lastTestResult.connectionId ? (
              <div
                className={`rounded-md border px-3 py-2 text-xs ${
                  lastTestResult.keyVerified
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-foreground'
                    : 'border-destructive/40 bg-destructive/10 text-destructive'
                }`}
              >
                <div className="font-medium">
                  {lastTestResult.message} ({lastTestResult.durationMs}ms)
                </div>
                {lastTestResult.keyPath ? (
                  <div className="mt-0.5 break-all font-mono text-[11px] opacity-80">
                    Key: {lastTestResult.keyPath}
                  </div>
                ) : null}
                {lastTestResult.errors.length > 0 ? (
                  <div className="mt-1 space-y-0.5 text-[11px]">
                    {lastTestResult.errors.map((err, index) => (
                      <div key={index}>{err}</div>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}

            {mcpSummary ? (
              <div className="rounded-md border border-border bg-muted/30 px-3 py-2 text-[11px] text-muted-foreground">
                <div>
                  Profiles: {mcpSummary.profiles.join(', ') || '—'} · File: {mcpSummary.configPath}
                </div>
                {mcpSummary.targets.length > 0 ? (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {mcpSummary.targets.map((target) => (
                      <Badge
                        key={target.target}
                        variant={target.ok ? 'secondary' : 'destructive'}
                        className="text-[10px]"
                      >
                        {target.target}: {target.ok ? 'OK' : 'Failed'}
                      </Badge>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </SettingsGroup>
  )
}
