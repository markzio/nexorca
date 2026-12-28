// Checks the source or packaged launch directory against the released version the
// lock names: a release-pinned lock, and a bundled copy whose content is what the lock and the
// release index record.
import { join } from 'node:path'
import {
  PLUGIN_KEY,
  launchDir,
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
const directory = process.argv[2] ?? launchDir
const bundled = await hashTree(join(directory, PLUGIN_KEY))
const indexed = await readBundledIndexHash(directory)
if (bundled !== lock.contentHash || bundled !== indexed) {
  fail(
    `the bundled plugin does not match its lock: bundled ${bundled}, lock ${lock.contentHash}, index ${indexed}`
  )
}
console.log(`bundled ${PLUGIN_KEY} ${lock.version} matches its lock and the release index`)
