# Shared by Publish/Rollback/Recover/preflight/runtime/cleanup.
# Unelevated CIM Win32_Process.CommandLine is often empty for higher-integrity
# or LocalSystem-started processes. NtQueryInformationProcess class 60
# (ProcessCommandLineInformation) can still return the command line.

if (-not ('AibjNativeProcessInfo' -as [type])) {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class AibjNativeProcessInfo {
  [DllImport("ntdll.dll")]
  private static extern int NtQueryInformationProcess(
    IntPtr processHandle,
    int processInformationClass,
    IntPtr processInformation,
    uint processInformationLength,
    out uint returnLength
  );

  [DllImport("kernel32.dll", SetLastError = true)]
  private static extern IntPtr OpenProcess(uint desiredAccess, bool inheritHandle, int processId);

  [DllImport("kernel32.dll", SetLastError = true)]
  private static extern bool CloseHandle(IntPtr handle);

  public static string GetCommandLine(int processId) {
    if (processId <= 0) { return ""; }
    IntPtr handle = OpenProcess(0x1000, false, processId);
    if (handle == IntPtr.Zero) { return ""; }
    try {
      uint needed;
      NtQueryInformationProcess(handle, 60, IntPtr.Zero, 0, out needed);
      if (needed == 0 || needed > 1024 * 1024) { return ""; }
      IntPtr buffer = Marshal.AllocHGlobal((int)needed);
      try {
        uint returned;
        int status = NtQueryInformationProcess(handle, 60, buffer, needed, out returned);
        if (status != 0) { return ""; }
        short length = Marshal.ReadInt16(buffer, 0);
        if (length <= 0) { return ""; }
        IntPtr str = Marshal.ReadIntPtr(buffer, IntPtr.Size);
        if (str == IntPtr.Zero) { return ""; }
        string value = Marshal.PtrToStringUni(str, length / 2);
        return value ?? "";
      } finally {
        Marshal.FreeHGlobal(buffer);
      }
    } finally {
      CloseHandle(handle);
    }
  }
}
'@
}

function Get-AibjProcessCommandLine([int]$ProcessId) {
  if ($ProcessId -le 0) { return '' }
  try {
    $process = Get-CimInstance Win32_Process -Filter "ProcessId = $ProcessId" -ErrorAction SilentlyContinue
    $command = if ($process) { [string]$process.CommandLine } else { '' }
    if ($command) { return $command }
  } catch { }
  try {
    return [string][AibjNativeProcessInfo]::GetCommandLine($ProcessId)
  } catch {
    return ''
  }
}

function Test-AibjProcessIdentity([int]$ProcessId, [string]$EntryPoint) {
  if ($ProcessId -le 0 -or -not $EntryPoint) { return $false }
  $process = Get-CimInstance Win32_Process -Filter "ProcessId = $ProcessId" -ErrorAction SilentlyContinue
  if (-not $process -or $process.Name -ine 'node.exe') { return $false }
  $command = Get-AibjProcessCommandLine $ProcessId
  $expectedEntry = [IO.Path]::GetFullPath($EntryPoint).Replace('\', '/')
  if ($command) { return $command.Replace('\', '/').Contains($expectedEntry, [StringComparison]::OrdinalIgnoreCase) }

  # LocalSystem children can hide both CIM and NtQuery command lines from an
  # unelevated publisher. Correlate the PID with release-owned readiness
  # evidence instead of accepting an unreadable process blindly.
  $releaseDir = Split-Path -Parent (Split-Path -Parent (Split-Path -Parent (Split-Path -Parent $EntryPoint)))
  if (-not (Test-Path -LiteralPath $releaseDir -PathType Container)) { return $false }
  $releaseId = Split-Path -Leaf $releaseDir
  $workerReadyFile = Join-Path $releaseDir 'worker.ready'
  if (Test-Path -LiteralPath $workerReadyFile -PathType Leaf) {
    try {
      if ((Get-Content -Raw -LiteralPath $workerReadyFile).Trim() -eq [string]$ProcessId) { return $true }
    } catch { }
  }
  try {
    $listeners = @(Get-NetTCPConnection -State Listen -OwningProcess $ProcessId -ErrorAction Stop | Select-Object -ExpandProperty LocalPort -Unique)
    foreach ($port in $listeners) {
      try {
        $response = Invoke-WebRequest -NoProxy -UseBasicParsing -Uri "http://127.0.0.1:$port/readyz" -TimeoutSec 5
        $body = $response.Content | ConvertFrom-Json
        if ($response.StatusCode -eq 200 -and [string]$body.releaseId -eq $releaseId) { return $true }
      } catch { }
    }
  } catch { }
  return $false
}
