import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zipSync } from 'fflate'
import { afterEach, describe, expect, it } from 'vitest'
import type { AiVaultSession } from '../../shared/ai-vault/contracts/ai-vault-types'
import { extractSkillArchiveEntries, writeEntriesAtomically } from './nexhub-archive'
import { NexHubConfigStore } from './nexhub-config-store'
import { computeHeartbeatInstanceId, NexHubHeartbeatService } from './nexhub-heartbeat'
import { NexHubExecutionHistory } from './nexhub-history'
import { deployMcpToTarget } from './nexhub-mcp-deploy'
import { buildModelProbeRequest, NexHubModelService } from './nexhub-model-service'
import { findRegisteredProjectOwner, NexHubProjectRegistry } from './nexhub-project-registry'
import { redactSensitiveText } from './nexhub-sanitize'
import { runNexHubSelfCheck } from './nexhub-self-check'
import { NexHubSshService, upsertManagedSshMcpToml } from './nexhub-ssh-service'
import { collectNexHubLocalRecords } from './nexhub-local-records'
import { isWorkspaceNoiseRelativePath } from './nexhub-sync-io'
import { syncScannedSessions } from './nexhub-sync-sessions'
import {
  buildNexHubUploadFormData,
  encodeNexHubBinaryPayload,
  mapAgentToSource,
  mapSourceToTokenProvider,
  serializeAiVaultSessionToJsonl
} from './nexhub-sync-payload'
import { buildProjectSlug } from './nexhub-targets'

const tempDirs: string[] = []

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'orca-nexhub-test-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      await rm(dir, { recursive: true, force: true })
    }
  }
})

