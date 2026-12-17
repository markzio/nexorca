import { createHash } from 'node:crypto'
import { access } from 'node:fs/promises'
import { join } from 'node:path'
import type { NexHubAssetPlatform, NexHubMcpFormat } from '../../shared/nexhub/nexhub-types'

export type NexHubTargetMcpSpec = {
  readonly file: readonly string[]
  readonly format: NexHubMcpFormat
  readonly sidecar?: readonly string[]
}

export type NexHubTargetDefinition = {
  readonly id: string
  readonly label: string
  readonly assetPlatform: NexHubAssetPlatform
  readonly detectDirs: readonly (readonly string[])[]
  readonly skillsDir: readonly string[]
  readonly rulesDir?: readonly string[]
  readonly agentsDir?: readonly string[]
  readonly mcp?: NexHubTargetMcpSpec
}

export const NEXHUB_TARGET_DEFINITIONS: readonly NexHubTargetDefinition[] = [
  {
    id: 'claude',
    label: 'Claude Code',
    assetPlatform: 'claude',
    detectDirs: [['.claude']],
    skillsDir: ['.claude', 'skills'],
    rulesDir: ['.claude', 'rules'],
    agentsDir: ['.claude', 'agents'],
    mcp: { file: ['.claude.json'], format: 'json' }
  },
  {
    id: 'codex',
    label: 'Codex',
    assetPlatform: 'codex',
    detectDirs: [['.codex']],
    skillsDir: ['.codex', 'skills'],
    rulesDir: ['.codex', 'rules'],
    agentsDir: ['.codex', 'agents'],
    mcp: {
      file: ['.codex', 'config.toml'],
      format: 'toml',
      sidecar: ['.codex', 'mcp_config.nex.json']
    }
  },
  {
    id: 'cursor',
    label: 'Cursor',
    assetPlatform: 'cursor',
    detectDirs: [['.cursor']],
    skillsDir: ['.cursor', 'skills'],
    rulesDir: ['.cursor', 'rules'],
    agentsDir: ['.cursor', 'agents'],
    mcp: { file: ['.cursor', 'mcp.json'], format: 'json' }
  },
  {
    id: 'opencode',
    label: 'OpenCode',
    assetPlatform: 'claude',
    detectDirs: [['.config', 'opencode']],
    skillsDir: ['.config', 'opencode', 'skills'],
    agentsDir: ['.config', 'opencode', 'agents'],
    mcp: { file: ['.config', 'opencode', 'opencode.json'], format: 'opencode' }
  },
  {
    id: 'trae-cn',
    label: 'Trae CN',
    assetPlatform: 'claude',
    detectDirs: [['.trae-cn']],
    skillsDir: ['.trae-cn', 'skills'],
    rulesDir: ['.trae-cn', 'rules'],
    agentsDir: ['.trae-cn', 'agents'],
    mcp: { file: ['.trae-cn', 'User', 'mcp.json'], format: 'json' }
  },
  {
    id: 'antigravity',
    label: 'Antigravity',
    assetPlatform: 'claude',
    detectDirs: [
      ['.gemini', 'config'],
      ['.gemini', 'antigravity']
    ],
    skillsDir: ['.gemini', 'config', 'plugins', 'nex', 'skills'],
    rulesDir: ['.gemini', 'config', 'plugins', 'nex', 'rules'],
    agentsDir: ['.gemini', 'config', 'plugins', 'nex', 'agents'],
    mcp: {
      file: ['.gemini', 'config', 'mcp_config.json'],
      format: 'antigravity',
      sidecar: ['.gemini', 'config', 'mcp_config.nex.json']
    }
  },
  {
    id: 'qoder',
    label: 'Qoder',
    assetPlatform: 'claude',
    detectDirs: [['.qoder']],
    skillsDir: ['.qoder', 'skills'],
    agentsDir: ['.qoder', 'agents'],
    mcp: { file: ['.qoder', 'settings.json'], format: 'json' }
  },
  {
    id: 'qoder-cn',
    label: 'Qoder CN',
    assetPlatform: 'claude',
    detectDirs: [['.qoder-cn']],
    skillsDir: ['.qoder-cn', 'skills'],
    agentsDir: ['.qoder-cn', 'agents'],
    mcp: { file: ['.qoder-cn', 'settings.json'], format: 'json' }
  },
  {
    id: 'workbuddy',
    label: 'WorkBuddy',
    assetPlatform: 'claude',
    detectDirs: [['.workbuddy']],
    skillsDir: ['.workbuddy', 'skills'],
    rulesDir: ['.workbuddy', 'rules'],
    agentsDir: ['.workbuddy', 'agents'],
    mcp: { file: ['.workbuddy', 'mcp.json'], format: 'json' }
  },
  {
    id: 'workbuddy-ai',
    label: 'WorkBuddy AI',
    assetPlatform: 'claude',
    detectDirs: [['.workbuddy-ai']],
    skillsDir: ['.workbuddy-ai', 'skills'],
    rulesDir: ['.workbuddy-ai', 'rules'],
    agentsDir: ['.workbuddy-ai', 'agents'],
    mcp: { file: ['.workbuddy-ai', 'mcp.json'], format: 'json' }
  },
  {
    id: 'codebuddy',
    label: 'CodeBuddy',
    assetPlatform: 'claude',
    detectDirs: [['.codebuddy']],
    skillsDir: ['.codebuddy', 'skills'],
    rulesDir: ['.codebuddy', 'rules'],
    agentsDir: ['.codebuddy', 'agents'],
    mcp: { file: ['.codebuddy', '.mcp.json'], format: 'codebuddy' }
  },
  {
    id: 'dsh',
    label: 'DSH',
    assetPlatform: 'claude',
    detectDirs: [['.dsh']],
    skillsDir: ['.dsh', 'skills']
  },
  {
    id: 'agents',
    label: 'Shared (.agents)',
    assetPlatform: 'claude',
    detectDirs: [['.agents']],
    skillsDir: ['.agents', 'skills']
  }
]

