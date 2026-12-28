import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { access, chmod, mkdir, rm, writeFile } from 'node:fs/promises'
import { platform, tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

const MANAGED_PROFILE_MARKER = '# NEX managed profile'
const SSH_TEST_TIMEOUT_MS = 15_000

export type SshEndpointInfo = {
  readonly host: string
  readonly user: string
  readonly port: number
}

export async function sshFileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath)
    return true
  } catch {
    return false
  }
}

export function hasSshControlOrSpace(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code <= 32 || code === 127) {
      return true
    }
  }
  return false
}

export function buildSshMcpProfileName(conn: {
  readonly id: string
  readonly name: string
  readonly host: string
  readonly user: string
  readonly port: number
}): string {
  const label = (conn.name || conn.host || 'server').trim().toLowerCase()
  const slug = label.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'server'
  const cleanId = conn.id.toLowerCase().replace(/[^a-z0-9]+/g, '')
  const suffix =
    cleanId.slice(0, 12) ||
    createHash('sha256')
      .update(`${conn.user}@${conn.host}:${conn.port}`, 'utf8')
      .digest('hex')
      .slice(0, 12)
  return `nex-${slug.slice(0, 40)}-${suffix}`
}

export function upsertManagedSshMcpToml(
  originalText: string,
  entries: readonly {
    readonly profileName: string
    readonly host: string
    readonly port: number
    readonly user: string
    readonly keyPath: string
  }[]
): { readonly content: string; readonly profiles: readonly string[] } {
  const headerRegex = /^[ \t]*(\[\[[^\]\r\n]+\]\]|\[[^\]\r\n]+\])[ \t]*(?:#.*)?(?:\r?\n|$)/gm
  const headers: { readonly start: number; readonly header: string; readonly endOfHeader: number }[] =
    []
  let match: RegExpExecArray | null
  while ((match = headerRegex.exec(originalText)) !== null) {
    headers.push({
      start: match.index,
      header: match[1]!.trim(),
      endOfHeader: match.index + match[0].length
    })
  }

  const managedSpans: { readonly start: number; readonly end: number }[] = []
  for (let i = 0; i < headers.length; i++) {
    const current = headers[i]!
    if (current.header !== '[[profiles]]') {
      continue
    }
    const end = i + 1 < headers.length ? headers[i + 1]!.start : originalText.length
    const body = originalText.slice(current.endOfHeader, end)
    const nameMatch = /^[ \t]*name[ \t]*=[ \t]*"([^"]+)"/m.exec(body)
    const prevNewline = originalText.lastIndexOf('\n', Math.max(0, current.start - 1))
    const prevLineStart =
      prevNewline > 0 ? originalText.lastIndexOf('\n', prevNewline - 1) + 1 : 0
    const prevLine =
      prevNewline !== -1 ? originalText.slice(prevLineStart, prevNewline).trim() : ''
    if (nameMatch?.[1]?.startsWith('nex-') && prevLine === MANAGED_PROFILE_MARKER) {
      managedSpans.push({ start: prevLineStart, end })
    }
  }

  let stripped = originalText
  for (let i = managedSpans.length - 1; i >= 0; i--) {
    const span = managedSpans[i]!
    stripped = `${stripped.slice(0, span.start)}${stripped.slice(span.end)}`
  }

  const blocks = entries.map((entry) =>
    [
      MANAGED_PROFILE_MARKER,
      '[[profiles]]',
      `name = ${JSON.stringify(entry.profileName)}`,
      `host = ${JSON.stringify(entry.host)}`,
      `port = ${entry.port}`,
      `user = ${JSON.stringify(entry.user)}`,
      'auth = "key"',
      `keyRef = ${JSON.stringify(entry.keyPath)}`,
      'group = "prod"',
      'role = "admin"',
      ''
    ].join('\n')
  )

  const base = stripped.trimEnd()
  const combined =
    blocks.length > 0 ? `${base}${base ? '\n\n' : ''}${blocks.join('\n')}` : base
  return {
    content: combined.trim() ? `${combined.trimEnd()}\n` : '',
    profiles: entries.map((entry) => entry.profileName)
  }
}

