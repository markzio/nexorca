// Shared by the scripts that put the NexHub plugin into the resources Orca installs from on first
// launch: what is shipped, the content hash Orca checks, and the lock and index that pin it.
import { createHash } from 'node:crypto'
import { lstatSync } from 'node:fs'
import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  writeFile
} from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'

export const PLUGIN_KEY = 'markzio.nexhub'
export const PLUGIN_ID = 'nexhub'
export const PLUGIN_REPOSITORY = 'https://github.com/markzio/orca-nexhub-plugin.git'
export const PLUGIN_RELEASES = 'https://github.com/markzio/orca-nexhub-plugin/releases/download'

/** What the plugin needs at run time; tests, typings and installed packages stay out of the installer. */
export const SHIPPED_ENTRIES = ['orca-plugin.json', 'dist', 'src', 'README.md', 'LICENSE']
const REQUIRED_ENTRIES = ['orca-plugin.json', 'dist', 'src']

export const repoRoot = resolve(import.meta.dirname, '..', '..', '..')
export const launchDir = join(repoRoot, 'resources', 'plugins', 'launch')
export const bundledPluginDir = join(launchDir, PLUGIN_KEY)
const indexPath = join(launchDir, 'bundled-plugins.json')
export const lockPath = join(repoRoot, 'nexhub-plugin.lock.json')

export function fail(message) {
  console.error(message)
  process.exit(1)
}

/** The manifest of a plugin directory, checked to be the NexHub plugin. */
export async function readPluginManifest(pluginDir) {
  const manifest = JSON.parse(await readFile(join(pluginDir, 'orca-plugin.json'), 'utf8'))
  if (manifest.id !== PLUGIN_ID || manifest.manifestVersion !== 2) {
    fail(`not a NexHub plugin manifest: id ${JSON.stringify(manifest.id)}`)
  }
  return manifest
}

export async function hashTree(root) {
  const files = []
  const walk = async (dir) => {
    const entries = (await readdir(dir)).sort((left, right) =>
      left < right ? -1 : left > right ? 1 : 0
    )
    for (const name of entries) {
      const full = join(dir, name)
      if ((await lstat(full)).isSymbolicLink()) {
        fail(`symlink not allowed in plugin content: ${relative(root, full)}`)
      }
      if ((await lstat(full)).isDirectory()) {
        await walk(full)
      } else {
        files.push(full)
      }
    }
  }
  await walk(root)
  const hash = createHash('sha256')
  const frame = (length) => {
    const buffer = Buffer.allocUnsafe(8)
    buffer.writeBigUInt64BE(BigInt(length))
    hash.update(buffer)
  }
  hash.update('orca-plugin-tree-v1\0')
  for (const file of files) {
    const rel = relative(root, file).replaceAll('\\', '/')
    const bytes = await readFile(file)
    frame(Buffer.byteLength(rel, 'utf8'))
    hash.update(rel, 'utf8')
    frame(bytes.byteLength)
    hash.update(bytes)
  }
  return hash.digest('hex')
}

/**
 * Replaces the bundled copy with the shipped entries of `sourceDir`. Staged beside the target and
 * swapped in, so a failed copy leaves the previous copy in place.
 */
export async function stagePlugin(sourceDir) {
  const manifest = await readPluginManifest(sourceDir)
  for (const entry of REQUIRED_ENTRIES) {
    if (!(await lstat(join(sourceDir, entry)).catch(() => null))) {
      fail(`the plugin source has no ${entry}`)
    }
  }
  const staging = await mkdtemp(join(launchDir, `.${PLUGIN_ID}-staging-`))
  await rm(staging, { recursive: true, force: true })
  await mkdir(staging, { recursive: true })
  try {
    for (const entry of SHIPPED_ENTRIES) {
      const from = join(sourceDir, entry)
      if (!(await lstat(from).catch(() => null))) {
        continue
      }
      await cp(from, join(staging, entry), {
        recursive: true,
        filter: (path) => !lstatSync(path).isSymbolicLink()
      })
    }
    await readPluginManifest(staging)
    await rm(bundledPluginDir, { recursive: true, force: true })
    await rename(staging, bundledPluginDir)
  } catch (error) {
    await rm(staging, { recursive: true, force: true })
    throw error
  }
  return manifest
}

/** Pins the bundled copy in the release index and the lock. `release` names where the copy came from. */
export async function recordBundledPlugin({ contentHash, release }) {
  const index = JSON.parse(await readFile(indexPath, 'utf8'))
  const entry = { pluginKey: PLUGIN_KEY, path: PLUGIN_KEY, contentHash }
  index.plugins = [...index.plugins.filter((plugin) => plugin.pluginKey !== PLUGIN_KEY), entry]
  await writeFile(indexPath, `${JSON.stringify(index, null, 2)}\n`, 'utf8')
  await writeFile(
    lockPath,
    `${JSON.stringify(
      {
        pluginId: PLUGIN_KEY,
        repository: PLUGIN_REPOSITORY,
        version: release.version,
        ...release,
        path: relative(repoRoot, bundledPluginDir).replaceAll('\\', '/'),
        contentHash
      },
      null,
      2
    )}\n`,
    'utf8'
  )
}

export async function readLock() {
  return JSON.parse(await readFile(lockPath, 'utf8'))
}

export async function readBundledIndexHash(directory = launchDir) {
  const index = JSON.parse(await readFile(join(directory, 'bundled-plugins.json'), 'utf8'))
  return index.plugins.find((plugin) => plugin.pluginKey === PLUGIN_KEY)?.contentHash ?? null
}