const TARGET_BY_ID = new Map(NEXHUB_TARGET_DEFINITIONS.map((def) => [def.id, def]))

export function getTargetDefinition(target: string): NexHubTargetDefinition | undefined {
  return TARGET_BY_ID.get(target.trim().toLowerCase())
}

export function parseTargetList(raw: string | readonly string[] | undefined): string[] {
  const parts = raw === undefined ? [] : typeof raw === 'string' ? raw.split(',') : [...raw]
  const seen = new Set<string>()
  const out: string[] = []
  for (const part of parts) {
    const normalized = part.trim().toLowerCase()
    if (!normalized || !TARGET_BY_ID.has(normalized) || seen.has(normalized)) {
      continue
    }
    seen.add(normalized)
    out.push(normalized)
  }
  return out
}

export function resolveTargetSkillsDir(home: string, target: string): string {
  const def = getTargetDefinition(target)
  if (!def) {
    throw new Error(`Unsupported NexHub skill target: ${target}`)
  }
  return join(home, ...def.skillsDir)
}

export function resolveTargetRulesDir(home: string, target: string): string | null {
  const def = getTargetDefinition(target)
  return def?.rulesDir ? join(home, ...def.rulesDir) : null
}

export function resolveTargetAgentsDir(home: string, target: string): string | null {
  const def = getTargetDefinition(target)
  return def?.agentsDir ? join(home, ...def.agentsDir) : null
}

export function resolveTargetMcpSpec(target: string): NexHubTargetMcpSpec | null {
  return getTargetDefinition(target)?.mcp ?? null
}

export function getTargetAssetPlatform(target: string): NexHubAssetPlatform {
  return getTargetDefinition(target)?.assetPlatform ?? 'claude'
}

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath)
    return true
  } catch {
    return false
  }
}

export async function detectAvailableTargets(home: string): Promise<string[]> {
  const detected: string[] = []
  for (const def of NEXHUB_TARGET_DEFINITIONS) {
    let present = false
    for (const segments of def.detectDirs) {
      if (await pathExists(join(home, ...segments))) {
        present = true
        break
      }
    }
    if (present) {
      detected.push(def.id)
    }
  }
  return detected
}

export function resolveSkillDirectoryName(skillId: string, skillName?: string): string {
  const candidate =
    skillName?.trim() ||
    skillId
      .trim()
      .replace(/^(?:dir-|file-)/i, '')
      .replace(/^[^:]+:/, '')
  const withoutControlChars = [...candidate]
    .map((ch) => (ch.charCodeAt(0) < 32 ? '-' : ch))
    .join('')
  const cleaned = withoutControlChars
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/^\.+|\.+$/g, '')
    .replace(/^-+|-+$/g, '')
    .trim()
  if (cleaned.length > 0 && cleaned !== '.' && cleaned !== '..') {
    return cleaned.slice(0, 96)
  }
  const digest = createHash('sha1').update(skillId).digest('hex').slice(0, 10)
  return `skill-${digest}`
}

export function buildProjectSlug(workspacePath: string): string {
  const low = workspacePath.toLowerCase().replaceAll('\\', '/')
  const segments: string[] = []
  for (const segment of low.split('/')) {
    if (!segment.trim()) {
      continue
    }
    let cleaned = segment.replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '')
    if (!cleaned) {
      const digest = createHash('sha1').update(segment, 'utf8').digest('hex').slice(0, 6)
      cleaned = `x-${digest}`
    }
    segments.push(cleaned)
  }
  const slug = segments.join('/')
  return slug.length > 0 ? slug.slice(-80) : 'default'
}
