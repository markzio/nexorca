import { atom, Button, Callout, Field, Input, Select, Stack, Text, read, set } from 'orca'
import type { NexHubModelProtocol } from '../contracts/nexhub-types'
import { text } from './i18n'
import { busy, locale, onStatusLoaded, refreshStatus, run, status } from './state'
import { ErrorCallout, NoticeCallout, showNotice } from './shared'

const provider = atom('model.provider', '')
const model = atom('model.name', '')
const baseUrl = atom('model.baseUrl', '')
const protocol = atom<NexHubModelProtocol>('model.protocol', 'openai')
const apiKey = atom('model.apiKey', '')
const testError = atom('model.testError', '')

onStatusLoaded((next) => {
  set(provider, next.modelService.provider)
  set(model, next.modelService.model)
  set(baseUrl, next.modelService.baseUrl)
  set(protocol, next.modelService.protocol)
})

const PROTOCOLS: readonly NexHubModelProtocol[] = ['anthropic', 'openai', 'openai-responses']

export function ModelService() {
  const l = read(locale)
  const current = read(status)
  const inFlight = read(busy) !== null
  if (!current) {
    return null
  }
  const service = current.modelService
  return (
    <Stack gap="md">
      <NoticeCallout />
      <ErrorCallout />
      {!service.configured ? (
        <Callout tone="warning">
          <Text size="sm">{text(l, 'model.notConfigured')}</Text>
        </Callout>
      ) : null}
      <Field label={text(l, 'model.provider')}>
        <Input
          label={text(l, 'model.provider')}
          labelHidden
          value={read(provider)}
          onChange={(value) => set(provider, value)}
        />
      </Field>
      <Field label={text(l, 'model.name')}>
        <Input
          label={text(l, 'model.name')}
          labelHidden
          value={read(model)}
          onChange={(value) => set(model, value)}
        />
      </Field>
      <Field label={text(l, 'model.baseUrl')}>
        <Input
          label={text(l, 'model.baseUrl')}
          labelHidden
          value={read(baseUrl)}
          placeholder="https://api.example.com/v1"
          onChange={(value) => set(baseUrl, value)}
        />
      </Field>
      <Select
        label={text(l, 'model.protocol')}
        value={read(protocol)}
        options={PROTOCOLS.map((value) => ({ value, label: value }))}
        onChange={(value) => set(protocol, value as NexHubModelProtocol)}
      />
      <Field
        label={text(l, 'model.apiKey')}
        description={service.hasApiKey ? text(l, 'model.apiKeyKeep') : undefined}
      >
        <Input
          label={text(l, 'model.apiKey')}
          labelHidden
          type="password"
          value={read(apiKey)}
          onChange={(value) => set(apiKey, value)}
        />
      </Field>
      <Stack gap="xs">
        <Button
          disabled={inFlight || read(model).trim().length === 0 || read(baseUrl).trim().length === 0}
          onPress={async () => {
            const key = read(apiKey).trim()
            const saved = await run(text(l, 'model.save'), 'nexhub.modelSave', {
              provider: read(provider).trim() || undefined,
              model: read(model).trim(),
              baseUrl: read(baseUrl).trim(),
              protocol: read(protocol),
              ...(key ? { apiKey: key } : {})
            })
            if (saved) {
              set(apiKey, '')
              showNotice(`${text(l, 'model.save')}: ${saved.model}`)
              await refreshStatus()
            }
          }}
        >
          {text(l, 'model.save')}
        </Button>
        <Button
          variant="outline"
          disabled={inFlight || !service.configured}
          onPress={async () => {
            set(testError, null)
            const result = await run(text(l, 'model.test'), 'nexhub.modelTest', undefined)
            if (!result) {
              return
            }
            if (result.connected) {
              showNotice(`${text(l, 'model.testOk')} · ${result.model} · ${result.durationMs}ms`)
            } else {
              set(testError, `${text(l, 'model.testFailed')}: ${result.error ?? result.httpStatus ?? text(l, 'common.unknown')}`)
            }
          }}
        >
          {text(l, 'model.test')}
        </Button>
        {read(testError) ? (
          <Text tone="danger" size="sm">
            {read(testError)}
          </Text>
        ) : null}
        <Button
          variant="ghost"
          tone="danger"
          disabled={inFlight || !service.configured}
          onPress={async () => {
            if ((await run(text(l, 'model.clear'), 'nexhub.modelClear', undefined)) !== undefined) {
              showNotice(text(l, 'model.clear'))
              await refreshStatus()
            }
          }}
        >
          {text(l, 'model.clear')}
        </Button>
      </Stack>
    </Stack>
  )
}
