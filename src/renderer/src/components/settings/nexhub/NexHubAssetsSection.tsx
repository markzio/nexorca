import type React from 'react'
import { useMemo, useState } from 'react'
import { Check } from 'lucide-react'
import type {
  NexHubAssetKind,
  NexHubDeployAssetsOutcome,
  NexHubDeployment,
  NexHubSkillCatalog,
  NexHubStatus
} from '../../../../../shared/nexhub/nexhub-types'

type NexHubTargetInfo = NexHubStatus['availableTargets'][number]
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { NexHubCustomSkillsDrawer } from './NexHubCustomSkillsDrawer'

type NexHubAssetsSectionProps = {
  readonly configured: boolean
  readonly availableTargets: readonly NexHubTargetInfo[]
  readonly selectedTargets: readonly string[]
  readonly selectedKinds: readonly NexHubAssetKind[]
  readonly skillFilter: string
  readonly catalog: NexHubSkillCatalog | null
  readonly installed: readonly NexHubDeployment[]
  readonly deployOutcome: NexHubDeployAssetsOutcome | null
  readonly busy: string | null
  readonly onSelectedTargetsChange: (targets: readonly string[]) => void
  readonly onSelectedKindsChange: (kinds: readonly NexHubAssetKind[]) => void
  readonly onSkillFilterChange: (value: string) => void
  readonly onDeployAssets: () => void
  readonly onInstallSkill: (skillId: string) => void
  readonly onRemoveSkill: (skillId: string) => void
}

const ALL_ASSET_KINDS: readonly NexHubAssetKind[] = ['skills', 'rules', 'agents', 'mcp']

