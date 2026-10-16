param(
  [string]$ProjectRoot = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)),
  [string]$StatePath = '',
  [string]$NodeExe = 'node.exe',
  [ValidateRange(5, 3600)]
  [int]$DrainTimeoutSeconds = 90,
  [ValidatePattern('^(Local|Global)\\[A-Za-z0-9._-]+$')]
  [string]$MutexName = 'Global\AIBJ-Publish',
  [string]$WatcherServiceName = 'AIBJ-Watcher',
  [string]$Reason = 'exclusive-maintenance'
)

$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSVersion.Major -lt 7) { throw 'Enter-AIBJMaintenance.ps1 requires PowerShell 7 (pwsh.exe)' }
. (Join-Path $PSScriptRoot 'AIBJ-ProcessIdentity.ps1')
$ProjectRoot = (Resolve-Path $ProjectRoot).Path
if (-not $StatePath) { $StatePath = Join-Path $ProjectRoot 'deploy\state.json' }
$StatePath = [IO.Path]::GetFullPath($StatePath)
$maintenancePath = [IO.Path]::GetFullPath((Join-Path $ProjectRoot 'deploy\maintenance.json'))

$mutex = [Threading.Mutex]::new($false, $MutexName)
try {
  $mutexAcquired = $mutex.WaitOne(0)
} catch [Threading.AbandonedMutexException] {
  $mutexAcquired = $true
}
if (-not $mutexAcquired) { $mutex.Dispose(); throw 'Another AIBJ publish, rollback, recovery or maintenance is already running' }
trap {
  if ($mutex) {
    try { $mutex.ReleaseMutex() } catch { }
    $mutex.Dispose()
  }
  throw $_
}

function Write-AibjDurableText([string]$Path, [string]$Content) {
  $encoding = [Text.UTF8Encoding]::new($false)
  $directory = Split-Path -Parent $Path
  if ($directory -and -not (Test-Path -LiteralPath $directory)) {
    New-Item -ItemType Directory -Force -Path $directory | Out-Null
  }
  $stream = [IO.File]::Open($Path, [IO.FileMode]::Create, [IO.FileAccess]::Write, [IO.FileShare]::None)
  try {
    $bytes = $encoding.GetBytes($Content)
    $stream.Write($bytes, 0, $bytes.Length)
    $stream.Flush($true)
  } finally {
    $stream.Dispose()
  }
}

function Test-AibjLoopbackListening([int]$Port) {
  if ($Port -le 0) { return $false }
  $client = [Net.Sockets.TcpClient]::new()
  try {
    $async = $client.BeginConnect([Net.IPAddress]::Loopback, $Port, $null, $null)
    $ok = $async.AsyncWaitHandle.WaitOne(1000, $false)
    if (-not $ok) { return $false }
    $client.EndConnect($async)
    return $true
  } catch {
    return $false
  } finally {
    $client.Dispose()
  }
}

function Get-InternalDrainToken {
  if ($env:INTERNAL_DRAIN_TOKEN) { return $env:INTERNAL_DRAIN_TOKEN }
  $envFile = Join-Path $ProjectRoot '.env'
  if (Test-Path $envFile) {
    $entry = Get-Content $envFile | Where-Object { $_ -match '^\s*INTERNAL_DRAIN_TOKEN\s*=\s*(.+?)\s*$' } | Select-Object -First 1
    if ($entry) { return (($entry -replace '^\s*INTERNAL_DRAIN_TOKEN\s*=\s*', '').Trim().Trim('"').Trim("'")) }
  }
  return ''
}

function Stop-AibjService([string]$Name) {
  if (-not $Name) { return }
  $service = Get-Service -Name $Name -ErrorAction SilentlyContinue
  if (-not $service) { return }
  if ($service.Status -eq 'Stopped') { return }
  Stop-Service -Name $Name -ErrorAction Stop
  $deadline = (Get-Date).AddSeconds([Math]::Max(120, $DrainTimeoutSeconds + 30))
  do {
    $service.Refresh()
    if ($service.Status -eq 'Stopped') { return }
    Start-Sleep -Seconds 1
  } while ((Get-Date) -lt $deadline)
  throw "Service $Name did not stop within the maintenance drain window"
}

$payload = [ordered]@{
  enteredAt = (Get-Date).ToUniversalTime().ToString('o')
  reason = $Reason
  enteredBy = 'Enter-AIBJMaintenance.ps1'
  drainTimeoutSeconds = $DrainTimeoutSeconds
}
Write-AibjDurableText $maintenancePath ($payload | ConvertTo-Json -Depth 5)
Write-Host "Wrote maintenance window marker at $maintenancePath"

Stop-AibjService $WatcherServiceName

$state = $null
if (Test-Path -LiteralPath $StatePath) {
  try { $state = Get-Content -Raw -LiteralPath $StatePath | ConvertFrom-Json } catch { throw "Active state could not be read: $StatePath" }
}

