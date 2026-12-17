import { access, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parse as parseJsonc } from 'jsonc-parser'
import { parse as parseToml } from 'smol-toml'
import type {
  NexHubCheckItem,
  NexHubDeployment,
  NexHubHeartbeatStatus,
  NexHubModelServicePublicConfig,
  NexHubPublicConfig,
  NexHubSelfCheckReport,
  NexHubSshListState
} from '../../shared/nexhub/nexhub-types'
import { getTargetDefinition, resolveTargetMcpSpec } from './nexhub-targets'

async function exists(filePath: string): Promise<boolean> {
  try {
    await access(filePath)
    return true
  } catch {
    return false
  }
}

export async function runNexHubSelfCheck(input: {
  readonly homeDir: string
  readonly config: NexHubPublicConfig
  readonly installedSkills: readonly NexHubDeployment[]
  readonly detectedTargets: readonly string[]
  readonly heartbeat: NexHubHeartbeatStatus
  readonly modelService: NexHubModelServicePublicConfig
  readonly sshState: NexHubSshListState
}): Promise<NexHubSelfCheckReport> {
  const checks: NexHubCheckItem[] = []

  // 1. NexHub connection
  if (!input.config.configured) {
    checks.push({
      id: 'nexhub-connection',
      category: 'connection',
      label: 'NexHub connection',
      status: 'warn',
      detail: 'Not configured yet. Configure Server URL and API key in Overview.'
    })
  } else {
    checks.push({
      id: 'nexhub-connection',
      category: 'connection',
      label: 'NexHub connection',
      status: 'ok',
      detail: `Configured (${input.config.serverUrl ?? ''}, channel: ${input.config.channel}).`
    })
  }

  // 2. Installed skills receipts vs files on disk
  if (input.installedSkills.length === 0) {
    checks.push({
      id: 'skills-empty',
      category: 'skills',
      label: 'Deployed skills',
      status: 'ok',
      detail: 'No locally tracked NexHub skill deployments yet.'
    })
  } else {
    let missingPaths = 0
    let firstMissing: string | undefined
    for (const skill of input.installedSkills) {
      for (const deployedPath of Object.values(skill.targetPaths)) {
        if (!(await exists(deployedPath))) {
          missingPaths++
          firstMissing ??= deployedPath
        }
      }
    }
    checks.push({
      id: 'skills-integrity',
      category: 'skills',
      label: 'Deployed skills integrity',
      status: missingPaths > 0 ? 'warn' : 'ok',
      detail:
        missingPaths > 0
          ? `${missingPaths} deployed skill path(s) missing on disk across ${input.installedSkills.length} recorded skill(s).`
          : `All ${input.installedSkills.length} recorded skill deployment(s) verified on disk.`,
      ...(firstMissing ? { path: firstMissing } : {})
    })
  }

  // 3. Target MCP configuration syntax checks
  const targetIds = new Set<string>([
    ...input.detectedTargets,
    ...input.config.defaultTargets
  ])
  for (const targetId of [...targetIds].sort()) {
    const spec = resolveTargetMcpSpec(targetId)
    const def = getTargetDefinition(targetId)
    if (!spec || !def) {
      continue
    }
    const mcpPath = join(input.homeDir, ...spec.file)
    if (!(await exists(mcpPath))) {
      continue
    }
    try {
      const raw = await readFile(mcpPath, 'utf8')
      if (raw.trim()) {
        if (spec.format === 'toml') {
          parseToml(raw)
        } else {
          const parsed: unknown = parseJsonc(raw)
          if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
            throw new Error('Root is not a JSON object')
          }
        }
      }
      checks.push({
        id: `mcp-${targetId}`,
        category: 'mcp',
        label: `${def.label} MCP config`,
        status: 'ok',
        detail: 'Valid syntax and readable.',
        path: mcpPath
      })
    } catch (error) {
      checks.push({
        id: `mcp-${targetId}`,
        category: 'mcp',
        label: `${def.label} MCP config`,
        status: 'error',
        detail: `Invalid MCP config syntax: ${error instanceof Error ? error.message : String(error)}`,
        path: mcpPath
      })
    }
  }

  // 4. Environment health heartbeat
  if (!input.config.configured) {
    checks.push({
      id: 'heartbeat',
      category: 'heartbeat',
      label: 'Environment heartbeat',
      status: 'warn',
      detail: 'Disabled until NexHub connection is configured.'
    })
  } else if (!input.heartbeat.enabled) {
    checks.push({
      id: 'heartbeat',
      category: 'heartbeat',
      label: 'Environment heartbeat',
      status: 'warn',
      detail: 'Disabled in Sync & Schedule settings.'
    })
  } else if (input.heartbeat.lastError) {
    checks.push({
      id: 'heartbeat',
      category: 'heartbeat',
      label: 'Environment heartbeat',
      status: 'error',
      detail: `Last heartbeat failed: ${input.heartbeat.lastError}`
    })
  } else if (input.heartbeat.lastSentAt) {
    checks.push({
      id: 'heartbeat',
      category: 'heartbeat',
      label: 'Environment heartbeat',
      status: 'ok',
      detail: `Last sent at ${input.heartbeat.lastSentAt} (HTTP ${input.heartbeat.lastHttpStatus ?? 200}).`
    })
  } else {
    checks.push({
      id: 'heartbeat',
      category: 'heartbeat',
      label: 'Environment heartbeat',
      status: 'ok',
      detail: `Enabled (every ${input.heartbeat.intervalSec}s), awaiting first report.`
    })
  }

  // 5. Model service
  checks.push({
    id: 'model-service',
    category: 'model',
    label: 'Model service',
    status: input.modelService.configured ? 'ok' : 'warn',
    detail: input.modelService.configured
      ? `${input.modelService.model} (${input.modelService.protocol}) configured.`
      : 'Not configured yet (optional).'
  })

  // 6. SSH-MCP config & profiles
  const missingKeyConns = input.sshState.connections.filter(
    (conn) => conn.keyPath && !conn.keyExists
  )
  if (missingKeyConns.length > 0) {
    checks.push({
      id: 'ssh-keys',
      category: 'ssh',
      label: 'SSH key references',
      status: 'error',
      detail: `${missingKeyConns.length} SSH connection(s) reference missing key files.`,
      path: missingKeyConns[0]?.keyPath ?? undefined
    })
  } else if (input.sshState.profiles.length > 0) {
    const configExists = await exists(input.sshState.configPath)
    checks.push({
      id: 'ssh-mcp-toml',
      category: 'ssh',
      label: 'ssh-mcp profiles',
      status: configExists ? 'ok' : 'warn',
      detail: configExists
        ? `${input.sshState.profiles.length} verified profile(s) active.`
        : 'Verified SSH connections exist, but ssh-mcp config.toml has not been written yet.',
      path: input.sshState.configPath
    })
  } else {
    checks.push({
      id: 'ssh-mcp-toml',
      category: 'ssh',
      label: 'ssh-mcp profiles',
      status: 'ok',
      detail:
        input.sshState.connections.length > 0
          ? `${input.sshState.connections.length} saved SSH connection(s), none verified for ssh-mcp yet.`
          : 'No SSH connections configured.'
    })
  }

  let ok = 0
  let warn = 0
  let error = 0
  for (const item of checks) {
    if (item.status === 'ok') {
      ok++
    } else if (item.status === 'warn') {
      warn++
    } else {
      error++
    }
  }

  return {
    checkedAt: new Date().toISOString(),
    summary: { ok, warn, error },
    checks
  }
}
