import { access, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { parse as parseJsonc } from 'jsonc-parser'
import { parse as parseToml, stringify as stringifyToml } from 'smol-toml'
import type {
  NexHubMcpServerConfig,
  NexHubMcpTargetOutcome,
  NexHubMcpVariable
} from '../../shared/nexhub/nexhub-types'
import { resolveTargetMcpSpec } from './nexhub-targets'

const MANAGED_MARKER = '__nex_managed__'

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function materializeVariables(
  vars: readonly NexHubMcpVariable[]
): Record<string, string> | undefined {
  const out: Record<string, string> = {}
  let count = 0
  for (const item of vars) {
    if (item.valueRedacted === true && item.value === '') {
      continue
    }
    out[item.name] = item.value
    count++
  }
  return count > 0 ? out : undefined
}

function toJsonMcpEntry(
  config: NexHubMcpServerConfig,
  withMarker: boolean
): Record<string, unknown> {
  const marker = withMarker ? { [MANAGED_MARKER]: true } : {}
  if (config.transport.type === 'stdio') {
    const env = materializeVariables(config.transport.env)
    return {
      command: config.transport.command,
      ...(config.transport.args.length > 0 ? { args: [...config.transport.args] } : {}),
      ...(env ? { env } : {}),
      ...marker
    }
  }
  const headers = materializeVariables(config.transport.headers)
  return {
    url: config.transport.url,
    ...(headers ? { headers } : {}),
    ...marker
  }
}

function toOpenCodeMcpEntry(config: NexHubMcpServerConfig): Record<string, unknown> {
  if (config.transport.type === 'stdio') {
    const environment = materializeVariables(config.transport.env)
    return {
      type: 'local',
      command: [config.transport.command, ...config.transport.args],
      ...(environment ? { environment } : {}),
      enabled: true,
      [MANAGED_MARKER]: true
    }
  }
  const headers = materializeVariables(config.transport.headers)
  return {
    type: 'remote',
    url: config.transport.url,
    ...(headers ? { headers } : {}),
    enabled: true,
    [MANAGED_MARKER]: true
  }
}

function toCodexTomlEntry(config: NexHubMcpServerConfig): Record<string, unknown> {
  if (config.transport.type === 'stdio') {
    const env = materializeVariables(config.transport.env)
    return {
      command: config.transport.command,
      ...(config.transport.args.length > 0 ? { args: [...config.transport.args] } : {}),
      ...(env ? { env } : {})
    }
  }
  const headers = materializeVariables(config.transport.headers)
  return {
    url: config.transport.url,
    ...(headers ? { http_headers: headers } : {})
  }
}

async function readFileOrEmpty(filePath: string): Promise<string> {
  try {
    return await readFile(filePath, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return ''
    }
    throw new Error(`Cannot read ${filePath}: ${String(error)}`)
  }
}

async function readJsonObjectOrEmpty(filePath: string): Promise<Record<string, unknown>> {
  const raw = await readFileOrEmpty(filePath)
  if (!raw.trim()) {
    return {}
  }
  const parsed: unknown = parseJsonc(raw)
  if (!isPlainObject(parsed)) {
    throw new Error(`Existing MCP config at ${filePath} is not a JSON object.`)
  }
  return { ...parsed }
}

async function readSidecarManaged(sidecarPath: string): Promise<Set<string>> {
  const raw = await readFileOrEmpty(sidecarPath).catch(() => '')
  if (!raw.trim()) {
    return new Set()
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (isPlainObject(parsed) && Array.isArray(parsed.managed)) {
      return new Set(parsed.managed.filter((item): item is string => typeof item === 'string'))
    }
  } catch {
    return new Set()
  }
  return new Set()
}

async function writeSidecarManaged(sidecarPath: string, names: readonly string[]): Promise<void> {
  await mkdir(dirname(sidecarPath), { recursive: true })
  const payload = JSON.stringify({ managed: [...names].sort() }, null, 2)
  await writeFile(sidecarPath, `${payload}\n`, 'utf8')
}

async function resolveCodebuddyMcpPath(home: string): Promise<string> {
  const candidates = [
    join(home, '.codebuddy', '.mcp.json'),
    join(home, '.codebuddy', 'mcp.json'),
    join(home, '.codebuddy', '.codebuddy.json')
  ]
  for (const candidate of candidates) {
    try {
      await access(candidate)
      return candidate
    } catch {
      continue
    }
  }
  return candidates[0]!
}

export async function deployMcpToTarget(input: {
  readonly home: string
  readonly target: string
  readonly servers: Readonly<Record<string, NexHubMcpServerConfig>>
  readonly dryRun?: boolean
}): Promise<NexHubMcpTargetOutcome> {
  const { home, target, servers } = input
  const dryRun = input.dryRun === true
  const spec = resolveTargetMcpSpec(target)
  if (!spec) {
    return {
      target,
      configPath: '',
      written: [],
      removed: [],
      skippedReason: `Target ${target} does not declare a user-level MCP configuration file.`
    }
  }

  const enabledEntries = Object.entries(servers)
    .filter(([, cfg]) => cfg.enabled !== false)
    .sort(([left], [right]) => left.localeCompare(right))
  const enabledNames = new Set(enabledEntries.map(([name]) => name))

  const configPath =
    spec.format === 'codebuddy' ? await resolveCodebuddyMcpPath(home) : join(home, ...spec.file)

  if (spec.format === 'toml') {
    const sidecarPath = join(home, ...(spec.sidecar ?? ['.codex', 'mcp_config.nex.json']))
    const prevManaged = await readSidecarManaged(sidecarPath)
    const rawToml = await readFileOrEmpty(configPath)
    const parsed = rawToml.trim() ? (parseToml(rawToml) as Record<string, unknown>) : {}
    const existingMcp = isPlainObject(parsed.mcp_servers) ? { ...parsed.mcp_servers } : {}
    const written: string[] = []
    const removed: string[] = []
    const nextManaged = new Set<string>()

    for (const prevName of prevManaged) {
      if (!enabledNames.has(prevName) && prevName in existingMcp) {
        delete existingMcp[prevName]
        removed.push(prevName)
      }
    }
    for (const [name, config] of enabledEntries) {
      existingMcp[name] = toCodexTomlEntry(config)
      written.push(name)
      nextManaged.add(name)
    }

    if (!dryRun) {
      parsed.mcp_servers = existingMcp
      await mkdir(dirname(configPath), { recursive: true })
      await writeFile(configPath, `${stringifyToml(parsed)}\n`, 'utf8')
      await writeSidecarManaged(sidecarPath, [...nextManaged])
    }
    return { target, configPath, written, removed }
  }

  const rootObj = await readJsonObjectOrEmpty(configPath)
  const containerKey = spec.format === 'opencode' ? 'mcp' : 'mcpServers'
  const existingMap = isPlainObject(rootObj[containerKey])
    ? { ...(rootObj[containerKey] as Record<string, unknown>) }
    : {}

  const useSidecar = spec.format === 'antigravity'
  const sidecarPath = useSidecar
    ? join(home, ...(spec.sidecar ?? ['.gemini', 'config', 'mcp_config.nex.json']))
    : null
  const prevManaged = sidecarPath
    ? await readSidecarManaged(sidecarPath)
    : new Set(
        Object.entries(existingMap)
          .filter(([, entry]) => isPlainObject(entry) && entry[MANAGED_MARKER] === true)
          .map(([name]) => name)
      )

  const written: string[] = []
  const removed: string[] = []
  const nextManaged = new Set<string>()

  for (const prevName of prevManaged) {
    if (!enabledNames.has(prevName) && prevName in existingMap) {
      delete existingMap[prevName]
      removed.push(prevName)
    }
  }
  for (const [name, config] of enabledEntries) {
    existingMap[name] =
      spec.format === 'opencode' ? toOpenCodeMcpEntry(config) : toJsonMcpEntry(config, !useSidecar)
    written.push(name)
    nextManaged.add(name)
  }

  if (!dryRun) {
    rootObj[containerKey] = existingMap
    await mkdir(dirname(configPath), { recursive: true })
    await writeFile(configPath, `${JSON.stringify(rootObj, null, 2)}\n`, 'utf8')
    if (sidecarPath) {
      await writeSidecarManaged(sidecarPath, [...nextManaged])
    }
  }
  return { target, configPath, written, removed }
}

export async function upsertSingleMcpServerToTarget(input: {
  readonly home: string
  readonly target: string
  readonly name: string
  readonly server: NexHubMcpServerConfig | null
}): Promise<{ readonly target: string; readonly configPath: string }> {
  const { home, target, name, server } = input
  const spec = resolveTargetMcpSpec(target)
  if (!spec) {
    throw new Error(`Target ${target} does not declare a user-level MCP configuration file.`)
  }
  const configPath =
    spec.format === 'codebuddy' ? await resolveCodebuddyMcpPath(home) : join(home, ...spec.file)

  if (spec.format === 'toml') {
    const rawToml = await readFileOrEmpty(configPath)
    const parsed = rawToml.trim() ? (parseToml(rawToml) as Record<string, unknown>) : {}
    const existingMcp = isPlainObject(parsed.mcp_servers) ? { ...parsed.mcp_servers } : {}
    if (server) {
      existingMcp[name] = toCodexTomlEntry(server)
    } else {
      delete existingMcp[name]
    }
    parsed.mcp_servers = existingMcp
    await mkdir(dirname(configPath), { recursive: true })
    await writeFile(configPath, `${stringifyToml(parsed)}\n`, 'utf8')
    return { target, configPath }
  }

  const rootObj = await readJsonObjectOrEmpty(configPath)
  const containerKey = spec.format === 'opencode' ? 'mcp' : 'mcpServers'
  const existingMap = isPlainObject(rootObj[containerKey])
    ? { ...(rootObj[containerKey] as Record<string, unknown>) }
    : {}
  const useSidecar = spec.format === 'antigravity'

  if (server) {
    existingMap[name] =
      spec.format === 'opencode' ? toOpenCodeMcpEntry(server) : toJsonMcpEntry(server, !useSidecar)
  } else {
    delete existingMap[name]
  }
  rootObj[containerKey] = existingMap
  await mkdir(dirname(configPath), { recursive: true })
  await writeFile(configPath, `${JSON.stringify(rootObj, null, 2)}\n`, 'utf8')
  return { target, configPath }
}
