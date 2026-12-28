import type { NexHubEnvironment, NexHubPreloadApi } from './contracts/nexhub-types'

// The panel ↔ worker contract, declared once: every workbench call is one named request.
declare module 'orca' {
  type WorkbenchRequests = {
    [K in keyof NexHubPreloadApi as `nexhub.${K}`]: {
      input: Parameters<NexHubPreloadApi[K]>[0] extends undefined ? undefined : Parameters<NexHubPreloadApi[K]>[0]
      output: Awaited<ReturnType<NexHubPreloadApi[K]>>
    }
  }

  // oxlint-disable-next-line typescript/consistent-type-definitions -- declaration merging needs an interface
  interface PluginRequests extends WorkbenchRequests {
    /** What this Orca offers the plugin. */
    'nexhub.environment': { input: undefined; output: NexHubEnvironment }
  }

  // oxlint-disable-next-line typescript/consistent-type-definitions -- declaration merging needs an interface
  interface PluginPanelEvents {
    /** The worker finished a sync or heartbeat and the status bar text may have changed. */
    'nexhub.statusChanged': { at: string }
  }
}

export {}
