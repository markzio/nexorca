import { app } from 'electron'

// The ready foundation assigns the packaged app identity after selecting the existing user-data directory.
export function usesNexOrcaReleases(): boolean {
  return app.isPackaged && app.getName?.() === 'NexOrca'
}
