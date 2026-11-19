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
  [switch]$SkipProxyCheck,
  [switch]$AllowShortDrainForDrill,
  [ValidatePattern('^(Local|Global)\\[A-Za-z0-9._-]+$')]
  [string]$MutexName = 'Global\AIBJ-Publish'
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'AIBJ-RecoverSupport.ps1')
. (Join-Path $PSScriptRoot 'AIBJ-ReleaseRuntime.ps1')
. (Join-Path $PSScriptRoot 'AIBJ-RecoverActiveRuntime.ps1')
if ($PSVersionTable.PSVersion.Major -lt 7) { throw 'Recover-AIBJActiveRelease.ps1 requires PowerShell 7 (pwsh.exe)' }
. (Join-Path $PSScriptRoot 'AIBJ-ProcessIdentity.ps1')
. (Join-Path $PSScriptRoot 'AIBJ-WorkerStop.ps1')
. (Join-Path $PSScriptRoot 'AIBJ-HostMaintenance.ps1')
if ($DrainTimeoutSeconds -lt 90 -and -not $AllowShortDrainForDrill) {
  throw 'DrainTimeoutSeconds below 90 requires -AllowShortDrainForDrill and is only for isolated drills.'
}
if ($SkipProxyCheck -and -not $AllowShortDrainForDrill) {
  throw 'SkipProxyCheck is only allowed with AllowShortDrainForDrill for isolated drills.'
}
if ($AllowShortDrainForDrill -and $DrainTimeoutSeconds -ge 90) {
  throw 'AllowShortDrainForDrill requires DrainTimeoutSeconds below 90.'
}
$ProjectRoot = (Resolve-Path $ProjectRoot).Path
$recoveryMutex = Enter-AibjHostMutex -Name $MutexName -ProjectRoot $ProjectRoot
trap {
  # New active-release processes are recorded immediately. Do not interrupt them
  # because a later recovery check fails; the next Watcher pass must retain service.
  if ($recoveryMutex) {
    try { $recoveryMutex.ReleaseMutex() } catch { }
    $recoveryMutex.Dispose()
  }
  throw $_
}

