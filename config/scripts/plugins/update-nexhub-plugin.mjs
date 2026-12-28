// Replaces the bundled NexHub plugin with one released plugin version, after checking the download.
// CI runs this when the plugin publishes a release. Nothing in the repository changes unless
// every check passes.
// Usage: node config/scripts/plugins/update-nexhub-plugin.mjs --version 1.0.0 --commit <sha> --sha256 <hex>
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { unzipSync } from 'fflate'
import {
  PLUGIN_KEY,
  PLUGIN_RELEASES,
  SHIPPED_ENTRIES,
  bundledPluginDir,
  fail,
  hashTree,
  readPluginManifest,
  recordBundledPlugin,
  stagePlugin
} from './nexhub-plugin-lib.mjs'

function argument(name) {
  const prefix = `--${name}=`
  const found = process.argv.slice(2).find((arg) => arg.startsWith(prefix))
  return found === undefined ? '' : found.slice(prefix.length)
}

const version = argument('version')
const commit = argument('commit').toLowerCase()
const sha256 = argument('sha256').toLowerCase()
if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
  fail(`invalid plugin version: ${JSON.stringify(version)}`)
}
if (!/^[0-9a-f]{40}$/.test(commit)) {
  fail(`invalid plugin commit: ${JSON.stringify(commit)}`)
}
if (!/^[0-9a-f]{64}$/.test(sha256)) {
  fail(`invalid plugin archive sha256: ${JSON.stringify(sha256)}`)
}

const artifact = `nexhub-plugin-${version}.zip`
// A local server can stand in for GitHub while this script is being tested.
const releases = process.env.NEXHUB_PLUGIN_RELEASES ?? PLUGIN_RELEASES
const url = `${releases}/v${version}/${artifact}`
const response = await fetch(url, { redirect: 'follow' })
if (!response.ok) {
  fail(`could not download ${url}: HTTP ${response.status}`)
}
const archive = new Uint8Array(await response.arrayBuffer())
const archiveSha256 = createHash('sha256').update(archive).digest('hex')
if (archiveSha256 !== sha256) {
  fail(`${artifact} hashes to ${archiveSha256}, not ${sha256}`)
}

// Unpacked outside the repository; only then is the bundled copy replaced.
const unpacked = await mkdtemp(join(tmpdir(), 'nexhub-plugin-release-'))
try {
  const seen = new Set()
  // Every entry is written as a regular file with its bytes, so a link entry in the archive
  // cannot make the bundled copy point outside itself.
  for (const [name, contents] of Object.entries(unzipSync(archive))) {
    if (name.endsWith('/')) {
      continue
    }
    const segments = name.split('/')
    // Why: the archive decides where files go, so nothing outside the shipped entries is written.
    if (posixNameIsUnsafe(segments) || !SHIPPED_ENTRIES.includes(segments[0])) {
      fail(`unsafe or unexpected entry in ${artifact}: ${name}`)
    }
    const target = join(unpacked, ...segments)
    await mkdir(join(target, '..'), { recursive: true })
    await writeFile(target, contents)
    seen.add(segments[0])
  }
  for (const entry of ['orca-plugin.json', 'dist', 'src']) {
    if (!seen.has(entry)) {
      fail(`${artifact} has no ${entry}`)
    }
  }
  const manifest = await readPluginManifest(unpacked)
  if (manifest.version !== version) {
    fail(`${artifact} holds plugin version ${manifest.version}, not ${version}`)
  }
  await stagePlugin(unpacked)
  await recordBundledPlugin({
    contentHash: await hashTree(bundledPluginDir),
    release: { version, commit, artifact, sha256 }
  })
  console.log(`bundled ${PLUGIN_KEY} ${version} from commit ${commit}`)
} finally {
  await rm(unpacked, { recursive: true, force: true })
}

function posixNameIsUnsafe(segments) {
  return segments.some(
    (segment) => segment === '' || segment === '.' || segment === '..' || segment.includes('\\')
  )
}
