import {
  atom,
  Button,
  Checkbox,
  Collapsible,
  Field,
  Input,
  Select,
  Slider,
  Stack,
  Switch,
  Text,
  read,
  set,
  update
} from 'orca'
import type { NexHubPublicConfig } from '../contracts/nexhub-types'
import { text } from './i18n'
import { busy, locale, onStatusLoaded, refresh, run, status } from './state'
import { ErrorCallout, NoticeCallout, formatTime, showNotice } from './shared'

const serverUrl = atom('conn.serverUrl', '')
const apiKey = atom('conn.apiKey', '')
const channel = atom<'stable' | 'beta'>('conn.channel', 'stable')
const selectedTargets = atom<string[]>('conn.targets', [])
const autoSyncEnabled = atom('conn.autoSyncEnabled', false)
const autoSyncInterval = atom('conn.autoSyncInterval', 300)
const tokenInterval = atom('conn.tokenInterval', 3600)
const heartbeatEnabled = atom('conn.heartbeatEnabled', true)
const heartbeatInterval = atom('conn.heartbeatInterval', 900)
const sanitize = atom('conn.sanitize', true)
const reportTokens = atom('conn.reportTokens', true)

onStatusLoaded((next) => {
  const config = next.config
  set(serverUrl, config.serverUrl ?? '')
  set(channel, config.channel)
  set(selectedTargets, [...config.defaultTargets])
  set(autoSyncEnabled, config.autoSyncEnabled)
  set(autoSyncInterval, config.autoSyncIntervalSec)
  set(tokenInterval, config.tokenSyncIntervalSec)
  set(heartbeatEnabled, config.envHeartbeatEnabled)
  set(heartbeatInterval, config.envHeartbeatIntervalSec)
  set(sanitize, config.sanitizeSessions)
  set(reportTokens, config.reportTokenUsage)
})

const targetCheckbox = (target: { id: string; label: string; detected: boolean }) => (
  <Checkbox
    key={target.id}
    label={target.label}
    checked={read(selectedTargets).includes(target.id)}
    disabled={!target.detected}
    onChange={(checked) =>
      update(selectedTargets, (list) =>
        checked ? [...list, target.id] : list.filter((id) => id !== target.id)
      )
    }
  />
)

