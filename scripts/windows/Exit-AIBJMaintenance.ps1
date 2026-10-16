param(
  [string]$ProjectRoot = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)),
  [string]$SiteAddress = ':8780',
  [string]$StatePath = '',
  [string]$CaddyExe = 'caddy.exe',
  [string]$NodeExe = 'node.exe',
  [string]$CaddyConfigPath = '',
  [string]$LogDirectory = '',
  [string]$ProxyHealthUrl = 'http://127.0.0.1:8780/readyz',
  [int]$BluePort = 8791,
  [int]$GreenPort = 8792,
  [ValidateRange(5, 3600)]
  [int]$ReadyTimeoutSeconds = 60,
  [ValidateRange(5, 3600)]
  [int]$DrainTimeoutSeconds = 90,
  [ValidatePattern('^(Local|Global)\\[A-Za-z0-9._-]+$')]
  [string]$MutexName = 'Global\AIBJ-Publish',
  [string]$CaddyServiceName = 'AIBJ-Caddy',
  [string]$WatcherServiceName = 'AIBJ-Watcher'
)

$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSVersion.Major -lt 7) { throw 'Exit-AIBJMaintenance.ps1 requires PowerShell 7 (pwsh.exe)' }
$ProjectRoot = (Resolve-Path $ProjectRoot).Path
if (-not $StatePath) { $StatePath = Join-Path $ProjectRoot 'deploy\state.json' }
$StatePath = [IO.Path]::GetFullPath($StatePath)
$maintenancePath = [IO.Path]::GetFullPath((Join-Path $ProjectRoot 'deploy\maintenance.json'))
if (-not (Test-Path -LiteralPath $maintenancePath)) { throw "No active AIBJ maintenance window at $maintenancePath" }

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

Remove-Item -LiteralPath $maintenancePath -Force
Write-Host "Removed maintenance window marker at $maintenancePath"
try { $mutex.ReleaseMutex() } catch { }
$mutex.Dispose()
$mutex = $null

function Start-AibjService([string]$Name) {
  if (-not $Name) { return }
  $service = Get-Service -Name $Name -ErrorAction SilentlyContinue
  if (-not $service) {
    Write-Warning "Service $Name was not found; skip start"
    return
  }
  if ($service.Status -eq 'Running') { return }
  Start-Service -Name $Name -ErrorAction Stop
  $deadline = (Get-Date).AddSeconds($ReadyTimeoutSeconds)
  do {
    $service.Refresh()
    if ($service.Status -eq 'Running') { return }
    Start-Sleep -Seconds 1
  } while ((Get-Date) -lt $deadline)
  throw "Service $Name did not become Running"
}

Start-AibjService $CaddyServiceName

$recoveryScript = Join-Path $ProjectRoot 'scripts\windows\Recover-AIBJActiveRelease.ps1'
if (-not (Test-Path -LiteralPath $recoveryScript)) { throw "Active release recovery script was not found: $recoveryScript" }
$pwsh = (Get-Command pwsh.exe -ErrorAction Stop).Source
$recoveryArgs = @(
  '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $recoveryScript,
  '-ProjectRoot', $ProjectRoot,
  '-SiteAddress', $SiteAddress,
  '-StatePath', $StatePath,
  '-CaddyExe', $CaddyExe,
  '-NodeExe', $NodeExe,
  '-BluePort', $BluePort,
  '-GreenPort', $GreenPort,
  '-ReadyTimeoutSeconds', $ReadyTimeoutSeconds,
  '-DrainTimeoutSeconds', $DrainTimeoutSeconds,
  '-MutexName', $MutexName
)
if ($CaddyConfigPath) { $recoveryArgs += @('-CaddyConfigPath', $CaddyConfigPath) }
if ($LogDirectory) { $recoveryArgs += @('-LogDirectory', $LogDirectory) }
if ($ProxyHealthUrl) { $recoveryArgs += @('-ProxyHealthUrl', $ProxyHealthUrl) }
& $pwsh @recoveryArgs
if ($LASTEXITCODE -ne 0) { throw "Active release recovery failed after exiting maintenance ($LASTEXITCODE)" }

Start-AibjService $WatcherServiceName
Write-Host 'Maintenance window closed. Caddy, API, Worker and Watcher should be running.'
