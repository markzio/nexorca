import { app, shell } from 'electron'
import type {
  QuitAndInstallAdmission,
  UpdateCheckOptions,
  UpdateStatus
} from '../../../shared/updater/update-status-types'
import { normalizeUpdateDelayDays, updateDelayDaysToMs } from '../../../shared/updater/update-delay'
import { compareVersions } from '../releases/updater-fallback'
import { releaseSelectionPolicy } from '../releases/updater-release-policy'
import { checkNexOrcaRelease, type NexOrcaRelease } from '../releases/nexorca-release'
import { usesNexOrcaReleases } from '../nexorca-identity'
import { UpdaterDownloadInstall } from './updater-download-install'
import {
  AUTO_UPDATE_CHECK_INTERVAL_MS,
  AUTO_UPDATE_RETRY_INTERVAL_MS,
  type UpdateInstallTrigger
} from './updater-state'
import type { ReleaseBuild, ReleaseChannel } from '../../../shared/updater/release-channel'
import type { ReleaseBuildListOptions } from '../releases/updater-release-build-cache'

export abstract class UpdaterNexOrca extends UpdaterDownloadInstall {
  private nexorcaRelease: NexOrcaRelease | null = null
  private nexorcaCheckInFlight = false
  private nexorcaUserInitiated = false
  private nexorcaIgnoreDelay = false
  private nexorcaMonitorStarted = false

  applyAutomaticUpdatesSetting(): void {
    if (usesNexOrcaReleases()) {
      this.applyNexOrcaUpdateSetting()
      return
    }
    if (!this.areBackgroundUpdateChecksEnabled()) {
      this.clearAutomaticUpdateTimers()
      this.cancelInFlightBackgroundUpdateCheck()
      return
    }
    if (this.autoUpdaterInitialized) {
      this.armAutomaticUpdateSchedules()
    }
    if (!this.isAutomaticDownloadAndInstallEnabled()) {
      return
    }
    if (this.currentStatus.state === 'downloaded' && !this.currentStatus.installing) {
      this.publishDownloadStatus(this.currentStatus)
    } else {
      this.downloadAvailableUpdateAutomatically()
    }
  }

  protected override checkForUpdatesFromMenu(options?: UpdateCheckOptions): void {
    if (usesNexOrcaReleases()) {
      this.checkNexOrcaUpdates(true, options)
      return
    }
    super.checkForUpdatesFromMenu(options)
  }

  protected override downloadUpdate(automatic = false): void {
    if (usesNexOrcaReleases()) {
      if (!automatic) {
        this.openNexOrcaInstaller()
      }
      return
    }
    super.downloadUpdate(automatic)
  }

  protected override quitAndInstall(
    trigger: UpdateInstallTrigger,
    isCurrentTeamRestart?: () => boolean
  ): QuitAndInstallAdmission {
    if (usesNexOrcaReleases()) {
      return { accepted: false, reason: 'unsupported-install' }
    }
    return super.quitAndInstall(trigger, isCurrentTeamRestart)
  }

  protected override getUpdateStatus(): UpdateStatus {
    const status = super.getUpdateStatus()
    return usesNexOrcaReleases() ? { ...status, manualInstall: true } : status
  }

  protected override async listAvailableReleaseBuilds(
    channel: ReleaseChannel,
    options?: ReleaseBuildListOptions
  ): Promise<ReleaseBuild[]> {
    if (usesNexOrcaReleases()) {
      return []
    }
    return super.listAvailableReleaseBuilds(channel, options)
  }

  protected startNexOrcaUpdates(): void {
    if (this.nexorcaMonitorStarted) {
      return
    }
    this.nexorcaMonitorStarted = true
    this.sendNexOrcaStatus({ state: 'idle' })
    this.applyNexOrcaUpdateSetting()
  }

  protected onNexOrcaTeamPolicyChanged(): void {
    this.nexorcaRelease = null
    this.sendNexOrcaStatus({ state: 'idle' })
    this.clearAutomaticUpdateTimers()
    this.applyNexOrcaUpdateSetting()
  }

  protected applyNexOrcaUpdateSetting(): void {
    if (this.isTeamUpdatesDisabled()) {
      this.nexorcaRelease = null
      this.sendNexOrcaStatus({ state: 'idle' })
    }
    if (!this.areBackgroundUpdateChecksEnabled()) {
      this.clearAutomaticUpdateTimers()
      return
    }
    if (this.nexorcaMonitorStarted && !this.autoUpdateCheckTimer) {
      this.runBackgroundUpdateCheck()
      this.scheduleAutomaticUpdateCheck(AUTO_UPDATE_CHECK_INTERVAL_MS)
    }
  }

