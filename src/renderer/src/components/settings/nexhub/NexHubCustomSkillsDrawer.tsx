import type React from 'react'
import { useMemo, useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import type {
  NexHubDeployment,
  NexHubSkillCatalog
} from '../../../../../shared/nexhub/nexhub-types'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'

type NexHubCustomSkillsDrawerProps = {
  readonly configured: boolean
  readonly selectedTargetCount: number
  readonly skillFilter: string
  readonly catalog: NexHubSkillCatalog | null
  readonly installed: readonly NexHubDeployment[]
  readonly busy: string | null
  readonly onSkillFilterChange: (value: string) => void
  readonly onInstallSkill: (skillId: string) => void
  readonly onRemoveSkill: (skillId: string) => void
}

export function NexHubCustomSkillsDrawer({
  configured,
  selectedTargetCount,
  skillFilter,
  catalog,
  installed,
  busy,
  onSkillFilterChange,
  onInstallSkill,
  onRemoveSkill
}: NexHubCustomSkillsDrawerProps): React.JSX.Element {
  const t = useTranslate()
  const [expanded, setExpanded] = useState(false)

  const installedIds = useMemo(() => new Set(installed.map((item) => item.id)), [installed])
  const filteredSkills = useMemo(() => {
    const merged = [...(catalog?.custom ?? []), ...(catalog?.official ?? [])]
    const query = skillFilter.trim().toLowerCase()
    if (!query) {
      return merged.slice(0, 60)
    }
    return merged
      .filter(
        (item) =>
          item.name.toLowerCase().includes(query) ||
          item.id.toLowerCase().includes(query) ||
          item.description.toLowerCase().includes(query)
      )
      .slice(0, 60)
  }, [catalog, skillFilter])

  const canActOnTargets = configured && selectedTargetCount > 0 && busy === null

  return (
    <div className="border-t border-border py-3">
      <button
        type="button"
        className="flex w-full cursor-pointer items-center justify-between gap-2 text-left text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
        onClick={() => setExpanded((prev) => !prev)}
      >
        <span className="inline-flex items-center gap-1.5">
          {expanded ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
          {t('settings.nexhub.individualSkillsToggle', 'Custom & individual skills')}
        </span>
        <span className="text-[11px] font-normal">
          {t(
            'settings.nexhub.skillsCatalogCount',
            '{{official}} official · {{custom}} custom · {{installed}} installed',
            {
              official: catalog?.official.length ?? 0,
              custom: catalog?.custom.length ?? 0,
              installed: installed.length
            }
          )}
        </span>
      </button>

      {expanded ? (
        <div className="mt-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              {selectedTargetCount > 0
                ? t(
                    'settings.nexhub.individualSkillsScope',
                    'Install/remove applies only to the {{count}} selected platform(s) above.',
                    { count: selectedTargetCount }
                  )
                : t(
                    'settings.nexhub.selectPlatformFirstHint',
                    'Select at least one target platform above to install or remove skills.'
                  )}
            </p>
            <Input
              className="w-60"
              placeholder={t('settings.nexhub.filterSkillsPlaceholder', 'Filter skills...')}
              value={skillFilter}
              onChange={(event) => onSkillFilterChange(event.target.value)}
              disabled={!configured}
            />
          </div>

          {configured ? (
            <div className="max-h-64 divide-y divide-border overflow-auto rounded-md border border-border px-3">
              {filteredSkills.length === 0 ? (
                <div className="py-4 text-center text-xs text-muted-foreground">
                  {t('settings.nexhub.noMatchingSkills', 'No matching skills found.')}
                </div>
              ) : (
                filteredSkills.map((skill) => {
                  const isInstalled = installedIds.has(skill.id)
                  return (
                    <div
                      key={`${skill.source}:${skill.id}`}
                      className="flex items-center justify-between gap-3 py-2"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-sm font-medium">{skill.name}</span>
                          <Badge variant="outline" className="text-[10px]">
                            {skill.source}
                          </Badge>
                          {isInstalled ? (
                            <Badge variant="secondary" className="text-[10px]">
                              {t('settings.nexhub.installedBadge', 'Installed')}
                            </Badge>
                          ) : null}
                        </div>
                        {skill.description ? (
                          <p className="truncate text-xs text-muted-foreground">
                            {skill.description}
                          </p>
                        ) : null}
                      </div>
                      <div className="shrink-0">
                        {isInstalled ? (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={!canActOnTargets}
                            onClick={() => onRemoveSkill(skill.id)}
                          >
                            {t('settings.nexhub.removeSkill', 'Remove')}
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={!canActOnTargets}
                            onClick={() => onInstallSkill(skill.id)}
                          >
                            {t('settings.nexhub.installSkill', 'Install')}
                          </Button>
                        )}
                      </div>
                    </div>
                  )
                })
              )}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
