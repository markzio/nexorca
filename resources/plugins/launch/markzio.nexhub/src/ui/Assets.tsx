import {
  atom,
  Button,
  Checkbox,
  Collapsible,
  Field,
  Input,
  Row,
  Stack,
  Switch,
  Text,
  read,
  set,
  update
} from 'orca'
import type { NexHubAssetKind, NexHubSkillItem } from '../contracts/nexhub-types'
import { text } from './i18n'
import {
  busy,
  catalog,
  installed,
  locale,
  onStatusLoaded,
  refresh,
  refreshCatalog,
  run,
  status
} from './state'
import { ErrorCallout, NoticeCallout, showNotice } from './shared'

const customId = atom('assets.customId', '')
const targets = atom<string[]>('assets.targets', [])
const kinds = atom<NexHubAssetKind[]>('assets.kinds', ['skills', 'rules', 'agents', 'mcp'])
const dryRun = atom('assets.dryRun', false)

const KINDS: readonly NexHubAssetKind[] = ['skills', 'rules', 'agents', 'mcp']
const KIND_LABEL: Record<NexHubAssetKind, 'assets.kindSkills' | 'assets.kindRules' | 'assets.kindAgents' | 'assets.kindMcp'> = {
  skills: 'assets.kindSkills',
  rules: 'assets.kindRules',
  agents: 'assets.kindAgents',
  mcp: 'assets.kindMcp'
}

/** The selected clients; none selected means every detected client, which the worker resolves. */
function selectedTargets(): readonly string[] | undefined {
  const selected = read(targets)
  return selected.length > 0 ? selected : undefined
}

onStatusLoaded((next) => {
  const defaults = next.config.defaultTargets
  set(targets, [...(defaults.length > 0 ? defaults : next.detectedTargets)])
})

function SkillRow(props: {
  readonly item: NexHubSkillItem
  readonly actionLabel: string
  readonly onAction: () => void
  readonly disabled: boolean
}) {
  return (
    <Row key={props.item.id} justify="between" align="center" gap="sm">
      <Stack gap="none">
        <Text size="sm" weight="medium">
          {props.item.name} {props.item.version}
        </Text>
        <Text muted size="xs">
          {props.item.description}
        </Text>
      </Stack>
      <Button size="sm" variant="outline" disabled={props.disabled} onPress={props.onAction}>
        {props.actionLabel}
      </Button>
    </Row>
  )
}

