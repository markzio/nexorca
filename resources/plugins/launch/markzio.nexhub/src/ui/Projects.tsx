import { atom, Button, Field, Heading, Input, Row, Stack, Text, read, set } from 'orca'
import { text } from './i18n'
import { busy, locale, refresh, run, status } from './state'
import { ErrorCallout, NoticeCallout } from './shared'

const manualPath = atom('proj.manualPath', '')

/** A project row: name and path on the left, one action on the right. */
function ProjectRow(props: {
  readonly name: string
  readonly path: string
  readonly detail: string | null
  readonly actionLabel: string
  readonly action: () => void
  readonly disabled: boolean
}) {
  return (
    <Row justify="between" align="center" gap="sm">
      <Stack gap="none">
        <Text size="sm" weight="medium">
          {props.name}
        </Text>
        <Text muted size="xs">
          {props.path}
        </Text>
        {props.detail ? (
          <Text muted size="xs">
            {props.detail}
          </Text>
        ) : null}
      </Stack>
      <Button size="sm" variant="outline" disabled={props.disabled} onPress={props.action}>
        {props.actionLabel}
      </Button>
    </Row>
  )
}

async function register(path: string): Promise<boolean> {
  return (
    (await run(text(read(locale), 'projects.register'), 'nexhub.registerProject', { path })) !==
    undefined
  )
}

export function Projects() {
  const l = read(locale)
  const current = read(status)
  if (!current) {
    return null
  }
  const registered = new Set(current.registeredProjects.map((project) => project.path))
  const inFlight = read(busy) !== null
  const registerManual = async (): Promise<void> => {
    const path = read(manualPath).trim()
    if (path && (await register(path))) {
      set(manualPath, '')
      await refresh()
    }
  }
  const unregister = async (path: string): Promise<void> => {
    if (
      (await run(text(l, 'projects.unregister'), 'nexhub.unregisterProject', path)) !== undefined
    ) {
      await refresh()
    }
  }
  return (
    <Stack gap="md">
      <NoticeCallout />
      <ErrorCallout />
      <Stack gap="sm">
        <Heading level={3}>{text(l, 'projects.orcaTitle')}</Heading>
        <Text muted size="xs">
          {text(l, 'projects.orcaHint')}
        </Text>
        {current.projects.length === 0 ? (
          <Text muted size="sm">
            {text(l, 'projects.emptyOrca')}
          </Text>
        ) : (
          current.projects.map((project) => (
            <ProjectRow
              key={project.projectId}
              name={project.title}
              path={project.path}
              detail={
                registered.has(project.path)
                  ? text(l, 'projects.registered')
                  : project.available
                    ? null
                    : text(l, 'projects.unavailable')
              }
              actionLabel={text(l, 'projects.register')}
              action={() => void register(project.path).then(refresh)}
              disabled={inFlight || registered.has(project.path) || !project.available}
            />
          ))
        )}
      </Stack>
      <Stack gap="sm">
        <Heading level={3}>{text(l, 'projects.manualTitle')}</Heading>
        <Field label={text(l, 'projects.manualPath')}>
          <Input
            label={text(l, 'projects.manualPath')}
            labelHidden
            value={read(manualPath)}
            placeholder={text(l, 'projects.manualPathPlaceholder')}
            onChange={(value) => set(manualPath, value)}
            onSubmit={() => void registerManual()}
          />
        </Field>
        <Button
          size="sm"
          disabled={inFlight || read(manualPath).trim().length === 0}
          onPress={() => void registerManual()}
        >
          {text(l, 'projects.registerManual')}
        </Button>
      </Stack>
      <Stack gap="sm">
        <Heading level={3}>{text(l, 'projects.registeredTitle')}</Heading>
        {current.registeredProjects.length === 0 ? (
          <Text muted size="sm">
            {text(l, 'projects.emptyRegistered')}
          </Text>
        ) : (
          current.registeredProjects.map((project) => (
            <ProjectRow
              key={project.path}
              name={project.displayName}
              path={project.path}
              detail={project.available ? null : text(l, 'projects.unavailable')}
              actionLabel={text(l, 'projects.unregister')}
              action={() => void unregister(project.path)}
              disabled={inFlight}
            />
          ))
        )}
      </Stack>
    </Stack>
  )
}