export function NexHubAssetsSection({
  configured,
  availableTargets,
  selectedTargets,
  selectedKinds,
  skillFilter,
  catalog,
  installed,
  deployOutcome,
  busy,
  onSelectedTargetsChange,
  onSelectedKindsChange,
  onSkillFilterChange,
  onDeployAssets,
  onInstallSkill,
  onRemoveSkill
}: NexHubAssetsSectionProps): React.JSX.Element {
  const t = useTranslate()
  const [showOtherTargets, setShowOtherTargets] = useState(false)

  const selectedTargetSet = useMemo(() => new Set(selectedTargets), [selectedTargets])
  const selectedKindSet = useMemo(() => new Set(selectedKinds), [selectedKinds])
  const detectedTargets = useMemo(
    () => availableTargets.filter((item) => item.detected),
    [availableTargets]
  )
  const otherTargets = useMemo(
    () => availableTargets.filter((item) => !item.detected),
    [availableTargets]
  )

  const toggleTarget = (targetId: string): void => {
    const next = selectedTargetSet.has(targetId)
      ? selectedTargets.filter((id) => id !== targetId)
      : [...selectedTargets, targetId]
    onSelectedTargetsChange(next)
  }

  const toggleKind = (kind: NexHubAssetKind): void => {
    const next = selectedKindSet.has(kind)
      ? selectedKinds.filter((item) => item !== kind)
      : [...selectedKinds, kind]
    onSelectedKindsChange(next)
  }

  const kindLabel = (kind: NexHubAssetKind): string => {
    switch (kind) {
      case 'skills':
        return t('settings.nexhub.assetKindSkills', 'Official Skills ({{count}})', {
          count: catalog?.official.length ?? 0
        })
      case 'rules':
        return t('settings.nexhub.assetKindRules', 'Rules')
      case 'agents':
        return t('settings.nexhub.assetKindAgents', 'Agents')
      case 'mcp':
        return t('settings.nexhub.assetKindMcp', 'MCP Servers')
    }
  }

  const renderTargetChip = (target: NexHubTargetInfo): React.JSX.Element => {
    const checked = selectedTargetSet.has(target.id)
    return (
      <button
        key={target.id}
        type="button"
        disabled={busy !== null}
        onClick={() => toggleTarget(target.id)}
        className={cn(
          'inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition-colors',
          checked
            ? 'border-primary bg-primary/12 text-foreground'
            : 'border-border bg-transparent text-muted-foreground hover:border-foreground/30 hover:text-foreground',
          busy !== null && 'cursor-not-allowed opacity-60'
        )}
      >
        <span
          className={cn(
            'inline-flex size-3.5 items-center justify-center rounded-sm border',
            checked ? 'border-primary bg-primary text-primary-foreground' : 'border-border'
          )}
        >
          {checked ? <Check className="size-2.5" strokeWidth={3} /> : null}
        </span>
        <span>{target.label}</span>
      </button>
    )
  }

  const canSync =
    configured && selectedTargets.length > 0 && selectedKinds.length > 0 && busy === null

  return (
    <SettingsGroup
      title={t('settings.nexhub.assetsTitle', 'Sync Nex assets to platforms')}
      description={t(
        'settings.nexhub.assetsDescription',
        'Choose target AI clients and asset types, then sync Nex assets directly to those selected platforms.'
      )}
    >
      <div className="space-y-2.5 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-sm font-medium">
              {t('settings.nexhub.targetsLabel', 'Target platforms')}
            </div>
            <p className="text-xs text-muted-foreground">
              {t(
                'settings.nexhub.targetsSelectDescription',
                'Only the checked platforms below will receive synced Nex assets.'
              )}
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            {detectedTargets.length > 0 ? (
              <Button
                size="xs"
                variant="outline"
                disabled={busy !== null}
                onClick={() => onSelectedTargetsChange(detectedTargets.map((item) => item.id))}
              >
                {t('settings.nexhub.selectDetected', 'Select detected')}
              </Button>
            ) : null}
            {selectedTargets.length > 0 ? (
              <Button
                size="xs"
                variant="ghost"
                disabled={busy !== null}
                onClick={() => onSelectedTargetsChange([])}
              >
                {t('settings.nexhub.clearTargets', 'Clear')}
              </Button>
            ) : null}
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {(detectedTargets.length > 0 ? detectedTargets : availableTargets).map(renderTargetChip)}
        </div>

        {detectedTargets.length > 0 && otherTargets.length > 0 ? (
          <div className="pt-1">
            <button
              type="button"
              className="cursor-pointer text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
              onClick={() => setShowOtherTargets((prev) => !prev)}
            >
              {showOtherTargets
                ? t('settings.nexhub.hideOtherPlatforms', 'Hide undetected platforms')
                : t(
                    'settings.nexhub.showOtherPlatforms',
                    'Show {{count}} other platforms not detected locally',
                    { count: otherTargets.length }
                  )}
            </button>
            {showOtherTargets ? (
              <div className="mt-2 flex flex-wrap gap-2">{otherTargets.map(renderTargetChip)}</div>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="space-y-3 border-t border-border py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {ALL_ASSET_KINDS.map((kind) => {
              const checked = selectedKindSet.has(kind)
              return (
                <button
                  key={kind}
                  type="button"
                  disabled={busy !== null}
                  onClick={() => toggleKind(kind)}
                  className={cn(
                    'inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition-colors',
                    checked
                      ? 'border-primary bg-primary/12 text-foreground'
                      : 'border-border bg-transparent text-muted-foreground hover:text-foreground'
                  )}
                >
                  <span
                    className={cn(
                      'inline-flex size-3.5 items-center justify-center rounded-sm border',
                      checked
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border'
                    )}
                  >
                    {checked ? <Check className="size-2.5" strokeWidth={3} /> : null}
                  </span>
                  <span>{kindLabel(kind)}</span>
                </button>
              )
            })}
          </div>

          <Button size="sm" disabled={!canSync} onClick={onDeployAssets}>
            {busy === 'deploy-assets'
              ? t('settings.nexhub.syncingAssets', 'Syncing...')
              : selectedTargets.length > 0
                ? t('settings.nexhub.syncToSelectedPlatforms', 'Sync to {{count}} platform(s)', {
                    count: selectedTargets.length
                  })
                : t('settings.nexhub.selectPlatformToSync', 'Select platforms to sync')}
          </Button>
        </div>

        {deployOutcome ? (
          <div className="rounded-md border border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
            {t(
              'settings.nexhub.deploySummary',
              'Targets: {{targets}} · Skills: {{skills}} · Rules: {{rules}} · Agents: {{agents}} · MCP targets: {{mcp}} · Errors: {{errors}}',
              {
                targets: deployOutcome.targets.join(', '),
                skills: deployOutcome.skills.installed.length,
                rules: deployOutcome.rules.deployed.length,
                agents: deployOutcome.agents.deployed.length,
                mcp: deployOutcome.mcp.length,
                errors: deployOutcome.errors.length
              }
            )}
          </div>
        ) : null}
      </div>

      <NexHubCustomSkillsDrawer
        configured={configured}
        selectedTargetCount={selectedTargets.length}
        skillFilter={skillFilter}
        catalog={catalog}
        installed={installed}
        busy={busy}
        onSkillFilterChange={onSkillFilterChange}
        onInstallSkill={onInstallSkill}
        onRemoveSkill={onRemoveSkill}
      />
    </SettingsGroup>
  )
}
