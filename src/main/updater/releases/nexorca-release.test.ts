import { describe, expect, it, vi } from 'vitest'
import { checkNexOrcaRelease, parseNexOrcaRelease } from './nexorca-release'

const fetch = vi.hoisted(() => vi.fn<(url: string) => Promise<Response>>())
vi.mock('../../network/http-client', () => ({ getMainHttpClient: () => ({ fetch }) }))

const tag = 'nexorca-v1.4.214-nexhub-v1.0.0-e6d78b284c6c'
const base = `https://github.com/markzio/nexorca/releases/download/${tag}`
const release = {
  tag_name: tag,
  draft: false,
  prerelease: false,
  published_at: '2026-12-29T00:00:00Z',
  assets: ['windows-x64.exe', 'macos-x64.dmg', 'macos-arm64.dmg'].map((suffix) => ({
    name: `NexOrca-1.4.214-${suffix}`,
    state: 'uploaded',
    size: 100_000,
    browser_download_url: `${base}/NexOrca-1.4.214-${suffix}`
  }))
}
const installed = {
  currentVersion: '1.4.214',
  currentCommit: 'a'.repeat(40),
  platform: 'win32' as const,
  arch: 'x64'
}

describe('NexOrca releases', () => {
  it('offers only the published installer for the running platform from the NexOrca repository', () => {
    expect(parseNexOrcaRelease(release, 'win32', 'x64').installerUrl).toBe(
      `${base}/NexOrca-1.4.214-windows-x64.exe`
    )
    expect(parseNexOrcaRelease(release, 'darwin', 'x64').installerUrl).toBe(
      `${base}/NexOrca-1.4.214-macos-x64.dmg`
    )
    expect(parseNexOrcaRelease(release, 'darwin', 'arm64').installerUrl).toBe(
      `${base}/NexOrca-1.4.214-macos-arm64.dmg`
    )
    expect(() =>
      parseNexOrcaRelease({ ...release, assets: release.assets.slice(0, 2) }, 'darwin', 'arm64')
    ).toThrow('not ready')
    expect(() =>
      parseNexOrcaRelease(
        {
          ...release,
          assets: [
            {
              ...release.assets[0],
              browser_download_url:
                'https://github.com/stablyai/orca/releases/latest/download/Orca.exe'
            }
          ]
        },
        'win32',
        'x64'
      )
    ).toThrow('not ready')
    expect(() => parseNexOrcaRelease({ ...release, tag_name: 'v1.4.215' }, 'win32', 'x64')).toThrow(
      'invalid'
    )
  })

  it('recognizes a newer commit with an unchanged application version, and refuses rollback', async () => {
    fetch.mockImplementation(async (url) =>
      Response.json(url.includes('/compare/') ? { status: 'ahead' } : release)
    )
    expect((await checkNexOrcaRelease(installed))?.version).toBe(
      '1.4.214+nexhub.1.0.0.e6d78b284c6c'
    )
    expect(
      await checkNexOrcaRelease({ ...installed, currentCommit: `e6d78b284c6c${'a'.repeat(28)}` })
    ).toBeNull()
    fetch.mockImplementation(async (url) =>
      Response.json(url.includes('/compare/') ? { status: 'behind' } : release)
    )
    expect(await checkNexOrcaRelease(installed)).toBeNull()
    fetch.mockImplementation(async (url) =>
      Response.json(url.includes('/compare/') ? { status: 'diverged' } : release)
    )
    await expect(checkNexOrcaRelease(installed)).rejects.toThrow('not a descendant')
  })
})