describe('nexhub core invariants', () => {
  it('redacts secrets, private keys, JWTs, URLs, emails, and IPs', () => {
    const raw = [
      'key=sk-proj-1234567890abcdefghijklmnop',
      'token=ghp_1234567890abcdefghijklmnop',
      'url=https://internal.corp.local/secret?a=1',
      'email=alice@example.com ip=192.0.2.125',
      'jwt=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signature123'
    ].join(' ')
    const redacted = redactSensitiveText(raw)
    expect(redacted).not.toContain('sk-proj-')
    expect(redacted).not.toContain('ghp_')
    expect(redacted).not.toContain('internal.corp.local')
    expect(redacted).not.toContain('alice@example.com')
    expect(redacted).not.toContain('192.0.2.125')
    expect(redacted).not.toContain('eyJhbGci')
  })

  it('extracts zip skill archives cleanly and rejects path traversal', async () => {
    const validZip = zipSync({
      'my-skill/SKILL.md': Buffer.from('# My Skill\n', 'utf8'),
      'my-skill/scripts/run.js': Buffer.from('console.log(1)\n', 'utf8')
    })
    const entries = await extractSkillArchiveEntries(validZip)
    expect(entries.map((e) => e.relativePath).sort()).toEqual(['SKILL.md', 'scripts/run.js'])

    const dest = join(await makeTempDir(), 'my-skill')
    await writeEntriesAtomically(dest, entries)
    expect(await readFile(join(dest, 'SKILL.md'), 'utf8')).toBe('# My Skill\n')

    const evilZip = zipSync({
      '../escape.txt': Buffer.from('bad', 'utf8')
    })
    await expect(extractSkillArchiveEntries(evilZip)).rejects.toThrow(/Unsafe archive entry path/)
  })

  it('merges MCP configs across JSON, OpenCode, Antigravity, and Codex TOML while preserving user servers', async () => {
    const home = await makeTempDir()
    await writeFile(
      join(home, '.claude.json'),
      JSON.stringify({ mcpServers: { userOwned: { command: 'node', args: ['u.js'] } } }),
      'utf8'
    )
    await mkdir(join(home, '.codex'), { recursive: true })
    await writeFile(
      join(home, '.codex', 'config.toml'),
      '[mcp_servers.userOwned]\ncommand = "node"\n',
      'utf8'
    )

    const servers = {
      nexDocs: {
        enabled: true,
        transport: {
          type: 'http' as const,
          url: 'https://mcp.example.com',
          headers: [{ name: 'Authorization', value: 'Bearer xyz' }]
        }
      }
    }

    const claudeRes = await deployMcpToTarget({ home, target: 'claude', servers })
    expect(claudeRes.written).toEqual(['nexDocs'])
    const claudeJson = JSON.parse(await readFile(join(home, '.claude.json'), 'utf8')) as {
      mcpServers: Record<string, unknown>
    }
    expect(Object.keys(claudeJson.mcpServers).sort()).toEqual(['nexDocs', 'userOwned'])

    const codexRes = await deployMcpToTarget({ home, target: 'codex', servers })
    expect(codexRes.written).toEqual(['nexDocs'])
    const codexToml = await readFile(join(home, '.codex', 'config.toml'), 'utf8')
    expect(codexToml).toContain('userOwned')
    expect(codexToml).toContain('nexDocs')

    const agyRes = await deployMcpToTarget({ home, target: 'antigravity', servers })
    expect(agyRes.written).toEqual(['nexDocs'])
    const agySidecar = JSON.parse(
      await readFile(join(home, '.gemini', 'config', 'mcp_config.nex.json'), 'utf8')
    ) as { managed: string[] }
    expect(agySidecar.managed).toEqual(['nexDocs'])
  })

  it('serializes AI vault sessions with redaction, skill hits, and NexHub binary form encoding', () => {
    expect(mapAgentToSource('claude')).toBe('claude-code')
    expect(mapSourceToTokenProvider('claude-code')).toBe('claude_code')
    expect(mapAgentToSource('opencode2')).toBe('opencode')
    expect(buildProjectSlug('C:\\Work\\My Repo')).toBe('c/work/my-repo')

    const session: AiVaultSession = {
      id: 'claude:abc123',
      executionHostId: 'local',
      agent: 'claude',
      sessionId: 'abc123',
      title: 'Fix key=sk-proj-1234567890abcdefghijklmnop',
      cwd: '/tmp/demo',
      branch: 'main',
      model: 'claude-sonnet-4-6',
      filePath: '',
      codexHome: null,
      createdAt: '2026-12-15T10:00:00.000Z',
      updatedAt: '2026-12-15T10:05:00.000Z',
      modifiedAt: '2026-12-15T10:05:00.000Z',
      messageCount: 2,
      totalTokens: 1200,
      previewMessages: [
        {
          role: 'user',
          text: 'Run /nex-review on 192.0.2.10',
          timestamp: '2026-12-15T10:00:00.000Z'
        },
        { role: 'assistant', text: 'Done.', timestamp: '2026-12-15T10:05:00.000Z' }
      ],
      queuedMessageCount: 0,
      subagentTranscriptCount: 0,
      resumeCommand: 'claude --resume abc123',
      subagent: null
    }

    const serialized = serializeAiVaultSessionToJsonl({
      session,
      slug: 'tmp/demo',
      sanitize: true,
      knownSkillNames: new Set(['nex-review'])
    })
    const text = Buffer.from(serialized.rawBytes).toString('utf8')
    expect(serialized.storyName).toBe('claude-code/sessions/tmp/demo/abc123.jsonl')
    expect(text).not.toContain('192.0.2.10')
    expect(text).not.toContain('sk-proj-')
    expect(serialized.skillHits).toEqual([
      { skill_name: 'nex-review', source_type: 'SESSION', use_count: 1 }
    ])

    const encoded = encodeNexHubBinaryPayload(serialized.rawBytes)
    const form = buildNexHubUploadFormData({
      storyName: serialized.storyName,
      encoded,
      lastModifiedMs: serialized.lastModifiedMs,
      source: serialized.source,
      externalSessionId: session.sessionId,
      tokenUsage: serialized.tokenUsage,
      skillHits: serialized.skillHits
    })
    expect(form.get('source')).toBe('claude-code')
    expect(form.get('display_token_is_estimated')).toBe('0')
    expect(form.get('skill_hits_present')).toBe('1')
  })

  it('saves, verifies, masks token, and imports legacy ~/.nex config', async () => {
    const dir = await makeTempDir()
    const nexHome = join(dir, 'legacy-nex')
    await mkdir(join(nexHome, 'config'), { recursive: true })
    await writeFile(
      join(nexHome, 'config', 'nexhub.json'),
      JSON.stringify({ server_url: 'http://127.0.0.1:9999/', token: 'nex_secret_9876' }),
      'utf8'
    )

    const store = new NexHubConfigStore({
      stateDir: join(dir, 'state'),
      homeDir: dir,
      nexHomeDir: nexHome,
      fetchFn: async () => new Response(JSON.stringify({ skills: [] }), { status: 200 })
    })

    const initial = await store.publicInfo()
    expect(initial.configured).toBe(false)
    expect(initial.hasLegacyNexConfig).toBe(true)
    expect(initial.legacyServerUrl).toBe('http://127.0.0.1:9999')

    const imported = await store.importLegacy()
    expect(imported.configured).toBe(true)
    expect(imported.serverUrl).toBe('http://127.0.0.1:9999')
    expect(imported.tokenHint).toBe('••••9876')
  })

  it('sends /api/heartbeat with stable instance_id and handles 401 backoff', async () => {
    const dir = await makeTempDir()
    const requests: { url: string; body: Record<string, unknown> }[] = []
    let nextStatus = 200
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url.includes('/api/skills')) {
        return new Response(JSON.stringify({ skills: [] }), { status: 200 })
      }
      const parsed = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
      requests.push({ url, body: parsed })
      return new Response(JSON.stringify({ ok: nextStatus === 200 }), { status: nextStatus })
    }
    const store = new NexHubConfigStore({ stateDir: dir, homeDir: dir, fetchFn: mockFetch })
    await store.save({ serverUrl: 'http://127.0.0.1:3111', token: 'hb_token_1234' })

    const hb = new NexHubHeartbeatService({
      stateDir: dir,
      appVersion: '1.4.214',
      configStore: store,
      fetchFn: mockFetch,
      probeClients: async () => [{ name: 'claude-code', version: '2.1.0' }],
      getAutoSyncStatus: async () => ({
        running: true,
        mode: 'standalone',
        uploadEnabled: true,
        intervalSec: 300,
        heartbeat: null,
        lastUpload: null
      })
    })
    const okStatus = await hb.sendNow(true)
    expect(okStatus.lastHttpStatus).toBe(200)
    expect(okStatus.lastError).toBeNull()
    expect(okStatus.detectedClients).toEqual([{ name: 'claude-code', version: '2.1.0' }])
    expect(requests[0]?.url).toBe('http://127.0.0.1:3111/api/heartbeat')
    expect(requests[0]?.body.schema_version).toBe(1)
    expect(computeHeartbeatInstanceId('host-a', dir)).toHaveLength(16)

    nextStatus = 401
    const failStatus = await hb.sendNow(true)
    expect(failStatus.lastHttpStatus).toBe(401)
    expect(failStatus.backoffUntil).not.toBeNull()
  })

  it('saves, tests, and clears standalone model_service across protocols', async () => {
    const dir = await makeTempDir()
    const anthropicReq = buildModelProbeRequest({
      baseUrl: 'https://api.example.com',
      protocol: 'anthropic',
      model: 'claude-sonnet-4-5',
      apiKey: 'sk-test'
    })
    expect(anthropicReq.url).toBe('https://api.example.com/v1/messages')
    expect(anthropicReq.headers['x-api-key']).toBe('sk-test')

    const responsesReq = buildModelProbeRequest({
      baseUrl: 'https://api.example.com/v1',
      protocol: 'openai-responses',
      model: 'gpt-5',
      apiKey: 'sk-test'
    })
    expect(responsesReq.url).toBe('https://api.example.com/v1/responses')

    const modelSvc = new NexHubModelService({
      stateDir: dir,
      fetchFn: async () => new Response(JSON.stringify({ id: 'ok' }), { status: 200 })
    })
    const saved = await modelSvc.save({
      provider: 'gateway',
      model: 'deepseek-v4',
      baseUrl: 'https://gateway.local/v1',
      protocol: 'openai',
      apiKey: 'sk-secret-5566'
    })
    expect(saved.configured).toBe(true)
    expect(saved.apiKeyHint).toBe('••••5566')

    const testRes = await modelSvc.testConnection()
    expect(testRes.connected).toBe(true)
    expect(testRes.endpointHost).toBe('gateway.local')

    const cleared = await modelSvc.clear()
    expect(cleared.configured).toBe(false)
  })

  it('upserts managed ssh-mcp TOML profiles while preserving user profiles and syncing MCP targets', async () => {
    const existingToml = [
      '[[profiles]]',
      'name = "user-custom"',
      'host = "10.0.0.1"',
      'port = 22',
      'user = "admin"',
      '',
      '# NEX managed profile',
      '[[profiles]]',
      'name = "nex-old-123456"',
      'host = "10.0.0.2"',
      'port = 22',
      'user = "old"',
      ''
    ].join('\n')

    const updated = upsertManagedSshMcpToml(existingToml, [
      {
        profileName: 'nex-build-abcdef',
        host: '192.0.2.10',
        port: 22,
        user: 'dev',
        keyPath: '/home/user/.ssh/id_ed25519'
      }
    ])
    expect(updated.content).toContain('name = "user-custom"')
    expect(updated.content).not.toContain('name = "nex-old-123456"')
    expect(updated.content).toContain('name = "nex-build-abcdef"')

    const dir = await makeTempDir()
    const home = join(dir, 'home')
    await mkdir(join(home, '.ssh'), { recursive: true })
    await mkdir(join(home, '.claude'), { recursive: true })
    const keyFile = join(home, '.ssh', 'id_ed25519')
    await writeFile(keyFile, 'FAKE-KEY', 'utf8')
    await writeFile(
      join(home, '.claude.json'),
      JSON.stringify({ mcpServers: { keepMe: { command: 'node', args: ['a.js'] } } }),
      'utf8'
    )

    const configStore = new NexHubConfigStore({ stateDir: dir, homeDir: home })
    const sshSvc = new NexHubSshService({ stateDir: dir, homeDir: home, configStore })
    const saved = await sshSvc.save({
      name: 'Build GPU',
      host: '192.0.2.10',
      user: 'dev',
      port: 22,
      keyPath: keyFile
    })
    expect(saved.connection.keyExists).toBe(true)
    expect(saved.mcpSync.profiles).toHaveLength(1)

    const claudeCfg = JSON.parse(await readFile(join(home, '.claude.json'), 'utf8')) as {
      mcpServers: Record<string, unknown>
    }
    expect(Object.keys(claudeCfg.mcpServers).sort()).toEqual(['keepMe', 'ssh-mcp'])
  })

  it('persists execution history and runs read-only self-check', async () => {
    const dir = await makeTempDir()
    const history = new NexHubExecutionHistory(dir)
    await history.append({
      operation: 'sync.run',
      status: 'success',
      startedAtMs: 1_700_000_000_000,
      summary: 'Uploaded 2 sessions'
    })
    const rows = await history.list(10)
    expect(rows).toHaveLength(1)
    expect(rows[0]?.operation).toBe('sync.run')

    const report = await runNexHubSelfCheck({
      homeDir: dir,
      config: {
        configured: true,
        serverUrl: 'http://127.0.0.1:3111',
        hasToken: true,
        tokenHint: '••••1234',
        channel: 'stable',
        defaultTargets: [],
        autoSyncEnabled: true,
        autoSyncIntervalSec: 300,
        tokenSyncIntervalSec: 3600,
        envHeartbeatEnabled: true,
        envHeartbeatIntervalSec: 900,
        sanitizeSessions: true,
        reportTokenUsage: true,
        verifiedAt: 1_700_000_000_000,
        hasLegacyNexConfig: false,
        legacyServerUrl: null
      },
      installedSkills: [],
      detectedTargets: [],
      heartbeat: {
        enabled: true,
        intervalSec: 900,
        instanceId: 'abcdef1234567890',
        lastSentAt: '2023-11-14T22:13:20.000Z',
        lastHttpStatus: 200,
        lastError: null,
        backoffUntil: null,
        detectedClients: []
      },
      modelService: {
        configured: false,
        provider: 'custom',
        model: '',
        baseUrl: '',
        protocol: 'openai',
        hasApiKey: false,
        apiKeyHint: null,
        updatedAt: null
      },
      sshState: {
        connections: [],
        defaultId: null,
        configPath: join(dir, '.config', 'ssh-mcp', 'config.toml'),
        profiles: []
      }
    })
    expect(report.summary.error).toBe(0)
    expect(report.summary.ok).toBeGreaterThanOrEqual(3)
  })

  it('matches registered projects across drive-to-UNC aliases, enforces opt-out, filters noise, and computes 4-state MD5 status', async () => {
    const dir = await makeTempDir()
    const nexHome = join(dir, 'nex-home')
    const stateDir = join(dir, 'state')
    const regRoot = join(dir, 'nexhub-repo')
    const subDir = join(regRoot, 'server', 'data')
    const optedOutDir = join(regRoot, 'excluded-sub')
    const unregDir = join(dir, 'personal-scratch')
    await mkdir(nexHome, { recursive: true })
    await mkdir(subDir, { recursive: true })
    await mkdir(join(optedOutDir, '.nex'), { recursive: true })
    await mkdir(unregDir, { recursive: true })
    await writeFile(
      join(optedOutDir, '.nex', 'nex-project.json'),
      JSON.stringify({ initialized: false }),
      'utf8'
    )
    await writeFile(
      join(nexHome, 'projects.json'),
      JSON.stringify([
        { slug: 'nexhub', path: regRoot, display_name: 'nexhub' },
        {
          slug: 'uncproj',
          path: '\\\\192.0.2.10\\dev\\example-workspace\\nexhub',
          display_name: 'uncproj'
        }
      ]),
      'utf8'
    )

    const driveMap = new Map([['y', '//192.0.2.10/dev']])
    const registry = new NexHubProjectRegistry({
      stateDir,
      homeDir: dir,
      nexHomeDir: nexHome,
      readDriveMap: async () => driveMap
    })
    const registeredProjects = await registry.list()

    const uncOwner = await findRegisteredProjectOwner({
      cwd: 'Y:\\example-workspace\\nexhub\\server\\data\\git_tools',
      registeredProjects,
      driveMap
    })
    expect(uncOwner?.slug).toBe('uncproj')

    const localOwner = await findRegisteredProjectOwner({
      cwd: subDir,
      registeredProjects,
      driveMap
    })
    expect(localOwner?.slug).toBe('nexhub')

    const optedOutOwner = await findRegisteredProjectOwner({
      cwd: optedOutDir,
      registeredProjects,
      driveMap
    })
    expect(optedOutOwner).toBeNull()

    expect(isWorkspaceNoiseRelativePath('debug/nex-debug-20261027.log')).toBe(true)
    expect(isWorkspaceNoiseRelativePath('.session-123.time')).toBe(true)
    expect(isWorkspaceNoiseRelativePath('review/temp-notes.txt')).toBe(true)
    expect(isWorkspaceNoiseRelativePath('review/ledger.json')).toBe(false)
    expect(isWorkspaceNoiseRelativePath('reports/design.md')).toBe(false)

    const makeSession = (id: string, cwd: string, text: string): AiVaultSession => ({
      id: `codex:${id}`,
      executionHostId: 'local',
      agent: 'codex',
      sessionId: id,
      title: `Session ${id}`,
      cwd,
      branch: 'main',
      model: 'gpt-5',
      filePath: '',
      codexHome: null,
      createdAt: '2026-12-17T10:00:00.000Z',
      updatedAt: '2026-12-17T10:05:00.000Z',
      modifiedAt: '2026-12-17T10:05:00.000Z',
      messageCount: 1,
      totalTokens: 100,
      previewMessages: [{ role: 'user', text, timestamp: '2026-12-17T10:00:00.000Z' }],
      queuedMessageCount: 0,
      subagentTranscriptCount: 0,
      resumeCommand: `codex resume ${id}`,
      subagent: null
    })

    const uploadedStories: string[] = []
    const syncState: Record<string, { rawMd5: string; encodedMd5: string; uploadedAt: string }> = {}
    const syncRes = await syncScannedSessions({
      fetchFn: async (input, init) => {
        const url = typeof input === 'string' ? input : input.toString()
        if (init?.method === 'HEAD') {
          return new Response(null, { status: 404 })
        }
        const form = init?.body as FormData
        uploadedStories.push(String(form.get('file_name')))
        return new Response(JSON.stringify({ id: '1', url }), { status: 201 })
      },
      serverUrl: 'http://127.0.0.1:3111',
      token: 'tok',
      sessions: [
        makeSession('s-reg', subDir, 'hello registered'),
        makeSession('s-unreg', unregDir, 'hello personal')
      ],
      registeredProjects,
      driveMap,
      cutoffMs: null,
      backfillCutoffMs: 0,
      sanitize: true,
      reportTokens: false,
      dryRun: false,
      knownSkillNames: new Set(),
      syncState,
      errors: []
    })
    expect(syncRes.counters.uploaded).toBe(1)
    expect(syncRes.counters.skippedUnregistered).toBe(1)
    expect(uploadedStories).toEqual(['codex/sessions/nexhub/s-reg.jsonl'])

    const syncStatePath = join(stateDir, 'nexhub', 'sync-state.json')
    await mkdir(join(stateDir, 'nexhub'), { recursive: true })
    await writeFile(syncStatePath, JSON.stringify({ version: 1, files: syncState }), 'utf8')

    const snapshot = await collectNexHubLocalRecords({
      syncStatePath,
      registeredProjects,
      driveMap,
      sanitize: true,
      sessions: [
        makeSession('s-reg', subDir, 'hello registered'),
        makeSession('s-unreg', unregDir, 'hello personal'),
        makeSession('s-new', subDir, 'brand new')
      ]
    })
    const statusById = Object.fromEntries(snapshot.sessions.map((s) => [s.sessionId, s.syncStatus]))
    expect(statusById).toEqual({
      's-reg': 'synced',
      's-new': 'pending'
    })

    const updatedSnapshot = await collectNexHubLocalRecords({
      syncStatePath,
      registeredProjects,
      driveMap,
      sanitize: true,
      sessions: [makeSession('s-reg', subDir, 'hello registered with NEW message')]
    })
    expect(updatedSnapshot.sessions[0]?.syncStatus).toBe('outdated')
  })
})
