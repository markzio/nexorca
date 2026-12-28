import { createHash, randomBytes } from 'node:crypto'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { gunzip } from 'node:zlib'
import { unzip } from 'fflate'

const MAX_ARCHIVE_FILES = 2_000
const MAX_ARCHIVE_UNCOMPRESSED_BYTES = 100 * 1024 * 1024
const unzipArchive = promisify(unzip)
const gunzipArchive = promisify(gunzip)

export type ExtractedArchiveEntry = {
  readonly relativePath: string
  readonly content: Uint8Array
}

function isGzipBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b
}

function isZipBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b
}

function isTarHeader(bytes: Uint8Array): boolean {
  if (bytes.length < 512) {
    return false
  }
  const magic = Buffer.from(bytes.subarray(257, 263)).toString('ascii')
  return magic.startsWith('ustar')
}

function sanitizeArchivePath(rawPath: string): string | null {
  const normalized = rawPath
    .replaceAll('\\', '/')
    .replace(/^\.\/+/, '')
    .replace(/^\/+/, '')
  if (!normalized || normalized.endsWith('/')) {
    return null
  }
  const segments = normalized.split('/').filter((seg) => seg.length > 0 && seg !== '.')
  if (segments.length === 0) {
    return null
  }
  for (const segment of segments) {
    if (segment === '..' || segment.includes('\0')) {
      throw new Error(`Unsafe archive entry path rejected: ${rawPath}`)
    }
  }
  if (segments[0] === '__MACOSX' || segments.at(-1)?.startsWith('._')) {
    return null
  }
  return segments.join('/')
}

function stripSingleRootDirectory(
  entries: readonly ExtractedArchiveEntry[]
): ExtractedArchiveEntry[] {
  if (entries.length === 0) {
    return []
  }
  const firstSegments = new Set<string>()
  for (const entry of entries) {
    const slashIdx = entry.relativePath.indexOf('/')
    if (slashIdx <= 0) {
      return [...entries]
    }
    firstSegments.add(entry.relativePath.slice(0, slashIdx))
  }
  if (firstSegments.size !== 1) {
    return [...entries]
  }
  const [root] = firstSegments
  const prefix = `${root}/`
  return entries
    .map((entry) => ({
      relativePath: entry.relativePath.slice(prefix.length),
      content: entry.content
    }))
    .filter((entry) => entry.relativePath.length > 0)
}

function readNullTerminatedString(buf: Uint8Array, start: number, len: number): string {
  let end = start
  const max = Math.min(buf.length, start + len)
  while (end < max && buf[end] !== 0) {
    end++
  }
  return Buffer.from(buf.subarray(start, end)).toString('utf8')
}

function parseTarOctal(buf: Uint8Array, start: number, len: number): number {
  if (buf[start] === 0x80) {
    let val = 0
    for (let i = start + 1; i < start + len; i++) {
      val = val * 256 + (buf[i] ?? 0)
    }
    return val
  }
  const str = readNullTerminatedString(buf, start, len).trim()
  if (!str) {
    return 0
  }
  const parsed = Number.parseInt(str, 8)
  return Number.isFinite(parsed) ? parsed : 0
}

function parsePaxPath(payload: Uint8Array): string | null {
  const text = Buffer.from(payload).toString('utf8')
  let idx = 0
  while (idx < text.length) {
    const space = text.indexOf(' ', idx)
    if (space === -1) {
      break
    }
    const len = Number.parseInt(text.slice(idx, space), 10)
    if (!Number.isFinite(len) || len <= 0) {
      break
    }
    const record = text.slice(space + 1, idx + len).replace(/\n$/, '')
    if (record.startsWith('path=')) {
      return record.slice(5)
    }
    idx += len
  }
  return null
}

function extractTarBuffer(tarBytes: Uint8Array): ExtractedArchiveEntry[] {
  const entries: ExtractedArchiveEntry[] = []
  let offset = 0
  let totalBytes = 0
  let nextLongName: string | null = null
  let nextPaxPath: string | null = null

  while (offset + 512 <= tarBytes.length) {
    const header = tarBytes.subarray(offset, offset + 512)
    let allZero = true
    for (let i = 0; i < 512; i++) {
      if (header[i] !== 0) {
        allZero = false
        break
      }
    }
    if (allZero) {
      break
    }

    const nameField = readNullTerminatedString(header, 0, 100)
    const prefixField = readNullTerminatedString(header, 345, 155)
    const size = parseTarOctal(header, 124, 12)
    const typeFlag = String.fromCharCode(header[156] ?? 0)

    offset += 512
    const dataEnd = offset + size
    if (dataEnd > tarBytes.length) {
      throw new Error('Truncated tar archive payload')
    }
    const payload = tarBytes.subarray(offset, dataEnd)
    offset += Math.ceil(size / 512) * 512

    if (typeFlag === 'L') {
      nextLongName = readNullTerminatedString(payload, 0, payload.length)
      continue
    }
    if (typeFlag === 'x') {
      nextPaxPath = parsePaxPath(payload)
      continue
    }
    if (typeFlag === 'g' || typeFlag === '5') {
      nextLongName = null
      nextPaxPath = null
      continue
    }
    if (typeFlag === '1' || typeFlag === '2') {
      throw new Error('Archive symlinks and hardlinks are not allowed')
    }
    if (typeFlag !== '0' && typeFlag !== '\0') {
      nextLongName = null
      nextPaxPath = null
      continue
    }

    const rawPath =
      nextPaxPath ?? nextLongName ?? (prefixField ? `${prefixField}/${nameField}` : nameField)
    nextLongName = null
    nextPaxPath = null

    const safeRel = sanitizeArchivePath(rawPath)
    if (!safeRel) {
      continue
    }
    if (entries.length >= MAX_ARCHIVE_FILES) {
      throw new Error(`Archive exceeds maximum file count (${MAX_ARCHIVE_FILES})`)
    }
    totalBytes += payload.byteLength
    if (totalBytes > MAX_ARCHIVE_UNCOMPRESSED_BYTES) {
      throw new Error('Archive exceeds maximum uncompressed size limit')
    }
    entries.push({ relativePath: safeRel, content: new Uint8Array(payload) })
  }

  return stripSingleRootDirectory(entries)
}