export async function tryOpenSshKeyAuth(
  conn: SshEndpointInfo,
  keyPath: string
): Promise<boolean> {
  try {
    const { stdout } = await execFileAsync(
      'ssh',
      [
        '-o',
        'BatchMode=yes',
        '-o',
        'ConnectTimeout=8',
        '-o',
        'StrictHostKeyChecking=accept-new',
        '-o',
        'IdentitiesOnly=yes',
        '-i',
        keyPath,
        '-p',
        String(conn.port),
        `${conn.user}@${conn.host}`,
        'echo nex-ssh-ok'
      ],
      { timeout: SSH_TEST_TIMEOUT_MS, windowsHide: true }
    )
    return stdout.includes('nex-ssh-ok')
  } catch {
    return false
  }
}

export async function ensureManagedSshKeyPair(
  homeDir: string
): Promise<{ readonly privateKey: string; readonly publicKey: string }> {
  const sshDir = join(homeDir, '.ssh')
  const privateKey = join(sshDir, 'nex_ed25519')
  const publicKey = `${privateKey}.pub`
  if ((await sshFileExists(privateKey)) && (await sshFileExists(publicKey))) {
    return { privateKey, publicKey }
  }
  await mkdir(sshDir, { recursive: true })
  await execFileAsync(
    'ssh-keygen',
    ['-t', 'ed25519', '-N', '', '-C', 'nexorca-ssh-mcp', '-f', privateKey],
    { timeout: SSH_TEST_TIMEOUT_MS, windowsHide: true }
  )
  return { privateKey, publicKey }
}

export async function deploySshPublicKeyWithPassword(
  conn: SshEndpointInfo,
  password: string,
  pubKeyContent: string
): Promise<void> {
  const isWin = platform() === 'win32'
  const askPassPath = join(
    tmpdir(),
    `nex-askpass-${randomUUID().slice(0, 8)}${isWin ? '.cmd' : '.sh'}`
  )
  const tokenEnvName = 'NEX_SSH_ASKPASS_SECRET'
  const scriptBody = isWin
    ? `@echo off\r\necho %${tokenEnvName}%\r\n`
    : `#!/bin/sh\nprintf '%s\\n' "$${tokenEnvName}"\n`
  await writeFile(askPassPath, scriptBody, 'utf8')
  if (!isWin) {
    await chmod(askPassPath, 0o700)
  }
  try {
    const pubKeyB64 = Buffer.from(pubKeyContent.trim(), 'utf8').toString('base64')
    const remoteCmd = [
      'mkdir -p ~/.ssh && chmod 700 ~/.ssh',
      `KEY=$(printf '%s' '${pubKeyB64}' | base64 -d)`,
      'touch ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys',
      'grep -qxF "$KEY" ~/.ssh/authorized_keys || printf "%s\\n" "$KEY" >> ~/.ssh/authorized_keys',
      'echo nex-key-deployed'
    ].join(' && ')
    const { stdout } = await execFileAsync(
      'ssh',
      [
        '-o',
        'PreferredAuthentications=password,keyboard-interactive',
        '-o',
        'PubkeyAuthentication=no',
        '-o',
        'NumberOfPasswordPrompts=1',
        '-o',
        'ConnectTimeout=10',
        '-o',
        'StrictHostKeyChecking=accept-new',
        '-p',
        String(conn.port),
        `${conn.user}@${conn.host}`,
        remoteCmd
      ],
      {
        timeout: SSH_TEST_TIMEOUT_MS,
        windowsHide: true,
        env: {
          ...process.env,
          DISPLAY: 'none',
          SSH_ASKPASS: askPassPath,
          SSH_ASKPASS_REQUIRE: 'force',
          [tokenEnvName]: password
        }
      }
    )
    if (!stdout.includes('nex-key-deployed')) {
      throw new Error('Remote server did not confirm authorized_keys update.')
    }
  } finally {
    await rm(askPassPath, { force: true }).catch(() => {})
  }
}
