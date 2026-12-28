// Checks, before an installer is built, that the bundled NexHub plugin is the released version the
// lock names: a release-pinned lock, and a bundled copy whose content is what the lock and the
// release index record.
import {
  PLUGIN_KEY,
  bundledPluginDir,
  fail,
  hashTree,
  readBundledIndexHash,
  readLock
} from './nexhub-plugin-lib.mjs'

const lock = await readLock()
for (const field of ['version', 'commit', 'sha256', 'contentHash']) {
  if (typeof lock[field] !== 'string' || lock[field].length === 0) {
    fail(`${lock.pluginId ?? 'the lock'} has no ${field}: bundle a released plugin version`)
  }
}
if (lock.pluginId !== PLUGIN_KEY) {
  fail(`the lock names ${lock.pluginId}, not ${PLUGIN_KEY}`)
}
const bundled = await hashTree(bundledPluginDir)
const indexed = await readBundledIndexHash()
if (bundled !== lock.contentHash || bundled !== indexed) {
  fail(
    `the bundled plugin does not match its lock: bundled ${bundled}, lock ${lock.contentHash}, index ${indexed}`
  )
}
console.log(`bundled ${PLUGIN_KEY} ${lock.version} matches its lock and the release index`)
