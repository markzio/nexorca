const base = require('./electron-builder.config.cjs')

/** @type {import('electron-builder').Configuration} */
module.exports = {
  ...base,
  directories: { ...base.directories, output: 'dist-nexorca-mac' },
  publish: null,
  mac: {
    ...base.mac,
    identity: '-',
    notarize: false,
    hardenedRuntime: false
  },
  dmg: { ...base.dmg, artifactName: 'NexOrca-${version}-macos-${arch}.${ext}' }
}
