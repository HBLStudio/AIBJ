param(
  [string]$ProjectRoot = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)),
  [string]$SourceRoot = '',
  [string]$SiteAddress = ':8780',
  [string]$CaddyExe = 'caddy.exe',
  [string]$NodeExe = 'node.exe',
  [string]$CaddyConfigPath = '',
  [string]$StatePath = '',
  [string]$ProxyHealthUrl = 'http://127.0.0.1:8780/readyz',
  [int]$BluePort = 8791,
  [int]$GreenPort = 8792,
  [ValidateRange(5, 3600)]
  [int]$ReadyTimeoutSeconds = 60,
  [ValidateRange(5, 3600)]
  [int]$DrainTimeoutSeconds = 90,
  [ValidateRange(2, 30)]
  [int]$KeepReleases = 3,
  [switch]$SkipBuild,
  [switch]$SkipMigration,
  [switch]$SkipPreflight,
  [switch]$AllowShortDrainForDrill,
  [string]$ReleaseNotes = '',
  [string]$ReleaseNotesFile = '',
  [switch]$SkipNotify,
  [ValidatePattern('^(Local|Global)\\[A-Za-z0-9._-]+$')]
  [string]$MutexName = 'Global\AIBJ-Publish'
)

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'AIBJ-PublishSupport.ps1')
. (Join-Path $PSScriptRoot 'AIBJ-ReleaseRuntime.ps1')
. (Join-Path $PSScriptRoot 'AIBJ-HostCandidatePermissions.ps1')
if ($PSVersionTable.PSVersion.Major -lt 7) { throw 'Publish-AIBJ.ps1 requires PowerShell 7 (pwsh.exe)' }
. (Join-Path $PSScriptRoot 'AIBJ-ProcessIdentity.ps1')
. (Join-Path $PSScriptRoot 'AIBJ-WorkerStop.ps1')
. (Join-Path $PSScriptRoot 'AIBJ-PublishTiming.ps1')
. (Join-Path $PSScriptRoot 'AIBJ-HostMaintenance.ps1')
if ($DrainTimeoutSeconds -lt 90 -and (-not $AllowShortDrainForDrill -or -not $SkipPreflight)) {
  throw 'DrainTimeoutSeconds below 90 requires -AllowShortDrainForDrill together with -SkipPreflight and is only for isolated drills.'
}
if ($SkipPreflight -and -not $AllowShortDrainForDrill) {
  throw 'SkipPreflight is only allowed with AllowShortDrainForDrill for isolated drills.'
}
if (($SkipBuild -or $SkipMigration) -and (-not $SkipPreflight -or -not $AllowShortDrainForDrill)) {
  throw 'SkipBuild and SkipMigration are only allowed with SkipPreflight and AllowShortDrainForDrill for isolated drills.'
}
if ($AllowShortDrainForDrill -and $DrainTimeoutSeconds -ge 90) {
  throw 'AllowShortDrainForDrill requires DrainTimeoutSeconds below 90.'
}

