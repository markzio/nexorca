const { existsSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } = require('node:fs')
const { basename, dirname, join, resolve } = require('node:path')

const projectDir = resolve(__dirname, '..')
const rootPkg = JSON.parse(readFileSync(join(projectDir, 'package.json'), 'utf8'))

const SLIM_RUNTIME_ROOTS = [
  '@anthropic-ai/claude-agent-sdk',
  '@orca/process-host',
  '@parcel/watcher',
  'i18next',
  'jsonc-parser',
  'node-pty',
  'smol-toml',
  'ssh2',
  'tweetnacl',
  'undici',
  'ws',
  'yaml',
  'zod'
]

function findPackageRootJsonPath(packageName, startDir) {
  let dir = startDir
  let firstFound = null
  while (dir !== dirname(dir) && basename(dir) !== 'node_modules') {
    const pkgPath = join(dir, 'package.json')
    if (existsSync(pkgPath)) {
      try {
        if (JSON.parse(readFileSync(pkgPath, 'utf8')).name === packageName) {
          return pkgPath
        }
      } catch {
        // ignore unreadable package.json
      }
      firstFound ??= pkgPath
    }
    dir = dirname(dir)
  }
  return firstFound
}

function resolvePackageDir(packageName, fromDir = projectDir) {
  const direct = join(fromDir, 'node_modules', packageName, 'package.json')
  if (existsSync(direct)) {
    return realpathSync(dirname(direct))
  }
  const rootDirect = join(projectDir, 'node_modules', packageName, 'package.json')
  if (existsSync(rootDirect)) {
    return realpathSync(dirname(rootDirect))
  }
  let dir = fromDir
  while (dir !== dirname(dir)) {
    const candidate = join(dir, 'node_modules', packageName, 'package.json')
    if (existsSync(candidate)) {
      return realpathSync(dirname(candidate))
    }
    dir = dirname(dir)
  }
  const viaNode = require.resolve(`${packageName}/package.json`, { paths: [fromDir, projectDir] })
  const rootJson = findPackageRootJsonPath(packageName, dirname(viaNode))
  return realpathSync(dirname(rootJson ?? viaNode))
}

function collectRuntimeNodeModulesResources() {
  const visited = new Map()
  const visit = (pkgName, fromDir = projectDir) => {
    if (pkgName === 'electron' || visited.has(pkgName)) {
      return
    }
    let dir
    try {
      dir = resolvePackageDir(pkgName, fromDir)
    } catch {
      return
    }
    const pkgJson = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    const canonicalName = pkgJson.name ?? pkgName
    if (visited.has(canonicalName)) {
      return
    }
    visited.set(canonicalName, dir)
    for (const dep of Object.keys(pkgJson.dependencies ?? {})) {
      visit(dep, dir)
    }
  }

  for (const root of SLIM_RUNTIME_ROOTS) {
    visit(root)
  }

  const resources = []
  for (const [pkgName, dir] of visited) {
    if (pkgName.startsWith('@parcel/watcher-linux') || pkgName.startsWith('@parcel/watcher-darwin')) {
      continue
    }
    const filter = ['**/*', '!**/*.d.ts', '!**/*.map', '!**/*.pdb', '!**/*.lib', '!**/*.obj']
    if (pkgName === 'node-pty') {
      filter.push(
        '!prebuilds/darwin-*/**/*',
        '!prebuilds/linux-*/**/*',
        '!prebuilds/win32-arm64/**/*',
        '!third_party/**/*',
        '!build/**/*',
        '!deps/**/*',
        '!src/**/*'
      )
    }
    resources.push({
      from: dir,
      to: `node_modules/${pkgName}`,
      filter
    })
  }
  return resources
}

function optionalExtraResource(from, to, filter) {
  if (!existsSync(join(projectDir, from))) {
    return []
  }
  return [{ from, to, ...(filter ? { filter } : {}) }]
}