  protected override runBackgroundUpdateCheck(nudgeId?: string | null): boolean {
    if (!usesNexOrcaReleases()) {
      return super.runBackgroundUpdateCheck(nudgeId)
    }
    if (!this.areBackgroundUpdateChecksEnabled() || this.nexorcaCheckInFlight) {
      return false
    }
    this.checkNexOrcaUpdates(false)
    return true
  }

  private checkNexOrcaUpdates(userInitiated: boolean, options?: UpdateCheckOptions): void {
    if (this.isTeamUpdatesDisabled()) {
      if (userInitiated) {
        this.sendNexOrcaStatus({
          state: 'error',
          message: 'Updates are disabled by your team',
          userInitiated
        })
      }
      return
    }
    if (options?.localBuild || options?.targetTag) {
      this.sendNexOrcaStatus({
        state: 'error',
        message: 'NexOrca publishes updates through its own stable releases',
        userInitiated
      })
      return
    }
    this.nexorcaUserInitiated ||= userInitiated
    this.nexorcaIgnoreDelay ||= Boolean(options?.ignoreUpdateDelay)
    if (this.nexorcaCheckInFlight) {
      if (userInitiated) {
        this.sendNexOrcaStatus({ state: 'checking', userInitiated: true })
      }
      return
    }
    this.nexorcaCheckInFlight = true
    this.nexorcaRelease = null
    this.delayedUpdate = null
    this.sendNexOrcaStatus({ state: 'checking', userInitiated })
    void this.fetchNexOrcaUpdate()
  }

  private async fetchNexOrcaUpdate(): Promise<void> {
    let nextCheck = AUTO_UPDATE_CHECK_INTERVAL_MS
    try {
      const release = await checkNexOrcaRelease({
        currentVersion: app.getVersion(),
        currentCommit: ORCA_BUILD_COMMIT,
        platform: process.platform,
        arch: process.arch
      })
      if (
        this.isTeamUpdatesDisabled() ||
        (!this.nexorcaUserInitiated && !this.areBackgroundUpdateChecksEnabled())
      ) {
        this.sendNexOrcaStatus({ state: 'idle' })
        return
      }
      this.recordCompletedUpdateCheck()
      const team = this.getTeamUpdatePolicy?.()
      const policy = releaseSelectionPolicy({
        team,
        variant: 'default',
        version: app.getVersion(),
        includePrerelease: false,
        ignoreDelay: this.nexorcaIgnoreDelay,
        getUpdateDelayDays: this.getUpdateDelayDays
      })
      if (
        !release ||
        (policy.minimumVersion && compareVersions(release.appVersion, policy.minimumVersion) < 0)
      ) {
        this.sendNexOrcaStatus({ state: 'not-available', userInitiated: this.nexorcaUserInitiated })
        return
      }
      const delayDays = normalizeUpdateDelayDays(policy.delayDays)
      const availableAt = release.publishedAt + updateDelayDaysToMs(delayDays)
      if (delayDays > 0 && availableAt > Date.now()) {
        this.delayedUpdate = {
          version: release.version,
          releasedAt: new Date(release.publishedAt).toISOString(),
          availableAt: new Date(availableAt).toISOString(),
          delayDays
        }
        this.sendNexOrcaStatus({ state: 'not-available', userInitiated: this.nexorcaUserInitiated })
        nextCheck = Math.min(nextCheck, Math.max(1000, availableAt - Date.now()))
        return
      }
      this.nexorcaRelease = release
      this.sendNexOrcaStatus({
        state: 'available',
        version: release.version,
        releaseUrl: release.releaseUrl,
        changelog: null
      })
    } catch (error) {
      nextCheck = AUTO_UPDATE_RETRY_INTERVAL_MS
      if (
        this.isTeamUpdatesDisabled() ||
        (!this.nexorcaUserInitiated && !this.areBackgroundUpdateChecksEnabled())
      ) {
        this.sendNexOrcaStatus({ state: 'idle' })
      } else {
        this.sendNexOrcaStatus({
          state: 'error',
          message: error instanceof Error ? error.message : String(error),
          userInitiated: this.nexorcaUserInitiated
        })
      }
    } finally {
      this.nexorcaCheckInFlight = false
      this.nexorcaUserInitiated = false
      this.nexorcaIgnoreDelay = false
      this.scheduleAutomaticUpdateCheck(nextCheck)
    }
  }

  private openNexOrcaInstaller(): void {
    if (
      this.currentStatus.state !== 'available' ||
      !this.nexorcaRelease ||
      this.isTeamUpdatesDisabled()
    ) {
      return
    }
    const release = this.nexorcaRelease
    void shell.openExternal(release.installerUrl).catch((error: unknown) => {
      if (this.nexorcaRelease === release) {
        this.sendNexOrcaStatus({ state: 'error', message: String(error), userInitiated: true })
      }
    })
  }

  private sendNexOrcaStatus(status: UpdateStatus): void {
    this.sendStatus({ ...status, manualInstall: true })
  }
}