async function extractZipBuffer(zipBytes: Uint8Array): Promise<ExtractedArchiveEntry[]> {
  const unpacked = await unzipArchive(zipBytes)
  const entries: ExtractedArchiveEntry[] = []
  let totalBytes = 0
  for (const [rawName, content] of Object.entries(unpacked)) {
    const safeRel = sanitizeArchivePath(rawName)
    if (!safeRel) {
      continue
    }
    if (entries.length >= MAX_ARCHIVE_FILES) {
      throw new Error(`Archive exceeds maximum file count (${MAX_ARCHIVE_FILES})`)
    }
    totalBytes += content.byteLength
    if (totalBytes > MAX_ARCHIVE_UNCOMPRESSED_BYTES) {
      throw new Error('Archive exceeds maximum uncompressed size limit')
    }
    entries.push({ relativePath: safeRel, content })
  }
  return stripSingleRootDirectory(entries)
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

export async function extractSkillArchiveEntries(
  bytes: Uint8Array,
  options?: { readonly fallbackFileName?: string; readonly expectedSha256?: string }
): Promise<ExtractedArchiveEntry[]> {
  if (options?.expectedSha256) {
    const actual = sha256Hex(bytes)
    if (actual.toLowerCase() !== options.expectedSha256.trim().toLowerCase()) {
      throw new Error(`Archive SHA-256 mismatch: expected ${options.expectedSha256}, got ${actual}`)
    }
  }
  if (isZipBytes(bytes)) {
    return extractZipBuffer(bytes)
  }
  if (isGzipBytes(bytes)) {
    const inflated = await gunzipArchive(bytes)
    if (isTarHeader(inflated)) {
      return extractTarBuffer(inflated)
    }
    const fallback = sanitizeArchivePath(options?.fallbackFileName ?? 'SKILL.md') ?? 'SKILL.md'
    return [{ relativePath: fallback, content: new Uint8Array(inflated) }]
  }
  if (isTarHeader(bytes)) {
    return extractTarBuffer(bytes)
  }
  const fallback = sanitizeArchivePath(options?.fallbackFileName ?? 'SKILL.md') ?? 'SKILL.md'
  return [{ relativePath: fallback, content: bytes }]
}

export async function writeEntriesAtomically(
  destinationDir: string,
  entries: readonly ExtractedArchiveEntry[]
): Promise<void> {
  if (entries.length === 0) {
    throw new Error('Archive contained no extractable files')
  }
  const parentDir = dirname(destinationDir)
  const baseName = basename(destinationDir)
  const suffix = randomBytes(4).toString('hex')
  const stagingDir = join(parentDir, `.nexhub-stage-${baseName}-${suffix}`)
  const backupDir = join(parentDir, `.nexhub-backup-${baseName}-${suffix}`)

  await mkdir(stagingDir, { recursive: true })
  try {
    const resolvedStaging = resolve(stagingDir)
    for (const entry of entries) {
      const targetPath = resolve(stagingDir, entry.relativePath)
      if (!targetPath.startsWith(resolvedStaging)) {
        throw new Error(`Refused to write outside staging dir: ${entry.relativePath}`)
      }
      await mkdir(dirname(targetPath), { recursive: true })
      await writeFile(targetPath, entry.content)
    }
    let backedUp = false
    try {
      await rename(destinationDir, backupDir)
      backedUp = true
    } catch {
      backedUp = false
    }
    try {
      await rename(stagingDir, destinationDir)
    } catch (error) {
      if (backedUp) {
        await rename(backupDir, destinationDir).catch(() => {})
      }
      throw error
    }
    if (backedUp) {
      await rm(backupDir, { recursive: true, force: true }).catch(() => {})
    }
  } catch (error) {
    await rm(stagingDir, { recursive: true, force: true }).catch(() => {})
    throw error
  }
}