/** @type {import('electron-builder').Configuration} */
module.exports = {
  appId: 'com.nexhub.nexorca',
  productName: 'NexOrca',
  npmRebuild: false,
  buildDependenciesFromSource: false,
  publish: null,
  disableAsarIntegrity: true,
  directories: {
    buildResources: 'resources/build',
    output: 'dist-nexorca-win'
  },
  extraMetadata: {
    version: rootPkg.version
  },
  files: [
    'package.json',
    'out/package.json',
    'out/main/**/*',
    'out/preload/**/*',
    'out/renderer/**/*',
    'out/cli/**/*',
    'out/shared/**/*',
    'resources/icon.png',
    'resources/logo.svg',
    'resources/tray/**/*',
    'resources/notification-sounds/**/*',
    'resources/app-icons/**/*',
    'resources/build/icon.ico',
    'resources/build/icon.png',
    '!out/**/*.map',
    '!out/**/*.test.js',
    '!out/renderer/.vite{,/**/*}',
    '!node_modules{,/**/*}'
  ],
  asarUnpack: [
    'out/package.json',
    'out/cli/**',
    'out/shared/**',
    'out/main/worker-threads/**',
    'out/main/agent-hooks/**',
    'out/main/antigravity/**',
    'out/main/claude/**',
    'out/main/codex/**',
    'out/main/copilot/**',
    'out/main/cursor/**',
    'out/main/droid/**',
    'out/main/gemini/**',
    'out/main/grok/**',
    'out/main/hermes/**',
    'out/main/daemon/**',
    'out/main/filesystem/asar-transparent-fs.js',
    'out/main/orca-profiles/profile-index-store.js',
    'out/main/persistence/profile-state/**',
    'out/main/plugins/**',
    'out/main/environment-doctor/**',
    'out/main/skills/**',
    'out/main/startup/network-compatibility/http1-compatibility-marker.js',
    'out/main/backend/node-service-environment.js',
    'out/main/mcp-servers/agent-files/mcp-connect-bridge.js',
    'out/main/*-entry.js',
    'out/main/computer-sidecar.js',
    'out/main/chunks/node-*.js',
    'out/main/chunks/!(*.js)',
    'out/renderer/**',
    'resources/**'
  ],
  extraResources: [
    ...collectRuntimeNodeModulesResources(),
    ...optionalExtraResource('node_modules/@vscode/ripgrep-universal/bin/win32-x64', 'ripgrep/win32-x64', [
      'rg.exe'
    ]),
    ...optionalExtraResource('resources/plugins/launch', 'plugins/launch'),
    ...optionalExtraResource('resources/plugins', 'plugins', ['declarative/*.d.ts', 'types/*.d.ts']),
    ...optionalExtraResource('resources/skills', 'skills'),
    ...optionalExtraResource('resources/native-chat-visuals', 'native-chat-visuals'),
    ...optionalExtraResource('resources/onboarding/feature-wall', 'onboarding/feature-wall'),
    ...optionalExtraResource('node_modules/agent-browser/skills/agent-browser', 'skills/agent-browser'),
    ...optionalExtraResource('node_modules/agent-browser/skill-data', 'skill-data'),
    ...optionalExtraResource('resources/win32/bin/orca.cmd', 'bin/orca.cmd'),
    {
      from: 'src/shared/text/emojibase-en-shortcodes.json',
      to: 'node_modules/emojibase-data/en/shortcodes/emojibase.json'
    }
  ],
  afterPack: async (context) => {
    const resourcesDir = join(context.appOutDir, 'resources')
    const unpackedOutPkg = join(resourcesDir, 'app.asar.unpacked', 'out', 'package.json')
    if (existsSync(unpackedOutPkg)) {
      const pkg = JSON.parse(readFileSync(unpackedOutPkg, 'utf8'))
      writeFileSync(
        unpackedOutPkg,
        `${JSON.stringify({ ...pkg, version: context.packager.appInfo.version }, null, 2)}\n`
      )
    }
    const watcherDir = join(resourcesDir, 'node_modules', '@parcel')
    if (existsSync(watcherDir)) {
      for (const name of readdirSync(watcherDir)) {
        if (name.startsWith('watcher-linux') || name.startsWith('watcher-darwin')) {
          rmSync(join(watcherDir, name), { recursive: true, force: true })
        }
      }
    }
  },
  win: {
    executableName: 'NexOrca',
    icon: 'resources/build/icon.ico',
    target: [{ target: 'nsis', arch: ['x64'] }],
    signAndEditExecutable: true,
    signExecutable: false,
    verifyUpdateCodeSignature: false
  },
  nsis: {
    oneClick: false,
    allowToChangeInstallationDirectory: true,
    perMachine: false,
    artifactName: 'NexOrca-${version}-x64-slim.exe',
    shortcutName: 'NexOrca',
    uninstallDisplayName: 'NexOrca',
    createDesktopShortcut: 'always',
    installerIcon: 'resources/build/icon.ico',
    uninstallerIcon: 'resources/build/icon.ico'
  }
}