export function Connection() {
  const l = read(locale)
  const current = read(status)
  const config: NexHubPublicConfig | undefined = current?.config
  const inFlight = read(busy) !== null
  return (
    <Stack gap="md">
      <NoticeCallout />
      <ErrorCallout />
      <Collapsible title={text(l, 'connection.title')} defaultOpen>
        <Stack gap="sm">
          <Field label={text(l, 'connection.serverUrl')}>
            <Input
              label={text(l, 'connection.serverUrl')}
              labelHidden
              value={read(serverUrl)}
              placeholder="https://nexhub.example.com"
              onChange={(value) => set(serverUrl, value)}
            />
          </Field>
          <Field
            label={text(l, 'connection.apiKey')}
            description={config?.hasToken ? text(l, 'connection.apiKeyKeep') : undefined}
          >
            <Input
              label={text(l, 'connection.apiKey')}
              labelHidden
              type="password"
              value={read(apiKey)}
              onChange={(value) => set(apiKey, value)}
            />
          </Field>
          <Select
            label={text(l, 'connection.channel')}
            value={read(channel)}
            options={[
              { value: 'stable', label: text(l, 'connection.channelStable') },
              { value: 'beta', label: text(l, 'connection.channelBeta') }
            ]}
            onChange={(value) => set(channel, value === 'beta' ? 'beta' : 'stable')}
          />
          <Button
            disabled={inFlight || read(serverUrl).trim().length === 0}
            onPress={() => void save()}
          >
            {text(l, 'connection.save')}
          </Button>
          {config?.hasLegacyNexConfig ? (
            <Button variant="outline" disabled={inFlight} onPress={() => void importLegacy()}>
              {text(l, 'connection.importLegacy')}
            </Button>
          ) : null}
          <Text muted size="xs">
            {text(l, 'connection.importLegacyHint')}
          </Text>
          {config?.configured ? (
            <Button variant="ghost" tone="danger" disabled={inFlight} onPress={() => void disconnect()}>
              {text(l, 'connection.disconnect')}
            </Button>
          ) : null}
        </Stack>
      </Collapsible>
      <Collapsible title={text(l, 'connection.settingsTitle')}>
        <Stack gap="sm">
          <Field label={text(l, 'connection.targets')} description={text(l, 'connection.targetsHint')}>
            <Stack gap="xs">{current?.availableTargets.map(targetCheckbox)}</Stack>
          </Field>
          <Switch
            label={text(l, 'connection.autoSyncEnabled')}
            checked={read(autoSyncEnabled)}
            onChange={(checked) => set(autoSyncEnabled, checked)}
          />
          <Slider
            label={text(l, 'connection.autoSyncInterval')}
            value={read(autoSyncInterval)}
            min={30}
            max={86400}
            step={30}
            onChange={(value) => set(autoSyncInterval, value)}
          />
          <Slider
            label={text(l, 'connection.tokenInterval')}
            value={read(tokenInterval)}
            min={300}
            max={86400}
            step={60}
            onChange={(value) => set(tokenInterval, value)}
          />
          <Switch
            label={text(l, 'connection.heartbeatEnabled')}
            checked={read(heartbeatEnabled)}
            onChange={(checked) => set(heartbeatEnabled, checked)}
          />
          <Slider
            label={text(l, 'connection.heartbeatInterval')}
            value={read(heartbeatInterval)}
            min={60}
            max={1800}
            step={30}
            onChange={(value) => set(heartbeatInterval, value)}
          />
          <Switch
            label={text(l, 'connection.sanitize')}
            checked={read(sanitize)}
            onChange={(checked) => set(sanitize, checked)}
          />
          <Text muted size="xs">
            {text(l, 'connection.sanitizeHint')}
          </Text>
          <Switch
            label={text(l, 'connection.reportTokens')}
            checked={read(reportTokens)}
            onChange={(checked) => set(reportTokens, checked)}
          />
          <Text muted size="xs">
            {text(l, 'connection.reportTokensHint')}
          </Text>
          <Button disabled={inFlight || !config?.configured} onPress={() => void applySettings()}>
            {text(l, 'connection.apply')}
          </Button>
        </Stack>
      </Collapsible>
    </Stack>
  )
}

async function save(): Promise<void> {
  const l = read(locale)
  const token = read(apiKey).trim()
  const saved = await run(text(l, 'connection.save'), 'nexhub.saveConfig', {
    serverUrl: read(serverUrl).trim(),
    ...(token ? { token } : {}),
    channel: read(channel)
  })
  if (saved) {
    set(apiKey, '')
    showNotice(
      `${text(l, 'connection.verifiedAt')}: ${saved.verifiedAt ? formatTime(saved.verifiedAt) : text(l, 'common.unknown')}`
    )
    await refresh()
  }
}

async function importLegacy(): Promise<void> {
  const l = read(locale)
  if ((await run(text(l, 'connection.importLegacy'), 'nexhub.importLegacyConfig', undefined)) !== undefined) {
    showNotice(text(l, 'connection.imported'))
    await refresh()
  }
}

async function disconnect(): Promise<void> {
  const l = read(locale)
  if ((await run(text(l, 'connection.disconnect'), 'nexhub.clearConfig', undefined)) !== undefined) {
    showNotice(text(l, 'connection.disconnected'))
    await refresh()
  }
}

async function applySettings(): Promise<void> {
  const l = read(locale)
  const updated = await run(text(l, 'connection.apply'), 'nexhub.updateSettings', {
    defaultTargets: read(selectedTargets),
    autoSyncEnabled: read(autoSyncEnabled),
    autoSyncIntervalSec: read(autoSyncInterval),
    tokenSyncIntervalSec: read(tokenInterval),
    envHeartbeatEnabled: read(heartbeatEnabled),
    envHeartbeatIntervalSec: read(heartbeatInterval),
    sanitizeSessions: read(sanitize),
    reportTokenUsage: read(reportTokens)
  })
  if (updated) {
    showNotice(text(l, 'connection.settingsSaved'))
    await refresh()
  }
}
