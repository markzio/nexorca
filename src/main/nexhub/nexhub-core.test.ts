import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zipSync } from 'fflate'
import { afterEach, describe, expect, it } from 'vitest'
import type { AiVaultSession } from '../../shared/ai-vault/contracts/ai-vault-types'
import { extractSkillArchiveEntries, writeEntriesAtomically } from './nexhub-archive'
import { NexHubConfigStore } from './nexhub-config-store'
import { deployMcpToTarget } from './nexhub-mcp-deploy'
import { redactSensitiveText } from './nexhub-sanitize'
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
      'email=alice@example.com ip=192.168.150.125',
      'jwt=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signature123'
    ].join(' ')
    const redacted = redactSensitiveText(raw)
    expect(redacted).not.toContain('sk-proj-')
    expect(redacted).not.toContain('ghp_')
    expect(redacted).not.toContain('internal.corp.local')
    expect(redacted).not.toContain('alice@example.com')
    expect(redacted).not.toContain('192.168.150.125')
    expect(redacted).not.toContain('eyJhbGci')
  })

  it('extracts zip skill archives cleanly and rejects path traversal', async () => {
    const validZip = zipSync({
      'my-skill/SKILL.md': Buffer.from('# My Skill\n', 'utf8'),
      'my-skill/scripts/run.js': Buffer.from('console.log(1)\n', 'utf8')
    })
    const entries = extractSkillArchiveEntries(validZip)
    expect(entries.map((e) => e.relativePath).sort()).toEqual(['SKILL.md', 'scripts/run.js'])

    const dest = join(await makeTempDir(), 'my-skill')
    await writeEntriesAtomically(dest, entries)
    expect(await readFile(join(dest, 'SKILL.md'), 'utf8')).toBe('# My Skill\n')

    const evilZip = zipSync({
      '../escape.txt': Buffer.from('bad', 'utf8')
    })
    expect(() => extractSkillArchiveEntries(evilZip)).toThrow(/Unsafe archive entry path/)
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
          text: 'Run /nex-review on 192.168.1.10',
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
    expect(text).not.toContain('192.168.1.10')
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
})