$maintenancePath = Join-Path $ProjectRoot 'deploy\maintenance.json'
if (Test-Path -LiteralPath $maintenancePath) { throw "AIBJ maintenance window is active at $maintenancePath; skip starting API and Worker" }
$nodeCommand = Get-Command $NodeExe -ErrorAction Stop
$NodeExe = [IO.Path]::GetFullPath($nodeCommand.Source)
if ($NodeExe -match '\\(?:\.cache|\.codex|AppData\\Local\\OpenAI|Program Files\\WindowsApps)\\') {
  throw "Node executable resolves to an unstable or transient runtime: $NodeExe. Pass -NodeExe with the deployment machine's stable Node.js installation path."
}
if (-not $StatePath) { $StatePath = Join-Path $ProjectRoot 'deploy\state.json' }
$transitionPath = "$StatePath.transition.json"
if (-not $CaddyConfigPath) { $CaddyConfigPath = Join-Path $ProjectRoot 'deploy\caddy\Caddyfile' }
if (-not $LogDirectory) { $LogDirectory = Join-Path $ProjectRoot 'logs' }
$LogDirectory = [IO.Path]::GetFullPath($LogDirectory)
$releaseRoot = Join-Path $ProjectRoot 'releases'
$releaseRootFull = [IO.Path]::GetFullPath($releaseRoot).TrimEnd('\') + '\'
$logDirectoryFull = $LogDirectory.TrimEnd('\') + '\'
if ($logDirectoryFull.StartsWith($releaseRootFull, [StringComparison]::OrdinalIgnoreCase)) {
  throw "Recovery logs must be outside the versioned releases directory: $releaseRootFull"
}

if (Test-Path $transitionPath) {
  $transition = Get-Content -Raw $transitionPath | ConvertFrom-Json -AsHashtable
  if (-not $transition.targetState -or -not $transition.targetState.releaseId) { throw "Publish transition is invalid: $transitionPath" }
  $configuredCaddyPath = [IO.Path]::GetFullPath($CaddyConfigPath)
  if ($transition.caddyConfigPath -and [IO.Path]::GetFullPath([string]$transition.caddyConfigPath) -ne $configuredCaddyPath) { throw "Publish transition Caddy config does not match the recovery target" }
  $configRootFull = [IO.Path]::GetFullPath((Split-Path -Parent $configuredCaddyPath)).TrimEnd('\') + '\'
  foreach ($key in @('previousConfigPath', 'candidateConfigPath')) {
    if ($transition[$key]) {
      $transitionPathValue = [IO.Path]::GetFullPath([string]$transition[$key])
      if (-not $transitionPathValue.StartsWith($configRootFull, [StringComparison]::OrdinalIgnoreCase)) { throw "Publish transition $key is outside the Caddy config directory" }
    }
  }
  Assert-TransitionState $transition.targetState 'target'
  if ($transition.previousState) { Assert-TransitionState $transition.previousState 'previous' | Out-Null }
  Restore-AibjCommittedTransitionRuntime $transition
  $targetReleaseId = [string]$transition.targetState.releaseId
  if (Test-ProxyReleaseStable $targetReleaseId) {
    $targetBusinessRoutesReady = $true
    try { Assert-ProxyBusinessRoutes } catch {
      $targetBusinessRoutesReady = $false
      $targetBusinessRouteError = $_
    }
    if ($targetBusinessRoutesReady) {
      Write-RecoveredState ([hashtable]$transition.targetState)
      Stop-TransitionRelease $transition.previousState 'Previous'
      if ($transition.candidateConfigPath -and (Test-Path ([string]$transition.candidateConfigPath))) { Remove-Item -Force ([string]$transition.candidateConfigPath) -ErrorAction SilentlyContinue }
      if ($transition.previousConfigPath -and (Test-Path ([string]$transition.previousConfigPath))) { Remove-Item -Force ([string]$transition.previousConfigPath) -ErrorAction SilentlyContinue }
      Remove-Item -Force $transitionPath
      Write-Host "Committed interrupted release transition to $targetReleaseId"
    } elseif ($transition.previousState) {
      Write-Warning "Target release $targetReleaseId is healthy but proxy business routes failed; restoring the previous release. $($targetBusinessRouteError.Exception.Message)"
      Abort-TransitionToPreviousRelease $transition
    } else {
      throw $targetBusinessRouteError
    }
  } elseif ((Get-ProxyReleaseId) -eq $targetReleaseId -and $transition.previousState) {
    Write-Warning "Target release $targetReleaseId did not become consistently ready on proxy business routes; restoring the previous release."
    Abort-TransitionToPreviousRelease $transition
  } elseif ($transition.previousState -and (Test-ProxyReleaseStable ([string]$transition.previousState.releaseId))) {
    Abort-TransitionToPreviousRelease $transition
  } elseif (-not $transition.previousState) {
    Retry-TargetProxyReload $transition
    Assert-ProxyBusinessRoutes
    Write-RecoveredState ([hashtable]$transition.targetState)
    if ($transition.candidateConfigPath -and (Test-Path ([string]$transition.candidateConfigPath))) { Remove-Item -Force ([string]$transition.candidateConfigPath) -ErrorAction SilentlyContinue }
    if ($transition.previousConfigPath -and (Test-Path ([string]$transition.previousConfigPath))) { Remove-Item -Force ([string]$transition.previousConfigPath) -ErrorAction SilentlyContinue }
    Remove-Item -Force $transitionPath
    Write-Host "Retried and committed initial release transition to $targetReleaseId"
  } else {
    throw "Publish transition is pending but proxy release is not identifiable at $ProxyHealthUrl"
  }
}

if (-not (Test-Path $StatePath)) { throw "Published state file was not found: $StatePath" }
$state = Get-Content -Raw $StatePath | ConvertFrom-Json -AsHashtable

$activeRuntime = Restore-AibjActiveRuntime $state
$releaseDir = $activeRuntime.ReleaseDir
$apiPort = [int]$state.apiPort
$activeSiteAddress = if ($state.siteAddress) { [string]$state.siteAddress } else { $SiteAddress }
$apiProcess = $activeRuntime.ApiProcess
$workerProcess = $activeRuntime.WorkerProcess

if (-not $SkipProxyCheck) {
  $activeConfigMatchesState = Test-ActiveCaddyConfigTargets
  $activeProxyMatchesState = Test-ActiveProxyRoutes
  if (-not $activeConfigMatchesState -or -not $activeProxyMatchesState) {
    Restore-ActiveProxyConfiguration (-not $activeConfigMatchesState)
  }
}

Write-RecoveredState $state
Write-Host "Recovered active release $($state.releaseId): API PID $($apiProcess.Id), Worker PID $($workerProcess.Id)"
$recoveryMutex.ReleaseMutex()
$recoveryMutex.Dispose()
