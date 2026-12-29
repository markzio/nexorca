import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import { getMainHttpClient } from '../../network/http-client'
import { compareVersions } from './updater-fallback'
import { NEXORCA_RELEASES_URL } from '../../../shared/updater/release-channel'

const API = 'https://api.github.com/repos/markzio/nexorca'
const RELEASE_TAG = /^nexorca-v(\d+\.\d+\.\d+)-nexhub-v(\d+\.\d+\.\d+)-([0-9a-f]{12})$/

export type NexOrcaRelease = {
  appVersion: string
  version: string
  tag: string
  commit: string
  publishedAt: number
  releaseUrl: string
  installerUrl: string
}

const githubReleaseSchema = lazyZodSchema(() =>
  z.object({
    tag_name: z.string(),
    draft: z.literal(false),
    prerelease: z.literal(false),
    published_at: z.string(),
    assets: z.array(
      z.object({
        name: z.string(),
        state: z.string(),
        size: z.number(),
        browser_download_url: z.string()
      })
    )
  })
)
const comparisonSchema = lazyZodSchema(() => z.object({ status: z.string() }))

export function parseNexOrcaRelease(
  payload: unknown,
  platform: NodeJS.Platform,
  arch: string
): NexOrcaRelease {
  const parsed = githubReleaseSchema.safeParse(payload)
  if (!parsed.success) {
    throw new Error('NexOrca release metadata is invalid')
  }
  const release = parsed.data
  const tag = release.tag_name
  const match = RELEASE_TAG.exec(tag)
  const publishedAt = Date.parse(release.published_at)
  if (!match || !Number.isFinite(publishedAt)) {
    throw new Error('NexOrca release metadata is invalid')
  }
  const [, appVersion, pluginVersion, commit] = match
  const suffix =
    platform === 'win32' && arch === 'x64'
      ? 'windows-x64.exe'
      : platform === 'darwin' && (arch === 'x64' || arch === 'arm64')
        ? `macos-${arch}.dmg`
        : null
  if (!suffix) {
    throw new Error('No NexOrca installer is published for this platform')
  }
  const name = `NexOrca-${appVersion}-${suffix}`
  const installerUrl = `${NEXORCA_RELEASES_URL}/download/${tag}/${name}`
  if (
    !release.assets.some(
      (asset) =>
        asset.name === name &&
        asset.state === 'uploaded' &&
        asset.size > 0 &&
        asset.browser_download_url === installerUrl
    )
  ) {
    throw new Error('The NexOrca installer for this platform is not ready')
  }
  return {
    appVersion,
    version: `${appVersion}+nexhub.${pluginVersion}.${commit}`,
    tag,
    commit,
    publishedAt,
    releaseUrl: `${NEXORCA_RELEASES_URL}/tag/${tag}`,
    installerUrl
  }
}

async function fetchJson(path: string): Promise<unknown> {
  const response = await getMainHttpClient().fetch(`${API}${path}`, {
    headers: { Accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(15_000)
  })
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error(`NexOrca release check failed (HTTP ${response.status})`)
  }
  return response.json()
}

export async function checkNexOrcaRelease(options: {
  currentVersion: string
  currentCommit: string
  platform: NodeJS.Platform
  arch: string
}): Promise<NexOrcaRelease | null> {
  if (!/^[0-9a-f]{40}$/.test(options.currentCommit)) {
    throw new Error('NexOrca build source commit is unavailable')
  }
  const release = parseNexOrcaRelease(
    await fetchJson('/releases/latest'),
    options.platform,
    options.arch
  )
  if (
    options.currentCommit.startsWith(release.commit) ||
    compareVersions(release.appVersion, options.currentVersion) < 0
  ) {
    return null
  }
  const comparison = comparisonSchema.parse(
    await fetchJson(`/compare/${options.currentCommit}...${release.tag}?per_page=1`)
  )
  if (comparison.status === 'ahead') {
    return release
  }
  if (comparison.status === 'behind' || comparison.status === 'identical') {
    return null
  }
  throw new Error('NexOrca release is not a descendant of the installed build')
}
