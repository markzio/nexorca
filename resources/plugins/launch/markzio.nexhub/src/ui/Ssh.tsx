import { atom, Button, Field, Input, Stack, Switch, Text, read, set } from 'orca'
import type { NexHubSshConnectionPublic } from '../contracts/nexhub-types'
import { text } from './i18n'
import { busy, locale, onStatusLoaded, refreshStatus, run, sshState } from './state'
import { ErrorCallout, NoticeCallout, formatTime, showNotice } from './shared'

type Form = {
  readonly id: string | null
  readonly name: string
  readonly host: string
  readonly user: string
  readonly port: string
  readonly keyPath: string
  readonly setDefault: boolean
}

const EMPTY: Form = {
  id: null,
  name: '',
  host: '',
  user: '',
  port: '22',
  keyPath: '',
  setDefault: false
}
const form = atom<Form>('ssh.form', EMPTY)
const password = atom('ssh.password', '')
const testMessage = atom('ssh.testMessage', '')

onStatusLoaded((_next, ssh) => {
  // An edit of a connection that was removed or renamed in another surface is discarded.
  const editing = read(form).id
  if (editing && !ssh?.connections.some((connection) => connection.id === editing)) {
    set(form, EMPTY)
  }
})

function startEdit(connection: NexHubSshConnectionPublic): void {
  set(form, {
    id: connection.id,
    name: connection.name,
    host: connection.host,
    user: connection.user,
    port: String(connection.port),
    keyPath: connection.keyPath ?? '',
    setDefault: connection.isDefault
  })
  set(password, '')
  set(testMessage, '')
}

