import { mkdir, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type {
  NexHubAssetKind,
  NexHubAssetPlatform,
  NexHubDeployAssetsInput,
  NexHubDeployAssetsOutcome,
  NexHubDeployment,
  NexHubInstallSkillInput,
  NexHubInstallSkillOutcome,
  NexHubMcpServerConfig,
  NexHubMcpTargetOutcome,
  NexHubRemoveSkillInput,
  NexHubRemoveSkillOutcome,
  NexHubSkillItem
} from '../../shared/nexhub/nexhub-types'
import { extractSkillArchiveEntries, sha256Hex, writeEntriesAtomically } from './nexhub-archive'
import type { NexHubCatalog } from './nexhub-catalog'
import type { NexHubConfigStore } from './nexhub-config-store'
import { deployMcpToTarget } from './nexhub-mcp-deploy'
import {
  detectAvailableTargets,
  getTargetAssetPlatform,
  parseTargetList,
  resolveSkillDirectoryName,
  resolveTargetAgentsDir,
  resolveTargetRulesDir,
  resolveTargetSkillsDir
} from './nexhub-targets'

export class NexHubSkills {
  private readonly homeDir: string
  private readonly catalog: NexHubCatalog
  private readonly configStore: NexHubConfigStore
  private readonly readMcpServers: () => Promise<Readonly<Record<string, NexHubMcpServerConfig>>>

  constructor(options: {
    readonly homeDir?: string
    readonly catalog: NexHubCatalog
    readonly configStore: NexHubConfigStore
    readonly readMcpServers?: () => Promise<Readonly<Record<string, NexHubMcpServerConfig>>>
  }) {
    this.homeDir = options.homeDir ?? homedir()
    this.catalog = options.catalog
    this.configStore = options.configStore
    this.readMcpServers = options.readMcpServers ?? (async () => ({}))
  }

  async resolveTargets(requested?: readonly string[]): Promise<string[]> {
    const parsedRequested = parseTargetList(requested)
    if (parsedRequested.length > 0) {
      return parsedRequested
    }
    const stored = await this.configStore.get()
    if (stored && stored.defaultTargets.length > 0) {
      return [...stored.defaultTargets]
    }
    const detected = await detectAvailableTargets(this.homeDir)
    return detected.length > 0 ? detected : ['claude']
  }

  private async findCatalogSkill(idOrName: string): Promise<NexHubSkillItem> {
    const cat = await this.catalog.catalog()
    const all = [...cat.official, ...cat.custom]
    const found =
      all.find((item) => item.id === idOrName) ?? all.find((item) => item.name === idOrName)
    if (!found) {
      throw new Error(`Skill "${idOrName}" was not found in NexHub catalog.`)
    }
    return found
  }

  async installSkill(input: NexHubInstallSkillInput): Promise<NexHubInstallSkillOutcome> {
    const item = await this.findCatalogSkill(input.skill)
    const targets = await this.resolveTargets(input.targets)
    const dirName = resolveSkillDirectoryName(item.id, item.name)
    const deployedPaths: Record<string, string> = {}

    if (input.dryRun) {
      for (const target of targets) {
        deployedPaths[target] = join(resolveTargetSkillsDir(this.homeDir, target), dirName)
      }
      return {
        action: 'install',
        skill: item.id,
        version: item.version,
        targets,
        dryRun: true,
        deployedPaths,
        deployment: null
      }
    }

    const payload =
      item.source === 'custom'
        ? await this.catalog.downloadCustomSkill(item.id)
        : await this.catalog.downloadOfficialSkill(item.id)
    const entries = await extractSkillArchiveEntries(payload.bytes, {
      fallbackFileName: payload.fileName,
      expectedSha256: item.sha256
    })

    for (const target of targets) {
      const destDir = join(resolveTargetSkillsDir(this.homeDir, target), dirName)
      await writeEntriesAtomically(destDir, entries)
      deployedPaths[target] = destDir
    }

    const deployment: NexHubDeployment = await this.catalog.recordInstalled({
      id: item.id,
      name: item.name,
      version: item.version,
      source: item.source,
      installedAt: new Date().toISOString(),
      targets,
      targetPaths: deployedPaths,
      sha256: sha256Hex(payload.bytes)
    })

    return {
      action: 'install',
      skill: item.id,
      version: item.version,
      targets,
      dryRun: false,
      deployedPaths,
      deployment
    }
  }

  async removeSkill(input: NexHubRemoveSkillInput): Promise<NexHubRemoveSkillOutcome> {
    const existing = await this.catalog.getInstalled(input.skill)
    const requestedTargets = parseTargetList(input.targets)
    const targets =
      requestedTargets.length > 0
        ? requestedTargets
        : existing
          ? [...existing.targets]
          : await this.resolveTargets()

    const dirName = resolveSkillDirectoryName(existing?.id ?? input.skill, existing?.name)
    const removedPaths: string[] = []

    for (const target of targets) {
      const destPath =
        existing?.targetPaths[target] ?? join(resolveTargetSkillsDir(this.homeDir, target), dirName)
      if (!input.dryRun) {
        await rm(destPath, { recursive: true, force: true })
      }
      removedPaths.push(destPath)
    }

    if (!input.dryRun && existing) {
      await this.catalog.removeInstalled(existing.id, targets)
    }

    return {
      action: 'remove',
      skill: existing?.id ?? input.skill,
      targets,
      dryRun: input.dryRun === true,
      removedPaths
    }
  }

  private async deployPlatformAssets(input: {
    readonly kind: 'rules' | 'agents'
    readonly targets: readonly string[]
    readonly dryRun: boolean
    readonly errors: string[]
  }): Promise<{ readonly deployed: string[]; readonly skipped: string[] }> {
    const resolveDir = input.kind === 'rules' ? resolveTargetRulesDir : resolveTargetAgentsDir
    const byPlatform = new Map<NexHubAssetPlatform, string[]>()
    const deployed: string[] = []
    const skipped: string[] = []
    for (const target of input.targets) {
      if (!resolveDir(this.homeDir, target)) {
        skipped.push(target)
        continue
      }
      const platform = getTargetAssetPlatform(target)
      byPlatform.set(platform, [...(byPlatform.get(platform) ?? []), target])
    }
    for (const [platform, platformTargets] of byPlatform) {
      try {
        const list =
          input.kind === 'rules'
            ? await this.catalog.officialRules(platform)
            : await this.catalog.officialAgents(platform)
        for (const item of list.filter((entry) => entry.enabled)) {
          try {
            const dirName = resolveSkillDirectoryName(item.id, item.name)
            if (!input.dryRun) {
              const payload =
                input.kind === 'rules'
                  ? await this.catalog.downloadOfficialRule(platform, item.id)
                  : await this.catalog.downloadOfficialAgent(platform, item.id)
              const entries = await extractSkillArchiveEntries(payload.bytes, {
                fallbackFileName: item.fileName || payload.fileName
              })
              for (const target of platformTargets) {
                const baseDir = resolveDir(this.homeDir, target)
                if (!baseDir) {
                  continue
                }
                if (entries.length === 1 && item.id.startsWith('file-')) {
                  await mkdir(baseDir, { recursive: true })
                  await writeFile(join(baseDir, entries[0]!.relativePath), entries[0]!.content)
                } else {
                  await writeEntriesAtomically(join(baseDir, dirName), entries)
                }
              }
            }
            deployed.push(`${platform}:${item.name}`)
          } catch (error) {
            input.errors.push(
              `${input.kind} ${item.name}: ${error instanceof Error ? error.message : String(error)}`
            )
          }
        }
      } catch (error) {
        input.errors.push(
          `${input.kind}(${platform}): ${error instanceof Error ? error.message : String(error)}`
        )
      }
    }
    return { deployed, skipped }
  }

  async deployAssets(input: NexHubDeployAssetsInput): Promise<NexHubDeployAssetsOutcome> {
    const kinds: readonly NexHubAssetKind[] = input.kinds.length > 0 ? input.kinds : ['skills']
    const targets = await this.resolveTargets(input.targets)
    const dryRun = input.dryRun === true
    const errors: string[] = []

    const skillsInstalled: string[] = []
    const skillsSkipped: string[] = []
    const mcpOutcomes: NexHubMcpTargetOutcome[] = []

    if (kinds.includes('skills')) {
      try {
        const cat = await this.catalog.catalog()
        for (const item of cat.official) {
          try {
            await this.installSkill({ skill: item.id, targets, dryRun })
            skillsInstalled.push(item.name)
          } catch (error) {
            errors.push(
              `skill ${item.name}: ${error instanceof Error ? error.message : String(error)}`
            )
          }
        }
      } catch (error) {
        errors.push(`skills catalog: ${error instanceof Error ? error.message : String(error)}`)
      }
    }

    const rulesRes = kinds.includes('rules')
      ? await this.deployPlatformAssets({ kind: 'rules', targets, dryRun, errors })
      : { deployed: [], skipped: [] }
    const agentsRes = kinds.includes('agents')
      ? await this.deployPlatformAssets({ kind: 'agents', targets, dryRun, errors })
      : { deployed: [], skipped: [] }
    const rulesDeployed = rulesRes.deployed
    const rulesSkipped = rulesRes.skipped
    const agentsDeployed = agentsRes.deployed
    const agentsSkipped = agentsRes.skipped

    if (kinds.includes('mcp')) {
      const servers = await this.readMcpServers()
      for (const target of targets) {
        try {
          const outcome = await deployMcpToTarget({
            home: this.homeDir,
            target,
            servers,
            dryRun
          })
          mcpOutcomes.push(outcome)
        } catch (error) {
          errors.push(`mcp(${target}): ${error instanceof Error ? error.message : String(error)}`)
        }
      }
    }

    return {
      action: 'deploy-assets',
      kinds: [...kinds],
      targets,
      dryRun,
      skills: { installed: skillsInstalled, skipped: skillsSkipped },
      rules: { deployed: rulesDeployed, skipped: rulesSkipped },
      agents: { deployed: agentsDeployed, skipped: agentsSkipped },
      mcp: mcpOutcomes,
      errors
    }
  }
}