export function Assets() {
  const l = read(locale)
  const current = read(status)
  const skillCatalog = read(catalog)
  const installedList = read(installed)
  const selected = read(targets)
  const inFlight = read(busy) !== null

  const install = async (skill: string): Promise<boolean> => {
    const outcome = await run(text(l, 'assets.install'), 'nexhub.installSkill', {
      skill,
      ...(selectedTargets() ? { targets: selectedTargets() } : {})
    })
    if (!outcome) {
      return false
    }
    showNotice(
      `${outcome.skill}@${outcome.version} → ${outcome.targets.join(', ') || text(l, 'common.none')}`
    )
    await Promise.all([refresh(), refreshCatalog()])
    return true
  }

  const remove = async (deployment: {
    readonly id: string
    readonly name: string
  }): Promise<void> => {
    if ((await run(text(l, 'assets.remove'), 'nexhub.removeSkill', { skill: deployment.id })) !== undefined) {
      showNotice(`${text(l, 'assets.remove')}: ${deployment.name}`)
      await Promise.all([refresh(), refreshCatalog()])
    }
  }

  const deploy = async (): Promise<void> => {
    const outcome = await run(text(l, 'assets.deploy'), 'nexhub.deployAssets', {
      kinds: read(kinds),
      ...(selectedTargets() ? { targets: selectedTargets() } : {}),
      dryRun: read(dryRun)
    })
    if (outcome) {
      showNotice(
        `${text(l, 'assets.deploy')}: ${text(l, 'assets.kindSkills')} ${outcome.skills.installed.length}, ${text(l, 'assets.kindRules')} ${outcome.rules.deployed.length}, ${text(l, 'assets.kindAgents')} ${outcome.agents.deployed.length}, ${text(l, 'assets.kindMcp')} ${outcome.mcp.length}`
      )
      await Promise.all([refresh(), refreshCatalog()])
    }
  }

  const list = (items: readonly NexHubSkillItem[]) =>
    items.length === 0 ? (
      <Text muted size="sm">
        {text(l, 'assets.emptyCatalog')}
      </Text>
    ) : (
      items.map((item) => (
        <SkillRow
          key={item.id}
          item={item}
          actionLabel={text(l, 'assets.install')}
          onAction={() => void install(item.id)}
          disabled={inFlight}
        />
      ))
    )

  const installCustom = async (): Promise<void> => {
    const id = read(customId).trim()
    if (id && (await install(id))) {
      set(customId, '')
    }
  }

  return (
    <Stack gap="md">
      <NoticeCallout />
      <ErrorCallout />
      <Field label={text(l, 'connection.targets')} description={text(l, 'connection.targetsHint')}>
        <Stack gap="xs">
          {current?.availableTargets.map((target) => (
            <Checkbox
              key={target.id}
              label={target.label}
              checked={selected.includes(target.id)}
              disabled={!target.detected}
              onChange={(checked) =>
                update(targets, (list) =>
                  checked ? [...list, target.id] : list.filter((id) => id !== target.id)
                )
              }
            />
          ))}
        </Stack>
      </Field>
      <Collapsible title={text(l, 'assets.official')} defaultOpen>
        <Stack gap="sm">{skillCatalog ? list(skillCatalog.official) : null}</Stack>
      </Collapsible>
      <Collapsible title={text(l, 'assets.custom')}>
        <Stack gap="sm">
          {skillCatalog ? list(skillCatalog.custom) : null}
          <Field label={text(l, 'assets.customId')}>
            <Input
              label={text(l, 'assets.customId')}
              labelHidden
              value={read(customId)}
              placeholder={text(l, 'assets.customIdPlaceholder')}
              onChange={(value) => set(customId, value)}
              onSubmit={() => void installCustom()}
            />
          </Field>
          <Button
            size="sm"
            disabled={inFlight || read(customId).trim().length === 0}
            onPress={() => void installCustom()}
          >
            {text(l, 'assets.install')}
          </Button>
        </Stack>
      </Collapsible>
      <Collapsible title={text(l, 'assets.installed')} defaultOpen>
        <Stack gap="sm">
          {installedList.length === 0 ? (
            <Text muted size="sm">
              {text(l, 'assets.emptyInstalled')}
            </Text>
          ) : (
            installedList.map((deployment) => (
              <Row key={deployment.id} justify="between" align="center" gap="sm">
                <Stack gap="none">
                  <Text size="sm" weight="medium">
                    {deployment.name} {deployment.version}
                  </Text>
                  <Text muted size="xs">
                    {deployment.targets.join(', ') || text(l, 'common.none')}
                  </Text>
                </Stack>
                <Button
                  size="sm"
                  variant="ghost"
                  tone="danger"
                  disabled={inFlight}
                  onPress={() => void remove(deployment)}
                >
                  {text(l, 'assets.remove')}
                </Button>
              </Row>
            ))
          )}
        </Stack>
      </Collapsible>
      <Collapsible title={text(l, 'assets.deployTitle')}>
        <Stack gap="sm">
          <Text muted size="xs">
            {text(l, 'assets.deployHint')}
          </Text>
          {KINDS.map((kind) => (
            <Checkbox
              key={kind}
              label={text(l, KIND_LABEL[kind])}
              checked={read(kinds).includes(kind)}
              onChange={(checked) =>
                update(kinds, (list) =>
                  checked ? [...list, kind] : list.filter((item) => item !== kind)
                )
              }
            />
          ))}
          <Switch
            label={text(l, 'assets.deployDryRun')}
            checked={read(dryRun)}
            onChange={(checked) => set(dryRun, checked)}
          />
          <Button disabled={inFlight || read(kinds).length === 0} onPress={() => void deploy()}>
            {text(l, 'assets.deploy')}
          </Button>
        </Stack>
      </Collapsible>
    </Stack>
  )
}
