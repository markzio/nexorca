#!/usr/bin/env node
'use strict'

const { readFile } = require('node:fs/promises')
const path = require('node:path')
const builder = require('electron-builder')

function enableLinuxUninstallerReader() {
  if (process.platform !== 'linux') {
    return
  }
  const NsisTargetMod = require('app-builder-lib/out/targets/nsis/NsisTarget')
  const nsisUtil = require('app-builder-lib/out/targets/nsis/nsisUtil')
  const builderUtil = require('builder-util')

  // Mirror T3 Code's Linux cross-build strategy: extract uninstaller.exe directly from the
  // NSIS stub via app-builder-lib's built-in pure-JS UninstallerReader instead of requiring Wine.
  NsisTargetMod.NsisTarget.prototype.computeScriptAndSignUninstaller = async function (
    defines,
    commands,
    installerPath,
    sharedHeader,
    archs
  ) {
    const packager = this.packager
    const customScriptPath = await packager.getResource(this.options.script, 'installer.nsi')
    const script = await readFile(
      customScriptPath || path.join(nsisUtil.nsisTemplatesDir, 'installer.nsi'),
      'utf8'
    )
    if (customScriptPath != null) {
      builderUtil.log.info(
        { reason: 'custom NSIS script is used' },
        'uninstaller is not signed by electron-builder'
      )
      return { script, isCustomScript: true }
    }
    const uninstallerPath = path.join(
      this.outDir,
      `${path.basename(installerPath, 'exe')}__uninstaller.exe`
    )
    defines.BUILD_UNINSTALLER = null
    defines.UNINSTALLER_OUT_FILE = path.win32.join('Z:', uninstallerPath)
    await this.executeMakensis(
      defines,
      commands,
      sharedHeader + (await this.computeFinalScript(script, false, archs))
    )
    await nsisUtil.UninstallerReader.exec(installerPath, uninstallerPath)
    await packager.signIf(uninstallerPath)
    delete defines.BUILD_UNINSTALLER
    defines.UNINSTALLER_OUT_FILE = uninstallerPath
    return { script, isCustomScript: false }
  }
}

async function main() {
  enableLinuxUninstallerReader()
  const config = require('../electron-builder.nexcode-win.cjs')
  const prepackagedArgIdx = process.argv.indexOf('--prepackaged')
  const prepackaged =
    prepackagedArgIdx !== -1 && process.argv[prepackagedArgIdx + 1]
      ? path.resolve(process.argv[prepackagedArgIdx + 1])
      : undefined

  const artifacts = await builder.build({
    targets: builder.Platform.WINDOWS.createTarget('nsis', builder.Arch.x64),
    config,
    publish: 'never',
    ...(prepackaged ? { prepackaged } : {})
  })
  console.log('[nexorca-win-slim] built artifacts:', artifacts)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
