import type React from 'react'
import type { NexHubChannel, NexHubStatus } from '../../../../../shared/nexhub/nexhub-types'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { SettingsRow } from '../form-controls/SettingsFormControls'
import { SettingsGroup } from '../section-layout/SettingsGroup'

type NexHubConnectionSectionProps = {
  readonly status: NexHubStatus | null
  readonly serverUrl: string
  readonly apiKey: string
  readonly channel: NexHubChannel
  readonly busy: string | null
  readonly onServerUrlChange: (value: string) => void
  readonly onApiKeyChange: (value: string) => void
  readonly onChannelChange: (value: NexHubChannel) => void
  readonly onSave: () => void
  readonly onImportLegacy: () => void
  readonly onClear: () => void
  readonly onRefresh: () => void
}

export function NexHubConnectionSection({
  status,
  serverUrl,
  apiKey,
  channel,
  busy,
  onServerUrlChange,
  onApiKeyChange,
  onChannelChange,
  onSave,
  onImportLegacy,
  onClear,
  onRefresh
}: NexHubConnectionSectionProps): React.JSX.Element {
  const t = useTranslate()
  const config = status?.config
  const configured = Boolean(config?.configured)
  const detectedLabels =
    status?.availableTargets
      .filter((item) => item.detected)
      .map((item) => item.label)
      .join(', ') || t('settings.nexhub.noneDetected', 'None detected')

  return (
    <SettingsGroup
      title={t('settings.nexhub.connectionTitle', 'NexHub connection')}
      description={t(
        'settings.nexhub.connectionDescription',
        'Standalone NexHub client — connects directly without requiring Nex CLI.'
      )}
      action={
        <div className="flex items-center gap-2">
          <Badge variant={configured ? 'default' : 'secondary'}>
            {configured
              ? t('settings.nexhub.connected', 'Connected')
              : t('settings.nexhub.notConfigured', 'Not configured')}
          </Badge>
          <Button size="sm" variant="outline" disabled={busy !== null} onClick={onRefresh}>
            {t('settings.nexhub.refresh', 'Refresh')}
          </Button>
        </div>
      }
    >
      <SettingsRow
        label={t('settings.nexhub.serverUrlLabel', 'Server URL')}
        description={t(
          'settings.nexhub.serverUrlDescription',
          'Base URL of your NexHub server (for example, http://192.168.150.125:3111).'
        )}
        control={
          <Input
            className="w-72"
            placeholder="https://nexhub.example.com"
            value={serverUrl}
            onChange={(event) => onServerUrlChange(event.target.value)}
            disabled={busy !== null}
          />
        }
      />

      <SettingsRow
        label={t('settings.nexhub.apiKeyLabel', 'API key')}
        description={
          config?.tokenHint
            ? t('settings.nexhub.apiKeySavedHint', 'Saved key: {{hint}}. Leave blank to keep.', {
                hint: config.tokenHint
              })
            : t('settings.nexhub.apiKeyDescription', 'Personal or team API key issued by NexHub.')
        }
        control={
          <Input
            className="w-72"
            type="password"
            placeholder={
              configured
                ? t('settings.nexhub.apiKeyKeepPlaceholder', 'Leave blank to keep existing key')
                : t('settings.nexhub.apiKeyPlaceholder', 'Enter NexHub API key')
            }
            value={apiKey}
            onChange={(event) => onApiKeyChange(event.target.value)}
            disabled={busy !== null}
          />
        }
      />

      <SettingsRow
        label={t('settings.nexhub.channelLabel', 'Release channel')}
        description={t(
          'settings.nexhub.channelDescription',
          'Choose which NexHub skill/rule channel to fetch.'
        )}
        control={
          <div className="flex items-center gap-1.5">
            {(['stable', 'beta'] as const).map((option) => (
              <Button
                key={option}
                size="sm"
                variant={channel === option ? 'default' : 'outline'}
                disabled={busy !== null}
                onClick={() => onChannelChange(option)}
              >
                {option}
              </Button>
            ))}
          </div>
        }
      />

      <SettingsRow
        label={t('settings.nexhub.detectedTargetsLabel', 'Detected local clients')}
        description={detectedLabels}
        control={
          <div className="flex flex-wrap items-center gap-2">
            {config?.hasLegacyNexConfig ? (
              <Button size="sm" variant="outline" disabled={busy !== null} onClick={onImportLegacy}>
                {t('settings.nexhub.importLegacy', 'Import from ~/.nex')}
              </Button>
            ) : null}
            {configured ? (
              <Button size="sm" variant="outline" disabled={busy !== null} onClick={onClear}>
                {t('settings.nexhub.disconnect', 'Disconnect')}
              </Button>
            ) : null}
            <Button size="sm" disabled={busy !== null} onClick={onSave}>
              {busy === 'save-config'
                ? t('settings.nexhub.verifying', 'Verifying...')
                : t('settings.nexhub.saveVerify', 'Save & Verify')}
            </Button>
          </div>
        }
      />
    </SettingsGroup>
  )
}
