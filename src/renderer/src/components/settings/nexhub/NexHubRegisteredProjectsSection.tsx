import type React from 'react'
import { useState } from 'react'
import type {
  NexHubProjectSummary,
  NexHubRegisteredProject,
  RegisterNexHubProjectInput
} from '../../../../../shared/nexhub/nexhub-types'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { SettingsGroup } from '../section-layout/SettingsGroup'

type NexHubRegisteredProjectsSectionProps = {
  readonly registeredProjects: readonly NexHubRegisteredProject[]
  readonly workspaceProjects: readonly NexHubProjectSummary[]
  readonly busy: string | null
  readonly onRegister: (input: RegisterNexHubProjectInput) => Promise<void>
  readonly onUnregister: (projectPath: string) => Promise<void>
}

export function NexHubRegisteredProjectsSection({
  registeredProjects,
  workspaceProjects,
  busy,
  onRegister,
  onUnregister
}: NexHubRegisteredProjectsSectionProps): React.JSX.Element {
  const t = useTranslate()
  const [customPath, setCustomPath] = useState('')
  const [customSlug, setCustomSlug] = useState('')

  const registeredPathSet = new Set(
    registeredProjects.map((item) => item.path.replaceAll('\\', '/').toLowerCase())
  )
  const unregisteredWorkspaceProjects = workspaceProjects.filter(
    (item) => !registeredPathSet.has(item.path.replaceAll('\\', '/').toLowerCase())
  )

  return (
    <SettingsGroup
      title={t('settings.nexhub.registeredProjectsTitle', 'Registered upload projects')}
      description={t(
        'settings.nexhub.registeredProjectsDescription',
        'Only sessions and .nex/workspace artifacts inside registered project directories are uploaded to NexHub, matching Nex CLI project scope.'
      )}
      action={
        <Badge variant="secondary">
          {t('settings.nexhub.registeredCount', '{{count}} registered', {
            count: registeredProjects.length
          })}
        </Badge>
      }
    >
      <div className="space-y-3 py-3">
        {registeredProjects.length === 0 ? (
          <div className="rounded-md border border-dashed border-border p-3 text-xs text-muted-foreground">
            {t(
              'settings.nexhub.noRegisteredProjects',
              'No registered projects yet. Add a project directory below before syncing sessions.'
            )}
          </div>
        ) : (
          <div className="max-h-56 divide-y divide-border overflow-auto rounded-md border border-border">
            {registeredProjects.map((project) => (
              <div
                key={`${project.source}:${project.path}`}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium text-foreground">{project.displayName}</span>
                    <Badge variant="default" className="font-mono text-[10px]">
                      {project.slug}
                    </Badge>
                    <Badge variant="outline" className="text-[10px]">
                      {project.source === 'nex' ? '~/.nex' : 'NexOrca'}
                    </Badge>
                    {!project.available ? (
                      <Badge variant="destructive" className="text-[10px]">
                        {t('settings.nexhub.pathUnavailable', 'Unavailable')}
                      </Badge>
                    ) : null}
                  </div>
                  <div className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                    {project.path}
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy !== null}
                  onClick={() => void onUnregister(project.path)}
                >
                  {t('settings.nexhub.removeRegisteredProject', 'Remove')}
                </Button>
              </div>
            ))}
          </div>
        )}

        {unregisteredWorkspaceProjects.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-muted-foreground">
              {t('settings.nexhub.quickAddOrcaProject', 'Quick-register workspace:')}
            </span>
            {unregisteredWorkspaceProjects.slice(0, 6).map((item) => (
              <Button
                key={item.projectId}
                size="sm"
                variant="outline"
                disabled={busy !== null}
                onClick={() =>
                  void onRegister({
                    path: item.path,
                    displayName: item.title
                  })
                }
              >
                + {item.title}
              </Button>
            ))}
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          <Input
            className="h-8 min-w-56 flex-1 text-xs"
            placeholder={t(
              'settings.nexhub.registerPathPlaceholder',
              'Directory path (e.g. Y:\\nex_hub-develop\\nexhub)'
            )}
            value={customPath}
            disabled={busy !== null}
            onChange={(event) => setCustomPath(event.target.value)}
          />
          <Input
            className="h-8 w-36 text-xs"
            placeholder={t('settings.nexhub.registerSlugPlaceholder', 'Slug (optional)')}
            value={customSlug}
            disabled={busy !== null}
            onChange={(event) => setCustomSlug(event.target.value)}
          />
          <Button
            size="sm"
            variant="outline"
            disabled={!customPath.trim() || busy !== null}
            onClick={() =>
              void onRegister({
                path: customPath.trim(),
                ...(customSlug.trim() ? { slug: customSlug.trim() } : {})
              }).then(() => {
                setCustomPath('')
                setCustomSlug('')
              })
            }
          >
            {t('settings.nexhub.addRegisteredProject', 'Register')}
          </Button>
        </div>
      </div>
    </SettingsGroup>
  )
}
