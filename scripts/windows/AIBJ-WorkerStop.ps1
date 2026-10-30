# Retain the original kernel process object with query-only access. Waiting via
# Process.WaitForExit requires SYNCHRONIZE, which service-owned Workers can deny
# to the unelevated publisher even when query-limited access is available.
if (-not ('AibjQueryOnlyProcess' -as [type])) {
  Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;

public sealed class AibjQueryOnlyProcess : IDisposable {
  [DllImport("kernel32.dll", SetLastError = true)]
  private static extern SafeProcessHandle OpenProcess(uint access, bool inherit, int processId);
  [DllImport("kernel32.dll", SetLastError = true)]
  private static extern bool GetExitCodeProcess(SafeProcessHandle process, out uint code);
  [DllImport("kernel32.dll", SetLastError = true)]
  private static extern bool GetProcessTimes(SafeProcessHandle process, out long created, out long exited, out long kernel, out long user);
  private readonly SafeProcessHandle handle;

  public AibjQueryOnlyProcess(int processId) {
    handle = OpenProcess(0x1000, false, processId);
    if (handle.IsInvalid) {
      int error = Marshal.GetLastWin32Error();
      handle.Dispose();
      throw new Win32Exception(error);
    }
  }
  public bool HasExited {
    get {
      uint code;
      if (!GetExitCodeProcess(handle, out code)) throw new Win32Exception(Marshal.GetLastWin32Error());
      if (code != 259) return true;
      // 259 is both STILL_ACTIVE and a possible real exit code.
      long created, exited, kernel, user;
      if (!GetProcessTimes(handle, out created, out exited, out kernel, out user)) throw new Win32Exception(Marshal.GetLastWin32Error());
      return exited != 0;
    }
  }
  public void Dispose() { handle.Dispose(); }
  public bool IsExited() { return HasExited; }
}
'@
}

function Open-AibjProcessQueryHandle([int]$ProcessId) {
  $monitor = [AibjQueryOnlyProcess]::new($ProcessId)
  # A long-running Watcher can retain the older Add-Type class across reloads.
  # Keep its original query handle and adapt the existing exit property.
  if (-not $monitor.PSObject.Methods['IsExited']) {
    $monitor | Add-Member ScriptMethod IsExited { return $this.HasExited }
  }
  return $monitor
}

function Open-AibjProcessExitMonitor([int]$ProcessId) {
  try { return Open-AibjProcessQueryHandle $ProcessId } catch {
    # OpenProcess may race with an already completed exit. No control file has
    # been written yet; an existing process still needs verified exit monitoring.
    if (-not (Get-Process -Id $ProcessId -ErrorAction SilentlyContinue)) { return $null }
    $nativeError = $_.Exception.GetBaseException()
    if ($nativeError -isnot [ComponentModel.Win32Exception] -or $nativeError.NativeErrorCode -ne 5) { throw }
    # Some LocalSystem Workers deny even QUERY_LIMITED_INFORMATION. CIM still
    # exposes creation time; retain that birth identity instead of trusting a
    # reusable PID or treating an unreadable command line as successful exit.
    $process = Get-CimInstance Win32_Process -Filter "ProcessId = $ProcessId" -Property ProcessId, CreationDate -ErrorAction Stop
    if (-not $process) { return $null }
    if (-not $process.CreationDate) { throw "Cannot capture creation time for Worker PID $ProcessId; refusing unverified exit monitoring" }
    $monitor = [pscustomobject]@{
      ProcessId = $ProcessId
      CreationTicks = ([datetime]$process.CreationDate).ToUniversalTime().Ticks
    }
    $monitor | Add-Member ScriptMethod IsExited {
      $current = Get-CimInstance Win32_Process -Filter "ProcessId = $($this.ProcessId)" -Property ProcessId, CreationDate -ErrorAction Stop
      if (-not $current) { return $true }
      if (-not $current.CreationDate) { throw "Cannot verify creation time for Worker PID $($this.ProcessId)" }
      return ([datetime]$current.CreationDate).ToUniversalTime().Ticks -ne $this.CreationTicks
    }
    $monitor | Add-Member ScriptMethod Dispose { }
    Write-Host ("[publish] Worker PID {0}: query handle denied; monitoring CIM creation identity" -f $ProcessId)
    return $monitor
  }
}

function Write-AibjWorkerStopControl([string]$Path, [int]$ProcessId) {
  $candidate = "$Path.$([guid]::NewGuid().ToString('N')).tmp"
  try {
    Write-AibjDurableText $candidate ([string]$ProcessId)
    $retry = [Diagnostics.Stopwatch]::StartNew()
    while ($true) {
      try {
        if ([IO.File]::Exists($Path)) { [IO.File]::Replace($candidate, $Path, [NullString]::Value) }
        else { [IO.File]::Move($candidate, $Path) }
        return
      } catch [IO.IOException], [UnauthorizedAccessException] {
        if ($retry.Elapsed.TotalSeconds -ge 2) { throw }
        Start-Sleep -Milliseconds 50
      }
    }
  } finally {
    if (Test-Path -LiteralPath $candidate) { Remove-Item -LiteralPath $candidate -Force }
  }
}

function Request-AibjWorkerStop([int]$ProcessId, [string]$StopFile, [int]$TimeoutSeconds = 20, [string]$ExpectedEntryPoint = '') {
  if ($ProcessId -le 0) { return }
  if (-not $StopFile) { throw "Worker PID $ProcessId has no release stop control file" }
  $workerProcess = Open-AibjProcessExitMonitor $ProcessId
  if (-not $workerProcess) { return }
  try {
    if ($workerProcess.IsExited()) { return }
    if ($ExpectedEntryPoint -and -not (Test-AibjProcessIdentity $ProcessId $ExpectedEntryPoint)) {
      if ($workerProcess.IsExited()) { return }
      throw "Worker PID $ProcessId does not match its expected entrypoint"
    }
    Write-AibjWorkerStopControl $StopFile $ProcessId
    $stopwatch = [Diagnostics.Stopwatch]::StartNew()
    while (-not $workerProcess.IsExited()) {
      if ($stopwatch.Elapsed.TotalSeconds -ge $TimeoutSeconds) {
        throw "Worker PID $ProcessId did not stop within $TimeoutSeconds seconds"
      }
      Start-Sleep -Milliseconds 100
    }
  } finally { $workerProcess.Dispose() }
}
