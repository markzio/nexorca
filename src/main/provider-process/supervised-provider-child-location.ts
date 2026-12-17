import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import type { AgentSessionExecutionLocation } from '../../shared/agent-session/lifecycle/agent-session-record'
import { isWindowsProcessStartTimeAvailable } from '../windows/windows-process-table'

/** Local non-WSL only; Windows uses native creation-time proof or the built-in PowerShell StartTime fallback. */
export function supportsSupervisedProviderChildLocation(
  location: AgentSessionExecutionLocation,
  hasWindowsProcessStartTimeProof: () => boolean = () =>
    isWindowsProcessStartTimeAvailable() || process.platform === 'win32'
): boolean {
  return (
    location.executionHostId === LOCAL_EXECUTION_HOST_ID &&
    location.wslDistro === null &&
    (process.platform !== 'win32' || hasWindowsProcessStartTimeProof())
  )
}