$ProjectRoot = (Resolve-Path $ProjectRoot).Path
$SourceRoot = if ($SourceRoot) { (Resolve-Path -LiteralPath $SourceRoot).Path } else { $ProjectRoot }
$publishMutex = Enter-AibjHostMutex -Name $MutexName -ProjectRoot $ProjectRoot
trap {
  if ($script:AibjPublishStopwatch) { Write-Host ("[publish] total failed after {0:n1}s" -f $script:AibjPublishStopwatch.Elapsed.TotalSeconds) }
  if ($script:AibjCommittedReleaseId) { Write-Warning "Cutover already committed to $script:AibjCommittedReleaseId. Recover the unfinished transition; do not rerun Publish." }
  if ($publishMutex) {
    try { $publishMutex.ReleaseMutex() } catch { }
    $publishMutex.Dispose()
  }
  throw $_
}
$resolvedReleaseNotes = Resolve-AibjReleaseNotes
$maintenancePath = Join-Path $ProjectRoot 'deploy\maintenance.json'
if (Test-Path -LiteralPath $maintenancePath) { throw "AIBJ maintenance window is active at $maintenancePath; exit maintenance before publishing" }
$nodeCommand = Get-Command $NodeExe -ErrorAction Stop
$NodeExe = [IO.Path]::GetFullPath($nodeCommand.Source)
if ($NodeExe -match '\\(?:\.cache|\.codex|AppData\\Local\\OpenAI|Program Files\\WindowsApps)\\') {
  throw "Node executable resolves to an unstable or transient runtime: $NodeExe. Pass -NodeExe with the deployment machine's stable Node.js installation path."
}
$npmPath = [IO.Path]::GetFullPath((Join-Path (Split-Path -Parent $NodeExe) 'npm.cmd'))
if (-not (Test-Path -LiteralPath $npmPath -PathType Leaf)) {
  throw "npm.cmd was not found beside the selected Node.js executable: $npmPath"
}
if (-not $CaddyConfigPath) { $CaddyConfigPath = Join-Path $ProjectRoot 'deploy\caddy\Caddyfile' }
if (-not $StatePath) { $StatePath = Join-Path $ProjectRoot 'deploy\state.json' }
$TransitionPath = "$StatePath.transition.json"
if (Test-Path $TransitionPath) { throw "An unfinished publish transition exists at $TransitionPath; recover it before publishing again" }
if (-not $SkipPreflight) {
  Write-Host '[publish] preflight started'
  $preflightStopwatch = [Diagnostics.Stopwatch]::StartNew()
  $preflight = Join-Path $ProjectRoot 'scripts\windows\Test-AIBJDeployment.ps1'
  $pwsh = (Get-Command pwsh.exe -ErrorAction Stop).Source
  $preflightArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $preflight, '-ProjectRoot', $ProjectRoot, '-CaddyExe', $CaddyExe, '-NodeExe', $NodeExe, '-CaddyConfigPath', $CaddyConfigPath, '-StatePath', $StatePath, '-ProxyHealthUrl', $ProxyHealthUrl, '-BluePort', $BluePort, '-GreenPort', $GreenPort, '-Operation', 'publish')
  if (-not (Test-Path $StatePath) -and -not (Test-Path $CaddyConfigPath)) {
    $preflightArgs += @('-SkipProxyCheck', '-AllowMissingCaddyConfig')
  }
  try {
    & $pwsh @preflightArgs
    if ($LASTEXITCODE -ne 0) { throw "Deployment preflight failed ($LASTEXITCODE)" }
  } finally {
    Write-Host ("[publish] preflight finished in {0:n1}s" -f $preflightStopwatch.Elapsed.TotalSeconds)
  }
}
$releaseRoot = Join-Path $ProjectRoot 'releases'
$releaseRootFull = [IO.Path]::GetFullPath($releaseRoot).TrimEnd('\') + '\'
$timestamp = Get-Date -Format 'yyyyMMdd-HHmmssfff'
$releaseDir = Join-Path $releaseRoot $timestamp
if (Test-Path $releaseDir) {
  $timestamp = "$timestamp-$([guid]::NewGuid().ToString('N').Substring(0, 8))"
  $releaseDir = Join-Path $releaseRoot $timestamp
}
$stagingDir = Join-Path $releaseRoot ".$timestamp.staging"
$logDir = Join-Path $ProjectRoot 'logs'
New-Item -ItemType Directory -Force -Path $logDir, (Split-Path -Parent $CaddyConfigPath), (Split-Path -Parent $StatePath) | Out-Null

Invoke-Checked $npmPath @('run', 'check:config', '--', '--production')
if (-not $SkipBuild) {
  Invoke-Checked $npmPath @('run', 'build') $SourceRoot
  Invoke-Checked $npmPath @('run', 'check:bundle') $SourceRoot
}
if (-not $SkipMigration) { Invoke-BackwardCompatibleMigrations }
Invoke-StrictDatabaseHealth
$drainToken = Get-InternalDrainToken
$oldState = if (Test-Path $StatePath) { Get-Content -Raw $StatePath | ConvertFrom-Json } else { $null }
if ($oldState -and $oldState.releaseDir) {
  $oldReleaseFull = [IO.Path]::GetFullPath([string]$oldState.releaseDir).TrimEnd('\') + '\'
  if (-not $oldReleaseFull.StartsWith($releaseRootFull, [StringComparison]::OrdinalIgnoreCase)) {
    throw "State file releaseDir is outside the releases directory: $($oldState.releaseDir)"
  }
  if ($oldState.workerStopFile) {
    $oldStopFull = [IO.Path]::GetFullPath([string]$oldState.workerStopFile)
    if (-not $oldStopFull.StartsWith($oldReleaseFull, [StringComparison]::OrdinalIgnoreCase)) {
      throw "State file workerStopFile is outside the previous release directory: $($oldState.workerStopFile)"
    }
  }
}
if ($oldState -and $oldState.workerStopFile -and -not $oldState.releaseDir) {
  throw 'State file workerStopFile requires a releaseDir'
}

try {
  $stageArgs = @((Join-Path $PSScriptRoot '..\stage-release.mjs'), (Join-Path $SourceRoot 'dist'), (Join-Path $SourceRoot 'web\dist'), $stagingDir)
  if ($oldState -and $oldState.releaseDir -and (Test-Path (Join-Path ([string]$oldState.releaseDir) 'web'))) {
    $stageArgs += (Join-Path ([string]$oldState.releaseDir) 'web')
  }
  Invoke-Checked $NodeExe $stageArgs
  if (-not (Test-Path (Join-Path $stagingDir 'dist\api\src\index.js')) -or -not (Test-Path (Join-Path $stagingDir 'dist\worker\src\index.js'))) {
    throw 'Staged release is missing API or Worker entrypoint'
  }
  Invoke-Checked $NodeExe @((Join-Path $PSScriptRoot '..\release-runtime.mjs'), '--project-root', $ProjectRoot, '--source-root', $SourceRoot, '--release-dir', $stagingDir, '--node-exe', $NodeExe)
  $candidatePermissions = Invoke-AibjCandidatePermissions -ProjectRoot $ProjectRoot -ReleaseDirectory $stagingDir
  if ($candidatePermissions.Enabled -and -not (Test-Path -LiteralPath (Join-Path $stagingDir '.control') -PathType Container)) {
    throw 'Strict candidate permissions did not prepare the Worker control directory.'
  }
  Move-Item -LiteralPath $stagingDir -Destination $releaseDir
  $releaseWebDir = Join-Path $releaseDir 'web'
  if (-not $SkipPreflight) {
    Write-AibjReleaseNotes (Join-Path $releaseDir 'RELEASE_NOTES.txt') $resolvedReleaseNotes
  }
} catch {
  if (Test-Path $stagingDir) { Remove-Item -LiteralPath $stagingDir -Recurse -Force -ErrorAction SilentlyContinue }
  throw
}
$apiEntry = Join-Path $releaseDir 'dist\api\src\index.js'
$workerEntry = Join-Path $releaseDir 'dist\worker\src\index.js'
$oldApiEntry = if ($oldState -and $oldState.releaseDir) { Join-Path ([string]$oldState.releaseDir) 'dist\api\src\index.js' } else { '' }
$oldWorkerEntry = if ($oldState -and $oldState.releaseDir) { Join-Path ([string]$oldState.releaseDir) 'dist\worker\src\index.js' } else { '' }
$newWorkerControlDirectory = if ($candidatePermissions.Enabled) { Join-Path $releaseDir '.control' } else { $releaseDir }
$newWorkerStopFile = Join-Path $newWorkerControlDirectory 'worker.stop'

$oldPort = if ($oldState) { [int]$oldState.apiPort } else { $BluePort }
$newPort = if ($oldPort -eq $BluePort) { $GreenPort } else { $BluePort }
if ($oldPort -notin @($BluePort, $GreenPort)) {
  throw "State file contains an API port outside the blue/green pair: $oldPort"
}
$oldApiPid = if ($oldState) { [int]$oldState.apiPid } else { 0 }
$oldWorkerPid = if ($oldState) { [int]$oldState.workerPid } else { 0 }
Assert-PortAvailable $newPort

$newApi = Start-AibjProcess $apiEntry $newPort 'api'
$newWorker = $null
$newWorkerReadyFile = Join-Path $newWorkerControlDirectory 'worker.ready'
$leaveNewProcessesRunning = $false
$targetWasExposed = $false
$caddyConfigReplaced = $false
try {
  Invoke-AibjPublishPhase 'candidate API readiness' { Wait-ApiReady $newPort $timestamp $newApi }
  if (Test-Path $newWorkerReadyFile) { Remove-Item -Force $newWorkerReadyFile }
  $newWorker = Start-AibjProcess $workerEntry $newPort 'worker' $newWorkerStopFile $newWorkerReadyFile
  Invoke-AibjPublishPhase 'candidate Worker readiness' { Wait-WorkerReady $newWorker $newWorkerReadyFile }
  $template = Get-Content -Raw (Join-Path $ProjectRoot 'deploy\caddy\Caddyfile.template')
  $webRoot = $releaseWebDir.Replace('\', '/')
  $caddyConfig = $template.Replace('{{SITE_ADDRESS}}', $SiteAddress).Replace('{{API_PORT}}', [string]$newPort).Replace('{{WEB_ROOT}}', $webRoot)
  $candidateConfigPath = "$CaddyConfigPath.$timestamp.tmp"
  $previousConfigPath = "$CaddyConfigPath.$timestamp.previous"
  Write-AibjDurableText $candidateConfigPath $caddyConfig
  Write-PublishTransition @{
    schemaVersion = 1
    operation = 'publish'
    phase = 'proxy_cutover'
    targetState = @{
      apiPort = $newPort
      apiPid = $newApi.Id
      workerPid = $newWorker.Id
      workerStopFile = $newWorkerStopFile
      workerReadyFile = $newWorkerReadyFile
      releaseDir = $releaseDir
      releaseId = $timestamp
      siteAddress = $SiteAddress
      publishedAt = (Get-Date).ToUniversalTime().ToString('o')
    }
    previousState = $oldState
    caddyConfigPath = $CaddyConfigPath
    previousConfigPath = $previousConfigPath
    candidateConfigPath = $candidateConfigPath
    createdAt = (Get-Date).ToUniversalTime().ToString('o')
  }
  Invoke-Checked $CaddyExe @('validate', '--config', $candidateConfigPath, '--adapter', 'caddyfile')
  if (Test-Path $CaddyConfigPath) { Copy-Item -Force $CaddyConfigPath $previousConfigPath }
  Move-Item -Force $candidateConfigPath $CaddyConfigPath
  $caddyConfigReplaced = $true
  Invoke-Checked $CaddyExe @('reload', '--config', $CaddyConfigPath, '--adapter', 'caddyfile')
  $targetWasExposed = $true
  $leaveNewProcessesRunning = $true
  try {
    Invoke-AibjPublishPhase 'proxy cutover validation' { Wait-ProxyReady $timestamp }
    Write-PublishState @{
      apiPort = $newPort
      apiPid = $newApi.Id
      workerPid = $newWorker.Id
      workerStopFile = $newWorkerStopFile
      workerReadyFile = $newWorkerReadyFile
      releaseDir = $releaseDir
      releaseId = $timestamp
      siteAddress = $SiteAddress
      publishedAt = (Get-Date).ToUniversalTime().ToString('o')
    }
    $script:AibjCommittedReleaseId = $timestamp
    Write-Host "[publish] cutover committed: release=$timestamp apiPort=$newPort; finishing graceful drain"
  } catch {
    $transitionResolved = $false
    if (Test-Path $previousConfigPath) {
      Move-Item -Force $previousConfigPath $CaddyConfigPath
      try {
        Invoke-Checked $CaddyExe @('reload', '--config', $CaddyConfigPath, '--adapter', 'caddyfile')
        if (-not $oldState) { throw 'Previous Caddy configuration was restored but no previous release state is available for verification.' }
        Wait-ProxyReady ([string]$oldState.releaseId)
        if ($newWorker) { Request-AibjWorkerStop $newWorker.Id $newWorkerStopFile $DrainTimeoutSeconds $workerEntry }
        Stop-AibjApiGracefully $newApi.Id $newPort $apiEntry
        $leaveNewProcessesRunning = $false
        $transitionResolved = $true
      } catch { Write-Warning "Caddy restore or target release drain failed; retaining target processes and transition record for recovery: $($_.Exception.Message)" }
    } else {
      $leaveNewProcessesRunning = $true
      Write-Warning 'Proxy health failed during the initial publish and no previous Caddy config exists; leaving the new API and Worker plus transition record for manual recovery.'
    }
    if ($transitionResolved -and (Test-Path $TransitionPath)) { Remove-Item -Force $TransitionPath -ErrorAction SilentlyContinue }
    throw
  }
} catch {
  if ($candidateConfigPath -and (Test-Path $candidateConfigPath)) { Remove-Item -Force $candidateConfigPath -ErrorAction SilentlyContinue }
  $candidateCleanupAllowed = -not $leaveNewProcessesRunning
  if ($caddyConfigReplaced -and -not $targetWasExposed) {
    $candidateCleanupAllowed = $false
    if (Test-Path $previousConfigPath) {
      try {
        Move-Item -Force $previousConfigPath $CaddyConfigPath
        Invoke-Checked $CaddyExe @('reload', '--config', $CaddyConfigPath, '--adapter', 'caddyfile')
        if (-not $oldState) { throw 'Previous Caddy configuration was restored but no previous release state is available for verification.' }
        Wait-ProxyReady ([string]$oldState.releaseId)
        $candidateCleanupAllowed = $true
      } catch {
        Write-Warning "Caddy restore before candidate cleanup failed; retaining candidate processes and transition record for recovery: $($_.Exception.Message)"
      }
    } else {
      Write-Warning 'Caddy reload failed during the initial publish and no previous Caddy config exists; retaining candidate processes and transition record for recovery.'
    }
  }
  if ($candidateCleanupAllowed) {
    try {
      $leaveNewProcessesRunning = $true
      if ($newWorker -and (Get-Process -Id $newWorker.Id -ErrorAction SilentlyContinue)) {
        Request-AibjWorkerStop $newWorker.Id $newWorkerStopFile $DrainTimeoutSeconds $workerEntry
      }
      Stop-AibjApiGracefully $newApi.Id $newPort $apiEntry
      $leaveNewProcessesRunning = $false
      if (Test-Path $TransitionPath) { Remove-Item -Force $TransitionPath -ErrorAction SilentlyContinue }
    } catch {
      Write-Warning "Candidate release drain failed; retaining candidate processes and transition record for recovery: $($_.Exception.Message)"
    }
  }
  throw
}

if ($oldApiPid -gt 0 -and (Get-Process -Id $oldApiPid -ErrorAction SilentlyContinue)) {
  if (-not $oldApiEntry -or -not (Test-AibjProcessIdentity $oldApiPid $oldApiEntry)) {
    throw "State file API PID $oldApiPid does not match the previous release entrypoint; retaining transition for recovery."
  } else {
    Invoke-AibjPublishPhase 'old API drain' { Stop-AibjApiGracefully $oldApiPid $oldPort $oldApiEntry }
  }
}

if ($oldWorkerPid -gt 0 -and (Get-Process -Id $oldWorkerPid -ErrorAction SilentlyContinue)) {
  if (-not $oldWorkerEntry -or -not (Test-AibjProcessIdentity $oldWorkerPid $oldWorkerEntry)) {
    throw "State file Worker PID $oldWorkerPid does not match the previous release entrypoint; retaining transition for recovery."
  } else {
    Write-Host "Stopping old Worker PID $oldWorkerPid after starting new Worker PID $($newWorker.Id)"
    $oldWorkerStopFile = if ($oldState -and $oldState.workerStopFile) { [string]$oldState.workerStopFile } else { '' }
    Invoke-AibjPublishPhase 'old Worker drain' { Request-AibjWorkerStop $oldWorkerPid $oldWorkerStopFile $DrainTimeoutSeconds $oldWorkerEntry }
  }
}

if (Test-Path $previousConfigPath) { Remove-Item -Force $previousConfigPath -ErrorAction SilentlyContinue }
if (Test-Path $TransitionPath) { Remove-Item -Force $TransitionPath -ErrorAction SilentlyContinue }

$protectedReleaseDirs = @($releaseDir)
if ($oldState -and $oldState.releaseDir) { $protectedReleaseDirs += [string]$oldState.releaseDir }
Invoke-AibjPublishPhase 'release cleanup' { Invoke-AibjDiskCleanup $protectedReleaseDirs }
$releaseNotesPath = Join-Path $releaseDir 'RELEASE_NOTES.txt'
Invoke-AibjPublishPhase 'release notification' { Send-AibjReleaseNotice $timestamp $releaseNotesPath }

Write-Host "Published release: $releaseDir"
Write-Host "Active API: 127.0.0.1:$newPort (PID $($newApi.Id))"
Write-Host "New Worker PID: $($newWorker.Id)"
Write-Host ("[publish] total succeeded in {0:n1}s" -f $script:AibjPublishStopwatch.Elapsed.TotalSeconds)
$publishMutex.ReleaseMutex()
$publishMutex.Dispose()