if ($state -and $state.releaseDir) {
  $releaseDir = [IO.Path]::GetFullPath([string]$state.releaseDir)
  $apiEntry = Join-Path $releaseDir 'dist\api\src\index.js'
  $workerEntry = Join-Path $releaseDir 'dist\worker\src\index.js'
  $apiPid = if ($state.apiPid) { [int]$state.apiPid } else { 0 }
  $apiPort = if ($state.apiPort) { [int]$state.apiPort } else { 0 }
  $workerPid = if ($state.workerPid) { [int]$state.workerPid } else { 0 }
  $workerStopFile = [string]$state.workerStopFile
  $drainToken = Get-InternalDrainToken

  if ($apiPid -gt 0 -and (Get-Process -Id $apiPid -ErrorAction SilentlyContinue)) {
    if (-not (Test-AibjProcessIdentity $apiPid $apiEntry)) { throw "API PID $apiPid does not match its expected entrypoint" }
    if (Test-AibjLoopbackListening $apiPort) {
      if (-not $drainToken) { throw 'INTERNAL_DRAIN_TOKEN is required to drain API during maintenance' }
      try {
        Invoke-WebRequest -Method Post -UseBasicParsing -Uri "http://127.0.0.1:$apiPort/internal/drain" -Headers @{ 'x-aibj-internal-token' = $drainToken } -ContentType 'application/json' -Body '{}' -TimeoutSec 3 | Out-Null
      } catch {
        if (Test-AibjLoopbackListening $apiPort) { throw "API drain request failed during maintenance: $($_.Exception.Message)" }
      }
      $deadline = (Get-Date).AddSeconds($DrainTimeoutSeconds)
      $drained = $false
      do {
        try {
          $status = Invoke-RestMethod -UseBasicParsing -Uri "http://127.0.0.1:$apiPort/internal/status" -Headers @{ 'x-aibj-internal-token' = $drainToken } -TimeoutSec 3
          if ([int]$status.activeRequests -eq 0) {
            $drained = $true
            break
          }
        } catch {
          if (-not (Test-AibjLoopbackListening $apiPort)) {
            $drained = $true
            break
          }
        }
        Start-Sleep -Seconds 1
      } while ((Get-Date) -lt $deadline)
      if (-not $drained) { throw "API PID $apiPid did not drain within $DrainTimeoutSeconds seconds" }
      try {
        Invoke-WebRequest -Method Post -UseBasicParsing -Uri "http://127.0.0.1:$apiPort/internal/shutdown" -Headers @{ 'x-aibj-internal-token' = $drainToken } -ContentType 'application/json' -Body '{}' -TimeoutSec 3 | Out-Null
      } catch {
        if (Test-AibjLoopbackListening $apiPort) { throw "API shutdown request failed during maintenance: $($_.Exception.Message)" }
      }
    }
    $exitDeadline = (Get-Date).AddSeconds($DrainTimeoutSeconds)
    while ((Get-Process -Id $apiPid -ErrorAction SilentlyContinue) -and (Get-Date) -lt $exitDeadline) { Start-Sleep -Milliseconds 250 }
    $apiProcess = Get-Process -Id $apiPid -ErrorAction SilentlyContinue
    if ($apiProcess) {
      if (Test-AibjLoopbackListening $apiPort) {
        throw "API PID $apiPid is still listening on $apiPort after drain wait; refusing to force-stop a live listener"
      }
      if (-not (Test-AibjProcessIdentity $apiPid $apiEntry)) {
        throw "API PID $apiPid no longer matches its expected entrypoint; leaving it untouched"
      }
      Stop-Process -InputObject $apiProcess -Force -ErrorAction SilentlyContinue
      Write-Warning "Stopped non-listening API orphan PID $apiPid after maintenance drain wait"
    }
  }

  if ($workerPid -gt 0 -and (Get-Process -Id $workerPid -ErrorAction SilentlyContinue)) {
    if (-not (Test-AibjProcessIdentity $workerPid $workerEntry)) { throw "Worker PID $workerPid does not match its expected entrypoint" }
    if (-not $workerStopFile) { throw "Worker PID $workerPid has no release stop control file" }
    Write-AibjDurableText $workerStopFile ([string]$workerPid)
    $deadline = (Get-Date).AddSeconds($DrainTimeoutSeconds)
    while ((Get-Process -Id $workerPid -ErrorAction SilentlyContinue) -and (Get-Date) -lt $deadline) {
      if (-not (Test-AibjProcessIdentity $workerPid $workerEntry)) { throw "Worker PID $workerPid changed identity while stopping" }
      Start-Sleep -Milliseconds 250
    }
    $workerProcess = Get-Process -Id $workerPid -ErrorAction SilentlyContinue
    if ($workerProcess) {
      if (-not (Test-AibjProcessIdentity $workerPid $workerEntry)) { throw "Worker PID $workerPid no longer matches its expected entrypoint; leaving it untouched" }
      Stop-Process -InputObject $workerProcess -Force -ErrorAction SilentlyContinue
      Write-Warning "Stopped Worker PID $workerPid after maintenance drain wait"
    }
  }
}

try { $mutex.ReleaseMutex() } catch { }
$mutex.Dispose()
$mutex = $null
Write-Host "Maintenance window is active. Apply exclusive migrations with AIBJ_ALLOW_DESTRUCTIVE_MIGRATIONS=1, then run Exit-AIBJMaintenance.ps1."
