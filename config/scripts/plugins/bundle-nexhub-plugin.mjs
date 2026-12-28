// Puts a local build of the NexHub plugin into the resources Orca installs from on first launch.
// For development; released plugin versions arrive through update-nexhub-plugin.mjs in CI.
// Usage: node config/scripts/plugins/bundle-nexhub-plugin.mjs <plugin-directory>
import { resolve } from 'node:path'
import {
  PLUGIN_KEY,
  bundledPluginDir,
  fail,
  hashTree,
  recordBundledPlugin,
  stagePlugin
} from './nexhub-plugin-lib.mjs'

const source = process.argv[2]
if (!source) {
  fail('usage: node config/scripts/plugins/bundle-nexhub-plugin.mjs <plugin-directory>')
}
const manifest = await stagePlugin(resolve(source))
await recordBundledPlugin({
  contentHash: await hashTree(bundledPluginDir),
  // Not a release: the lock says which version this is but cannot vouch for it.
  release: { version: manifest.version, commit: null, artifact: null, sha256: null }
})
console.log(`bundled local ${PLUGIN_KEY} ${manifest.version}`)
