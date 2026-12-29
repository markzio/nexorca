const base = require('./electron-builder.config.cjs')

/** @type {import('electron-builder').Configuration} */
module.exports = {
  ...base,
  directories: { ...base.directories, output: 'dist-nexorca-win' },
  publish: null,
  win: {
    ...base.win,
    signtoolOptions: {},
    signExecutable: false
  },
  nsis: { ...base.nsis, artifactName: 'NexOrca-${version}-windows-${arch}.${ext}' }
}
