import type React from 'react'
import { useEffect, useState } from 'react'
import type {
  NexHubModelProtocol,
  NexHubModelServicePublicConfig,
  NexHubModelTestResult,
  SaveNexHubModelServiceInput
} from '../../../../../shared/nexhub/nexhub-types'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { SettingsRow } from '../form-controls/SettingsFormControls'
import { SettingsGroup } from '../section-layout/SettingsGroup'

type NexHubModelServiceSectionProps = {
  readonly modelConfig: NexHubModelServicePublicConfig | null
  readonly testResult: NexHubModelTestResult | null
  readonly busy: string | null
  readonly onSave: (input: SaveNexHubModelServiceInput) => Promise<void>
  readonly onTest: () => Promise<void>
  readonly onClear: () => Promise<void>
}

const PROTOCOLS: readonly { readonly id: NexHubModelProtocol; readonly label: string }[] = [
  { id: 'anthropic', label: 'Anthropic Messages' },
  { id: 'openai', label: 'OpenAI Chat Completions' },
  { id: 'openai-responses', label: 'OpenAI Responses' }
]

export function NexHubModelServiceSection({
  modelConfig,
  testResult,
  busy,
  onSave,
  onTest,
  onClear
}: NexHubModelServiceSectionProps): React.JSX.Element {
  const t = useTranslate()
  const [provider, setProvider] = useState('custom')
  const [model, setModel] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const [protocol, setProtocol] = useState<NexHubModelProtocol>('openai')
  const [apiKey, setApiKey] = useState('')

  useEffect(() => {
    if (!modelConfig) {
      return
    }
    setProvider(modelConfig.provider || 'custom')
    setModel(modelConfig.model || '')
    setBaseUrl(modelConfig.baseUrl || '')
    setProtocol(modelConfig.protocol || 'openai')
  }, [modelConfig])

  const configured = Boolean(modelConfig?.configured)

  return (
    <SettingsGroup
      title={t('settings.nexhub.modelServiceTitle', 'Model service')}
      description={t(
        'settings.nexhub.modelServiceDescription',
        'Configure a standalone model API endpoint and encrypted local key with short-request connectivity testing.'
      )}
      action={
        <Badge variant={configured ? 'default' : 'secondary'}>
          {configured
            ? t('settings.nexhub.configured', 'Configured')
            : t('settings.nexhub.notConfigured', 'Not configured')}
        </Badge>
      }
    >
      <SettingsRow
        label={t('settings.nexhub.modelProtocolLabel', 'Protocol')}
        description={t(
          'settings.nexhub.modelProtocolDescription',
          'Select the API wire protocol expected by your model gateway.'
        )}
        control={
          <div className="flex flex-wrap items-center gap-1.5">
            {PROTOCOLS.map((item) => (
              <Button
                key={item.id}
                size="sm"
                variant={protocol === item.id ? 'default' : 'outline'}
                disabled={busy !== null}
                onClick={() => setProtocol(item.id)}
              >
                {item.label}
              </Button>
            ))}
          </div>
        }
      />

      <SettingsRow
        label={t('settings.nexhub.modelBaseUrlLabel', 'API base URL')}
        description={t(
          'settings.nexhub.modelBaseUrlDescription',
          'Base HTTP/HTTPS endpoint without query parameters (for example, https://api.example.com/v1).'
        )}
        control={
          <Input
            className="w-72"
            placeholder="https://api.example.com/v1"
            value={baseUrl}
            disabled={busy !== null}
            onChange={(event) => setBaseUrl(event.target.value)}
          />
        }
      />

      <SettingsRow
        label={t('settings.nexhub.modelNameLabel', 'Model name')}
        description={t(
          'settings.nexhub.modelNameDescription',
          'Exact model identifier accepted by the server.'
        )}
        control={
          <Input
            className="w-72"
            placeholder="deepseek-v4.1-flash / claude-sonnet-4-5"
            value={model}
            disabled={busy !== null}
            onChange={(event) => setModel(event.target.value)}
          />
        }
      />

      <SettingsRow
        label={t('settings.nexhub.modelProviderLabel', 'Provider tag')}
        description={t(
          'settings.nexhub.modelProviderDescription',
          'Short identifier for distinguishing this endpoint (letters, digits, ., _, /, -).'
        )}
        control={
          <Input
            className="w-48"
            placeholder="gateway"
            value={provider}
            disabled={busy !== null}
            onChange={(event) => setProvider(event.target.value)}
          />
        }
      />

      <SettingsRow
        label={t('settings.nexhub.modelApiKeyLabel', 'API key')}
        description={
          modelConfig?.apiKeyHint
            ? t('settings.nexhub.apiKeySavedHint', 'Saved key: {{hint}}. Leave blank to keep.', {
                hint: modelConfig.apiKeyHint
              })
            : t(
                'settings.nexhub.modelApiKeyDescription',
                'Stored locally encrypted using OS safe storage.'
              )
        }
        control={
          <Input
            className="w-72"
            type="password"
            placeholder={
              modelConfig?.hasApiKey
                ? t('settings.nexhub.apiKeyKeepPlaceholder', 'Leave blank to keep existing key')
                : t('settings.nexhub.modelApiKeyPlaceholder', 'Enter model API key')
            }
            value={apiKey}
            disabled={busy !== null}
            onChange={(event) => setApiKey(event.target.value)}
          />
        }
      />

      <SettingsRow
        label={t('settings.nexhub.modelActionsLabel', 'Save & test')}
        description={t(
          'settings.nexhub.modelActionsDescription',
          'Save configuration first, then run a minimal 1-token connectivity test.'
        )}
        control={
          <div className="flex flex-wrap items-center gap-2">
            {configured ? (
              <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void onClear()}>
                {t('settings.nexhub.clearModelConfig', 'Clear')}
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="outline"
              disabled={!configured || busy !== null}
              onClick={() => void onTest()}
            >
              {busy === 'model-test'
                ? t('settings.nexhub.testing', 'Testing...')
                : t('settings.nexhub.testConnection', 'Test connection')}
            </Button>
            <Button
              size="sm"
              disabled={busy !== null}
              onClick={() =>
                void onSave({
                  provider: provider.trim() || 'custom',
                  model: model.trim(),
                  baseUrl: baseUrl.trim(),
                  protocol,
                  ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {})
                }).then(() => setApiKey(''))
              }
            >
              {busy === 'model-save'
                ? t('settings.nexhub.saving', 'Saving...')
                : t('settings.nexhub.saveModelConfig', 'Save model config')}
            </Button>
          </div>
        }
      />

      {testResult ? (
        <div
          className={`my-2 rounded-md border px-3 py-2 text-xs ${
            testResult.connected
              ? 'border-emerald-500/40 bg-emerald-500/10 text-foreground'
              : 'border-destructive/40 bg-destructive/10 text-destructive'
          }`}
        >
          <div className="font-medium">
            {testResult.connected
              ? t('settings.nexhub.modelTestSuccess', 'Short model request succeeded ({{ms}} ms)', {
                  ms: testResult.durationMs
                })
              : testResult.error ||
                t('settings.nexhub.modelTestFailed', 'Model connectivity test failed.')}
          </div>
          <div className="mt-0.5 text-[11px] opacity-80">
            {testResult.model} · {testResult.protocol} · {testResult.endpointHost}
            {testResult.httpStatus !== null ? ` · HTTP ${testResult.httpStatus}` : ''}
          </div>
        </div>
      ) : null}
    </SettingsGroup>
  )
}
