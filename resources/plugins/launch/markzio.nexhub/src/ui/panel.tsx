import { Callout, Row, Spinner, Stack, Tab, Tabs, Text, env, plugin, read, set, type PanelContext } from 'orca'
import { localeOf, text } from './i18n'
import { Assets } from './Assets'
import { Connection } from './Connection'
import { Diagnostics } from './Diagnostics'
import { ModelService } from './ModelService'
import { Overview } from './Overview'
import { Projects } from './Projects'
import { Ssh } from './Ssh'
import { busy, error, locale, refresh, refreshCatalog, tab, type Tab as TabId } from './state'
import { Sync } from './Sync'

const TAB_LABEL: Record<TabId, 'tabs.overview' | 'tabs.connection' | 'tabs.assets' | 'tabs.projects' | 'tabs.sync' | 'tabs.model' | 'tabs.ssh' | 'tabs.diagnostics'> = {
  overview: 'tabs.overview',
  connection: 'tabs.connection',
  assets: 'tabs.assets',
  projects: 'tabs.projects',
  sync: 'tabs.sync',
  model: 'tabs.model',
  ssh: 'tabs.ssh',
  diagnostics: 'tabs.diagnostics'
}

/** Runs once before the first render; what it pushes to `subscriptions` ends with the panel. */
export function setup(ctx: PanelContext): void {
  set(locale, localeOf(env.locale))
  ctx.subscriptions.push(
    plugin.on('nexhub.statusChanged', () => {
      void refresh()
    })
  )
  void refresh()
  void refreshCatalog()
}

export default function Panel() {
  const l = read(locale)
  const current = read(tab)
  const inFlight = read(busy)
  return (
    <Stack gap="md">
      {inFlight ? (
        <Row gap="sm" align="center">
          <Spinner label={inFlight} labelHidden />
          <Text muted size="sm">
            {inFlight}
          </Text>
        </Row>
      ) : null}
      {read(error) ? (
        <Callout tone="danger" title={text(l, 'common.failed')}>
          <Text size="sm">{read(error)}</Text>
        </Callout>
      ) : null}
      <Tabs
        label={l === 'zh' ? 'NexHub 工作台' : 'NexHub workbench'}
        value={current}
        onChange={(value) => set(tab, value as TabId)}
      >
        <Tab value="overview" label={text(l, TAB_LABEL.overview)}>
          <Overview />
        </Tab>
        <Tab value="connection" label={text(l, TAB_LABEL.connection)}>
          <Connection />
        </Tab>
        <Tab value="assets" label={text(l, TAB_LABEL.assets)}>
          <Assets />
        </Tab>
        <Tab value="projects" label={text(l, TAB_LABEL.projects)}>
          <Projects />
        </Tab>
        <Tab value="sync" label={text(l, TAB_LABEL.sync)}>
          <Sync />
        </Tab>
        <Tab value="model" label={text(l, TAB_LABEL.model)}>
          <ModelService />
        </Tab>
        <Tab value="ssh" label={text(l, TAB_LABEL.ssh)}>
          <Ssh />
        </Tab>
        <Tab value="diagnostics" label={text(l, TAB_LABEL.diagnostics)}>
          <Diagnostics />
        </Tab>
      </Tabs>
    </Stack>
  )
}
