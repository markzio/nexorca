import { runProcess } from '@orca/process-host'
import { windowsPowerShellPath } from '@orca/process-host/windows-system-binary'
import type { WindowsProcessRow } from './windows-process-table'

/** CIM fallback for hosts without a usable native binding, including older relay deployments. Windows 11/1486-process measurement: 1.36s and 4.8MiB, bounded at 3s/8MiB. */

const WINDOWS_CIM_QUERY_TIMEOUT_MS = 3_000
const WINDOWS_CIM_MAX_OUTPUT_BYTES = 8 * 1024 * 1024

const WITHHELD_COMMAND_LINE_IMAGE = 'lsass.exe'

// CommandLine may contain CR/LF; JSON prevents arguments from masquerading as list-form row fields.
// #25582: never select lsass's CommandLine; its row comes from a query without it.
const POWERSHELL_PROCESS_QUERY =
  '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; & { ' +
  'Get-CimInstance -ClassName Win32_Process -Property CommandLine,Name,ParentProcessId,ProcessId,CreationDate ' +
  `-Filter "Name <> '${WITHHELD_COMMAND_LINE_IMAGE}'"; ` +
  'Get-CimInstance -ClassName Win32_Process -Property Name,ParentProcessId,ProcessId,CreationDate ' +
  `-Filter "Name = '${WITHHELD_COMMAND_LINE_IMAGE}'" } | ` +
  'Select-Object CommandLine,Name,ParentProcessId,ProcessId,CreationDate | ' +
  'ConvertTo-Json -Compress'

type CimProcessRow = {
  CommandLine?: unknown
  Name?: unknown
  ParentProcessId?: unknown
  ProcessId?: unknown
  CreationDate?: unknown
}

function fieldAsString(value: unknown): string {
  if (typeof value === 'string') {
    return value
  }
  return value === null || value === undefined ? '' : String(value)
}

function fieldAsNumber(value: unknown): number {
  if (typeof value === 'number') {
    return value
  }
  return typeof value === 'string' ? Number.parseInt(value, 10) : Number.NaN
}

export function parseWindowsCreationDateMs(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return Math.round(value)
  }
  if (typeof value !== 'string') {
    return undefined
  }
  const trimmed = value.trim()
  if (!trimmed) {
    return undefined
  }
  const dotNetMatch = /^\/Date\((\d+)(?:[+-]\d{4})?\)\/$/.exec(trimmed)
  if (dotNetMatch) {
    const ms = Number(dotNetMatch[1])
    return Number.isSafeInteger(ms) && ms > 0 ? ms : undefined
  }
  const parsed = Date.parse(trimmed)
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : undefined
}

export function parseWindowsCimProcessRows(stdout: string): WindowsProcessRow[] | null {
  const trimmed = stdout.trim()
  if (!trimmed) {
    return []
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return null
  }
  const items = Array.isArray(parsed) ? parsed : [parsed]
  return items.flatMap((item) => {
    if (!item || typeof item !== 'object') {
      return []
    }
    const row = item as CimProcessRow
    const pid = fieldAsNumber(row.ProcessId)
    const ppid = fieldAsNumber(row.ParentProcessId)
    if (!Number.isFinite(pid) || !Number.isFinite(ppid)) {
      return []
    }
    const name = fieldAsString(row.Name)
    const creationTimeMs = parseWindowsCreationDateMs(row.CreationDate)
    // Omit unused working sets to limit an already expensive scan.
    return [
      {
        pid,
        ppid,
        name,
        command: fieldAsString(row.CommandLine) || name,
        ...(creationTimeMs !== undefined ? { creationTimeMs } : {})
      }
    ]
  })
}

const WINDOWS_START_TIME_TIMEOUT_MS = 5_000
const WINDOWS_START_TIME_MAX_OUTPUT_BYTES = 64 * 1024

/** Lightweight PowerShell StartTime fallback when @vscode/windows-process-tree is absent. */
export async function readWindowsProcessStartTimesWithPowerShell(
  pids: readonly number[]
): Promise<Map<number, number | null>> {
  const validPids = [
    ...new Set(pids.filter((pid) => Number.isSafeInteger(pid) && pid > 0 && pid <= 0xffffffff))
  ]
  const observed = new Map<number, number | null>(pids.map((pid) => [pid, null]))
  if (validPids.length === 0) {
    return observed
  }
  const command =
    '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; ' +
    `Get-Process -Id ${validPids.join(',')} -ErrorAction SilentlyContinue | ` +
    `ForEach-Object { try { '{0} {1}' -f $_.Id, ([DateTimeOffset]$_.StartTime.ToUniversalTime()).ToUnixTimeMilliseconds() } catch {} }`
  try {
    const result = await runProcess({
      program: windowsPowerShellPath(),
      args: ['-NoProfile', '-NonInteractive', '-Command', command],
      timeoutMs: WINDOWS_START_TIME_TIMEOUT_MS,
      maxOutputBytes: WINDOWS_START_TIME_MAX_OUTPUT_BYTES
    })
    if (result.timedOut || result.code !== 0) {
      return observed
    }
    for (const line of result.stdout.split(/\r?\n/)) {
      const match = /^\s*(\d+)\s+(\d+)\s*$/.exec(line)
      if (!match) {
        continue
      }
      const pid = Number(match[1])
      const ms = Number(match[2])
      if (Number.isSafeInteger(pid) && Number.isSafeInteger(ms) && ms > 0 && observed.has(pid)) {
        observed.set(pid, ms)
      }
    }
  } catch {
    // Missing start time stays null (indeterminate), never false proof of process exit.
  }
  return observed
}

/** Reject failures: an empty table would falsely prove process trees dead. */
export async function readWindowsProcessRowsWithCim(): Promise<WindowsProcessRow[]> {
  const result = await runProcess({
    program: windowsPowerShellPath(),
    args: ['-NoProfile', '-NonInteractive', '-Command', POWERSHELL_PROCESS_QUERY],
    timeoutMs: WINDOWS_CIM_QUERY_TIMEOUT_MS,
    maxOutputBytes: WINDOWS_CIM_MAX_OUTPUT_BYTES
  })
  if (result.timedOut || result.code !== 0) {
    throw new Error(
      `windows process table CIM scan failed (code=${result.code} timedOut=${result.timedOut})`
    )
  }
  const rows = parseWindowsCimProcessRows(result.stdout)
  if (!rows || rows.length === 0) {
    throw new Error('windows process table CIM scan returned no rows')
  }
  return rows
}