function ConnectionRow(props: {
  readonly connection: NexHubSshConnectionPublic
  readonly busy: boolean
  readonly onEdit: () => void
  readonly onTest: () => void
  readonly onDelete: () => void
  readonly onSetDefault: () => void
}) {
  const l = read(locale)
  const connection = props.connection
  return (
    <Stack gap="xs" key={connection.id}>
      <Text size="sm" weight="medium">
        {connection.name}
        {connection.isDefault ? ` · ${text(l, 'ssh.default')}` : ''}
      </Text>
      <Text muted size="xs">
        {connection.user}@{connection.host}:{connection.port} ·{' '}
        {connection.lastTestOk === true
          ? text(l, 'ssh.keyVerified')
          : connection.lastTestOk === false
            ? text(l, 'ssh.keyMissing')
            : text(l, 'common.unknown')}
        {connection.lastTestedAt ? ` · ${formatTime(connection.lastTestedAt)}` : ''}
        {' · '}
        {connection.profileName}
      </Text>
      <Stack gap="xs">
        <Button size="sm" variant="outline" disabled={props.busy} onPress={props.onEdit}>
          {text(l, 'ssh.editTitle')}
        </Button>
        <Button size="sm" variant="outline" disabled={props.busy} onPress={props.onTest}>
          {text(l, 'ssh.test')}
        </Button>
        {!connection.isDefault ? (
          <Button size="sm" variant="ghost" disabled={props.busy} onPress={props.onSetDefault}>
            {text(l, 'ssh.setDefault')}
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" tone="danger" disabled={props.busy} onPress={props.onDelete}>
          {text(l, 'ssh.delete')}
        </Button>
      </Stack>
    </Stack>
  )
}

export function Ssh() {
  const l = read(locale)
  const ssh = read(sshState)
  const current = read(form)
  const inFlight = read(busy) !== null
  const port = Number.parseInt(current.port.trim(), 10)
  const formValid =
    current.name.trim().length > 0 &&
    current.host.trim().length > 0 &&
    current.user.trim().length > 0 &&
    Number.isInteger(port) &&
    port >= 1 &&
    port <= 65535

  const save = async (): Promise<void> => {
    const secret = read(password)
    const outcome = await run(text(l, 'ssh.save'), 'nexhub.sshSave', {
      ...(current.id ? { id: current.id } : {}),
      name: current.name.trim(),
      host: current.host.trim(),
      user: current.user.trim(),
      port,
      ...(current.keyPath.trim() ? { keyPath: current.keyPath.trim() } : {}),
      ...(secret ? { password: secret } : {}),
      setDefault: current.setDefault
    })
    if (outcome) {
      showNotice(`${outcome.connection.name} · ${outcome.connection.profileName}`)
      set(form, EMPTY)
      set(password, '')
      await refreshStatus()
    }
  }

  return (
    <Stack gap="md">
      <NoticeCallout />
      <ErrorCallout />
      <Stack gap="sm">
        <Text size="sm" weight="semibold">
          {text(l, 'ssh.listTitle')}
        </Text>
        {ssh === null || ssh.connections.length === 0 ? (
          <Text muted size="sm">
            {text(l, 'ssh.empty')}
          </Text>
        ) : (
          ssh.connections.map((connection) => (
            <ConnectionRow
              key={connection.id}
              connection={connection}
              busy={inFlight}
              onEdit={() => startEdit(connection)}
              onTest={() => void testConnection(connection.id)}
              onDelete={() =>
                void run(text(l, 'ssh.delete'), 'nexhub.sshDelete', connection.id).then((res) => {
                  if (res !== undefined) {
                    void refreshStatus()
                  }
                })
              }
              onSetDefault={() => void setDefault(connection.id)}
            />
          ))
        )}
        {ssh ? (
          <Button size="sm" variant="ghost" disabled={inFlight} onPress={() => void syncMcp()}>
            {text(l, 'ssh.syncMcp')}
          </Button>
        ) : null}
      </Stack>
      <Stack gap="sm">
        <Text size="sm" weight="semibold">
          {current.id ? text(l, 'ssh.editTitle') : text(l, 'ssh.addTitle')}
        </Text>
        <Field label={text(l, 'ssh.name')}>
          <Input
            label={text(l, 'ssh.name')}
            labelHidden
            value={current.name}
            onChange={(value) => set(form, { ...current, name: value })}
          />
        </Field>
        <Field label={text(l, 'ssh.host')}>
          <Input
            label={text(l, 'ssh.host')}
            labelHidden
            value={current.host}
            onChange={(value) => set(form, { ...current, host: value })}
          />
        </Field>
        <Field label={text(l, 'ssh.user')}>
          <Input
            label={text(l, 'ssh.user')}
            labelHidden
            value={current.user}
            onChange={(value) => set(form, { ...current, user: value })}
          />
        </Field>
        <Field label={text(l, 'ssh.port')}>
          <Input
            label={text(l, 'ssh.port')}
            labelHidden
            value={current.port}
            onChange={(value) => set(form, { ...current, port: value })}
          />
        </Field>
        <Field label={text(l, 'ssh.keyPath')}>
          <Input
            label={text(l, 'ssh.keyPath')}
            labelHidden
            value={current.keyPath}
            placeholder="~/.ssh/id_ed25519"
            onChange={(value) => set(form, { ...current, keyPath: value })}
          />
        </Field>
        <Field
          label={text(l, 'ssh.password')}
          description={current.id && ssh?.connections.find((c) => c.id === current.id)?.hasPassword ? text(l, 'ssh.passwordKeep') : undefined}
        >
          <Input
            label={text(l, 'ssh.password')}
            labelHidden
            type="password"
            value={read(password)}
            onChange={(value) => set(password, value)}
          />
        </Field>
        <Switch
          label={text(l, 'ssh.setDefault')}
          checked={current.setDefault}
          onChange={(checked) => set(form, { ...current, setDefault: checked })}
        />
        <Button disabled={inFlight || !formValid} onPress={() => void save()}>
          {text(l, 'ssh.save')}
        </Button>
        {current.id ? (
          <Button variant="ghost" onPress={() => set(form, EMPTY)}>
            {text(l, 'ssh.cancel')}
          </Button>
        ) : null}
      </Stack>
      {read(testMessage) ? (
        <Text size="sm">{read(testMessage)}</Text>
      ) : null}
    </Stack>
  )

  async function testConnection(id: string): Promise<void> {
    const result = await run(text(l, 'ssh.test'), 'nexhub.sshTest', id)
    if (result) {
      set(testMessage, `${result.message} (${result.durationMs}ms)${result.errors.length > 0 ? ` · ${result.errors.join('; ')}` : ''}`)
      await refreshStatus()
    }
  }

  async function setDefault(id: string): Promise<void> {
    await run(text(l, 'ssh.setDefault'), 'nexhub.sshSetDefault', id)
    await refreshStatus()
  }

  async function syncMcp(): Promise<void> {
    const result = await run(text(l, 'ssh.syncMcp'), 'nexhub.sshSyncMcp', undefined)
    if (result) {
      showNotice(
        `${result.profiles.length} · ${result.targets.filter((item) => item.ok).length}/${result.targets.length}`
      )
      await refreshStatus()
    }
  }
}
