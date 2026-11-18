param(
  [string]$ProjectRoot = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)),
  [string]$CaddyExe = 'caddy.exe',
  [string]$NodeExe = 'node.exe',
  [string]$CaddyConfigPath = '',
  [string]$StatePath = '',
  [string]$ReleaseDir,
  [string]$SiteAddress = ':8780',
  [string]$ProxyHealthUrl = 'http://127.0.0.1:8780/readyz',
  [int]$BluePort = 8791,
  [int]$GreenPort = 8792,
  [int]$ApiPort = 0,
  [ValidateRange(5, 3600)]
  [int]$ReadyTimeoutSeconds = 60,
  [ValidateRange(5, 3600)]
  [int]$DrainTimeoutSeconds = 90,
  [ValidateRange(2, 30)]
  [int]$KeepReleases = 3,
  [switch]$SkipPreflight,
  [switch]$AllowShortDrainForDrill,
  [ValidatePattern('^(Local|Global)\\[A-Za-z0-9._-]+$')]
  [string]$MutexName = 'Global\AIBJ-Publish'
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'AIBJ-RollbackSupport.ps1')
. (Join-Path $PSScriptRoot 'AIBJ-ReleaseRuntime.ps1')
if ($PSVersionTable.PSVersion.Major -lt 7) { throw 'Rollback-AIBJ.ps1 requires PowerShell 7 (pwsh.exe)' }
. (Join-Path $PSScriptRoot 'AIBJ-ProcessIdentity.ps1')
. (Join-Path $PSScriptRoot 'AIBJ-WorkerStop.ps1')
. (Join-Path $PSScriptRoot 'AIBJ-HostMaintenance.ps1')
if ($DrainTimeoutSeconds -lt 90 -and (-not $AllowShortDrainForDrill -or -not $SkipPreflight)) {
  throw 'DrainTimeoutSeconds below 90 requires -AllowShortDrainForDrill together with -SkipPreflight and is only for isolated drills.'
}
if ($SkipPreflight -and -not $AllowShortDrainForDrill) {
  throw 'SkipPreflight is only allowed with AllowShortDrainForDrill for isolated drills.'
}
if ($AllowShortDrainForDrill -and $DrainTimeoutSeconds -ge 90) {
  throw 'AllowShortDrainForDrill requires DrainTimeoutSeconds below 90.'
}
$ProjectRoot = (Resolve-Path $ProjectRoot).Path
$publishMutex = Enter-AibjHostMutex -Name $MutexName -ProjectRoot $ProjectRoot
trap {
  if ($publishMutex) {
    try { $publishMutex.ReleaseMutex() } catch { }
    $publishMutex.Dispose()
  }
  throw $_
}
$maintenancePath = Join-Path $ProjectRoot 'deploy\maintenance.json'
if (Test-Path -LiteralPath $maintenancePath) { throw "AIBJ maintenance window is active at $maintenancePath; exit maintenance before rolling back" }
$nodeCommand = Get-Command $NodeExe -ErrorAction Stop
$NodeExe = [IO.Path]::GetFullPath($nodeCommand.Source)
if ($NodeExe -match '\\(?:\.cache|\.codex|AppData\\Local\\OpenAI|Program Files\\WindowsApps)\\') {
  throw "Node executable resolves to an unstable or transient runtime: $NodeExe. Pass -NodeExe with the deployment machine's stable Node.js installation path."
}
if (-not $CaddyConfigPath) { $CaddyConfigPath = Join-Path $ProjectRoot 'deploy\caddy\Caddyfile' }
if (-not $StatePath) { $StatePath = Join-Path $ProjectRoot 'deploy\state.json' }
$TransitionPath = "$StatePath.transition.json"
if (Test-Path $TransitionPath) { throw "An unfinished publish transition exists at $TransitionPath; recover it before rolling back again" }
if (-not $ReleaseDir) { throw 'ReleaseDir is required' }
$ReleaseDir = (Resolve-Path $ReleaseDir).Path
if (-not $SkipPreflight) {
  $preflight = Join-Path $ProjectRoot 'scripts\windows\Test-AIBJDeployment.ps1'
  $pwsh = (Get-Command pwsh.exe -ErrorAction Stop).Source
  $preflightArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $preflight, '-ProjectRoot', $ProjectRoot, '-CaddyExe', $CaddyExe, '-NodeExe', $NodeExe, '-CaddyConfigPath', $CaddyConfigPath, '-StatePath', $StatePath, '-ProxyHealthUrl', $ProxyHealthUrl, '-BluePort', $BluePort, '-GreenPort', $GreenPort, '-Operation', 'rollback')
  & $pwsh @preflightArgs
  if ($LASTEXITCODE -ne 0) { throw "Deployment preflight failed ($LASTEXITCODE)" }
}
$releaseRoot = Join-Path $ProjectRoot 'releases'
$releaseRootFull = [IO.Path]::GetFullPath($releaseRoot).TrimEnd('\') + '\'
$releaseDirFull = [IO.Path]::GetFullPath($ReleaseDir).TrimEnd('\') + '\'
if (-not $releaseDirFull.StartsWith($releaseRootFull, [StringComparison]::OrdinalIgnoreCase)) {
  throw "ReleaseDir is outside the releases directory: $ReleaseDir"
}
$releaseId = Split-Path -Leaf $ReleaseDir.TrimEnd('\')
$releaseWebDir = Join-Path $ReleaseDir 'web'
$targetApiEntry = Join-Path $ReleaseDir 'dist\api\src\index.js'
$targetWorkerEntry = Join-Path $ReleaseDir 'dist\worker\src\index.js'
if (-not (Test-Path $releaseWebDir)) { throw "Release web directory not found: $releaseWebDir" }
if (-not (Test-Path $targetApiEntry)) { throw "Release API entrypoint not found: $targetApiEntry" }
if (-not (Test-Path $targetWorkerEntry)) { throw "Release Worker entrypoint not found: $targetWorkerEntry" }
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $CaddyConfigPath), (Split-Path -Parent $StatePath), (Join-Path $ProjectRoot 'logs') | Out-Null

$oldState = if (Test-Path $StatePath) { Get-Content -Raw $StatePath | ConvertFrom-Json } else { $null }
$targetPort = $ApiPort
if ($targetPort -le 0) {
  $targetPort = if ($oldState -and $oldState.releaseDir -and ([IO.Path]::GetFullPath([string]$oldState.releaseDir).TrimEnd('\') -eq $releaseDirFull.TrimEnd('\'))) {
    [int]$oldState.apiPort
  } elseif ($oldState -and [int]$oldState.apiPort -eq $BluePort) {
    $GreenPort
  } else {
    $BluePort
  }
}
if ($targetPort -notin @($BluePort, $GreenPort)) { throw "Rollback API port must be one of $BluePort or $GreenPort" }

$targetWorkerControlDirectory = if (Test-Path -LiteralPath (Join-Path $ReleaseDir '.control') -PathType Container) { Join-Path $ReleaseDir '.control' } else { $ReleaseDir }
$targetWorkerStopFile = Join-Path $targetWorkerControlDirectory 'worker.stop'
$targetWorkerReadyFile = Join-Path $targetWorkerControlDirectory 'worker.ready'
$startedApi = $false
$startedWorker = $false
$targetApiProcess = $null
$targetWorkerProcess = $null
$candidateConfigPath = "$CaddyConfigPath.rollback.tmp"
$backupConfigPath = "$CaddyConfigPath.rollback.previous"
$hadPreviousConfig = Test-Path $CaddyConfigPath
$drainToken = Get-InternalDrainToken
$targetWasExposed = $false
$leaveTargetProcessesRunning = $false

try {
  $existingApi = Find-AibjProcess $targetApiEntry
  if ($existingApi) {
    $targetApiProcess = Get-Process -Id ([int]$existingApi.ProcessId) -ErrorAction Stop
  } else {
    $targetApiProcess = Start-AibjProcess $targetApiEntry $targetPort 'api'
    $startedApi = $true
  }
  Wait-ApiReady $targetPort $targetApiProcess

  if ($oldState -and $oldState.releaseDir -and ([IO.Path]::GetFullPath([string]$oldState.releaseDir).TrimEnd('\') -eq $releaseDirFull.TrimEnd('\'))) {
    $existingWorker = if ($oldState.workerPid -and (Test-AibjProcessIdentity ([int]$oldState.workerPid) $targetWorkerEntry)) { Get-Process -Id ([int]$oldState.workerPid) -ErrorAction SilentlyContinue } else { $null }
  } else { $existingWorker = $null }
  if ($existingWorker) {
    $targetWorkerProcess = $existingWorker
    Wait-WorkerReady $targetWorkerProcess $targetWorkerReadyFile
  } else {
    if (Test-Path $targetWorkerStopFile) { Remove-Item -Force $targetWorkerStopFile }
    if (Test-Path $targetWorkerReadyFile) { Remove-Item -Force $targetWorkerReadyFile }
    $targetWorkerProcess = Start-AibjProcess $targetWorkerEntry $targetPort 'worker' $targetWorkerStopFile $targetWorkerReadyFile
    $startedWorker = $true
    Wait-WorkerReady $targetWorkerProcess $targetWorkerReadyFile
  }

  $template = Get-Content -Raw (Join-Path $ProjectRoot 'deploy\caddy\Caddyfile.template')
  $webRoot = $releaseWebDir.Replace('\', '/')
  $config = $template.Replace('{{SITE_ADDRESS}}', $SiteAddress).Replace('{{API_PORT}}', [string]$targetPort).Replace('{{WEB_ROOT}}', $webRoot)
  $targetState = @{
    apiPort = $targetPort
    apiPid = $targetApiProcess.Id
    workerPid = $targetWorkerProcess.Id
    workerStopFile = $targetWorkerStopFile
    workerReadyFile = $targetWorkerReadyFile
    releaseDir = $ReleaseDir
    releaseId = $releaseId
    siteAddress = $SiteAddress
    publishedAt = (Get-Date).ToUniversalTime().ToString('o')
  }
  Write-PublishTransition @{
    schemaVersion = 1
    operation = 'rollback'
    phase = 'proxy_cutover'
    targetState = $targetState
    previousState = $oldState
    caddyConfigPath = $CaddyConfigPath
    previousConfigPath = $backupConfigPath
    candidateConfigPath = $candidateConfigPath
    createdAt = (Get-Date).ToUniversalTime().ToString('o')
  }
  Write-AibjDurableText $candidateConfigPath $config
  & $CaddyExe validate --config $candidateConfigPath --adapter caddyfile
  if ($LASTEXITCODE -ne 0) { throw "Caddy configuration validation failed ($LASTEXITCODE)" }
  if ($hadPreviousConfig) { Copy-Item -Force $CaddyConfigPath $backupConfigPath }
  Move-Item -Force $candidateConfigPath $CaddyConfigPath
  & $CaddyExe reload --config $CaddyConfigPath --adapter caddyfile
  if ($LASTEXITCODE -ne 0) { throw "Caddy reload failed ($LASTEXITCODE)" }
  $targetWasExposed = $true
  Wait-ProxyReady

  Write-PublishState $targetState
} catch {
  $transitionResolved = $false
  if ($targetWasExposed) { $leaveTargetProcessesRunning = $true }
  if ($hadPreviousConfig -and (Test-Path $backupConfigPath)) {
    Move-Item -Force $backupConfigPath $CaddyConfigPath
    try {
      & $CaddyExe reload --config $CaddyConfigPath --adapter caddyfile
      if ($LASTEXITCODE -ne 0) { throw "Caddy restore reload failed ($LASTEXITCODE)" }
      if ($targetWasExposed -and ($startedApi -or $startedWorker)) {
        if (-not $oldState) { throw 'Previous Caddy configuration was restored but no previous release state is available for verification.' }
        Wait-ProxyReady ([string]$oldState.releaseId)
        $leaveTargetProcessesRunning = $true
        if ($startedWorker) { Request-AibjWorkerStop $targetWorkerProcess.Id $targetWorkerStopFile $DrainTimeoutSeconds $targetWorkerEntry }
        if ($startedApi) { Stop-AibjApiGracefully $targetApiProcess.Id $targetPort $targetApiEntry }
        $leaveTargetProcessesRunning = $false
      }
      $transitionResolved = $true
    } catch {
      Write-Warning "Caddy restore or target release drain failed; retaining target processes and transition record for recovery: $($_.Exception.Message)"
    }
  } elseif (-not $hadPreviousConfig -and (Test-Path $CaddyConfigPath)) {
    Remove-Item -Force $CaddyConfigPath
    $transitionResolved = $true
  } elseif ($hadPreviousConfig -and -not $targetWasExposed) {
    $transitionResolved = $true
  }
  if (Test-Path $candidateConfigPath) { Remove-Item -Force $candidateConfigPath -ErrorAction SilentlyContinue }
  if (-not $leaveTargetProcessesRunning) {
    try {
      $leaveTargetProcessesRunning = $true
      if ($startedWorker -and $targetWorkerProcess -and (Get-Process -Id $targetWorkerProcess.Id -ErrorAction SilentlyContinue)) {
        Request-AibjWorkerStop $targetWorkerProcess.Id $targetWorkerStopFile $DrainTimeoutSeconds $targetWorkerEntry
      }
      if ($startedApi -and $targetApiProcess) { Stop-AibjApiGracefully $targetApiProcess.Id $targetPort $targetApiEntry }
      $leaveTargetProcessesRunning = $false
    } catch {
      Write-Warning "Candidate release drain failed; retaining target processes and transition record for recovery: $($_.Exception.Message)"
    }
  }
  if ($transitionResolved -and -not $leaveTargetProcessesRunning -and (Test-Path $TransitionPath)) { Remove-Item -Force $TransitionPath -ErrorAction SilentlyContinue }
  throw
}

if ($oldState -and $oldState.apiPid -and ([int]$oldState.apiPid -ne [int]$targetApiProcess.Id) -and (Get-Process -Id ([int]$oldState.apiPid) -ErrorAction SilentlyContinue)) {
  $oldApiEntry = if ($oldState.releaseDir) { Join-Path ([string]$oldState.releaseDir) 'dist\api\src\index.js' } else { '' }
  if ($oldApiEntry -and (Test-AibjProcessIdentity ([int]$oldState.apiPid) $oldApiEntry)) {
    $oldPort = [int]$oldState.apiPort
    Stop-AibjApiGracefully ([int]$oldState.apiPid) $oldPort $oldApiEntry
  } else { throw "State file API PID $($oldState.apiPid) does not match its release entrypoint; retaining transition for recovery." }
}
if ($oldState -and $oldState.workerPid -and ([int]$oldState.workerPid -ne [int]$targetWorkerProcess.Id) -and (Get-Process -Id ([int]$oldState.workerPid) -ErrorAction SilentlyContinue)) {
  $oldWorkerEntry = if ($oldState.releaseDir) { Join-Path ([string]$oldState.releaseDir) 'dist\worker\src\index.js' } else { '' }
  if ($oldWorkerEntry -and (Test-AibjProcessIdentity ([int]$oldState.workerPid) $oldWorkerEntry)) {
    Request-AibjWorkerStop ([int]$oldState.workerPid) ([string]$oldState.workerStopFile) $DrainTimeoutSeconds $oldWorkerEntry
  } else { throw "State file Worker PID $($oldState.workerPid) does not match its release entrypoint; retaining transition for recovery." }
}

if (Test-Path $backupConfigPath) { Remove-Item -Force $backupConfigPath }
if (Test-Path $TransitionPath) { Remove-Item -Force $TransitionPath -ErrorAction SilentlyContinue }

$cleanupScript = Join-Path $PSScriptRoot 'Cleanup-AIBJDisk.ps1'
if (Test-Path -LiteralPath $cleanupScript) {
  $protectedReleaseDirs = @($ReleaseDir)
  if ($oldState -and $oldState.releaseDir) { $protectedReleaseDirs += [string]$oldState.releaseDir }
  try {
    & $cleanupScript -ProjectRoot $ProjectRoot -NodeExe $NodeExe -KeepReleases $KeepReleases -LogRetentionDays 7 -ProtectedReleaseDirs $protectedReleaseDirs -LogDirectories @((Join-Path $ProjectRoot 'logs'))
  } catch {
    Write-Warning "Unable to clean stale releases or logs: $($_.Exception.Message)"
  }
}

Write-Host "Rolled back proxy and backend to $ReleaseDir on API port $targetPort"
$publishMutex.ReleaseMutex()
$publishMutex.Dispose()
