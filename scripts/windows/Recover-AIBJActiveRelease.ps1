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
if ($PSVersionTable.PSVersion.Major -lt 7) { throw 'Recover-AIBJActiveRelease.ps1 requires PowerShell 7 (pwsh.exe)' }
. (Join-Path $PSScriptRoot 'AIBJ-ProcessIdentity.ps1')
if ($DrainTimeoutSeconds -lt 90 -and -not $AllowShortDrainForDrill) {
  throw 'DrainTimeoutSeconds below 90 requires -AllowShortDrainForDrill and is only for isolated drills.'
}
if ($SkipProxyCheck -and -not $AllowShortDrainForDrill) {
  throw 'SkipProxyCheck is only allowed with AllowShortDrainForDrill for isolated drills.'
}
if ($AllowShortDrainForDrill -and $DrainTimeoutSeconds -ge 90) {
  throw 'AllowShortDrainForDrill requires DrainTimeoutSeconds below 90.'
}
$recoveryMutex = [Threading.Mutex]::new($false, $MutexName)
try {
  $mutexAcquired = $recoveryMutex.WaitOne(0)
} catch [Threading.AbandonedMutexException] {
  $mutexAcquired = $true
}
if (-not $mutexAcquired) { $recoveryMutex.Dispose(); throw 'Another AIBJ publish, rollback or recovery is already running' }
trap {
  # New active-release processes are recorded immediately. Do not interrupt them
  # because a later recovery check fails; the next Watcher pass must retain service.
  if ($recoveryMutex) {
    try { $recoveryMutex.ReleaseMutex() } catch { }
    $recoveryMutex.Dispose()
  }
  throw $_
}

$ProjectRoot = (Resolve-Path $ProjectRoot).Path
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

function Write-RecoveredState([hashtable]$State) {
  $candidateStatePath = "$StatePath.recovery.tmp"
  Write-AibjDurableText $candidateStatePath ($State | ConvertTo-Json -Depth 10)
  Move-Item -Force $candidateStatePath $StatePath
}

function Write-AibjDurableText([string]$Path, [string]$Content) {
  $encoding = [Text.ASCIIEncoding]::new()
  $stream = [IO.File]::Open($Path, [IO.FileMode]::Create, [IO.FileAccess]::Write, [IO.FileShare]::None)
  try {
    $bytes = $encoding.GetBytes($Content)
    $stream.Write($bytes, 0, $bytes.Length)
    $stream.Flush($true)
  } finally {
    $stream.Dispose()
  }
}

function Assert-RecoveredProcessExited([int]$ProcessId, [string]$EntryPoint, [System.Diagnostics.Process]$ExpectedProcess = $null) {
  if ($ProcessId -le 0) { return }
  $process = if ($ExpectedProcess) { $ExpectedProcess } else { Get-Process -Id $ProcessId -ErrorAction SilentlyContinue }
  if (-not $process) { return }
  try { $process.Refresh() } catch { return }
  if ($process.HasExited -or $process.Id -ne $ProcessId) { return }
  if (-not (Test-AibjProcessIdentity $ProcessId $EntryPoint)) { throw "Process PID $ProcessId no longer matches its expected release entrypoint" }
  throw "Process PID $ProcessId did not exit after graceful shutdown"
}

function Test-AibjLoopbackListening([int]$Port) {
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

function Stop-TransitionRelease($releaseState, [string]$Role) {
  if (-not $releaseState -or -not $releaseState.releaseDir) { return }
  $releaseDir = [IO.Path]::GetFullPath([string]$releaseState.releaseDir)
  $apiEntry = Join-Path $releaseDir 'dist\api\src\index.js'
  $workerEntry = Join-Path $releaseDir 'dist\worker\src\index.js'
  $drainToken = Get-InternalDrainToken
  $apiPid = if ($releaseState.apiPid) { [int]$releaseState.apiPid } else { 0 }
  if ($apiPid -gt 0 -and (Get-Process -Id $apiPid -ErrorAction SilentlyContinue)) {
    $apiProcess = Get-Process -Id $apiPid -ErrorAction Stop
    if (-not (Test-AibjProcessIdentity $apiPid $apiEntry)) { throw "$Role release API PID $apiPid does not match its entrypoint" }
    if (-not $drainToken) { throw "INTERNAL_DRAIN_TOKEN is required to drain $Role release during transition recovery" }
    $apiPort = [int]$releaseState.apiPort
    $httpDrainAvailable = $true
    try {
      Invoke-WebRequest -Method Post -UseBasicParsing -Uri "http://127.0.0.1:$apiPort/internal/drain" -Headers @{ 'x-aibj-internal-token' = $drainToken } -ContentType 'application/json' -Body '{}' -TimeoutSec 3 | Out-Null
    } catch {
      if (Test-AibjLoopbackListening $apiPort) {
        throw "$Role API drain request failed during transition recovery: $($_.Exception.Message)"
      }
      Write-Warning "$Role API PID $apiPid is no longer listening on 127.0.0.1:$apiPort; HTTP drain is unavailable after the listen socket closed."
      $httpDrainAvailable = $false
    }
    if ($httpDrainAvailable) {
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
          throw "$Role API drain state could not be confirmed during transition recovery: $($_.Exception.Message)"
        }
        Start-Sleep -Milliseconds 250
      } while ((Get-Date) -lt $deadline)
      if (-not $drained) { throw "$Role API did not drain within $DrainTimeoutSeconds seconds during transition recovery" }
      try {
        Invoke-WebRequest -Method Post -UseBasicParsing -Uri "http://127.0.0.1:$apiPort/internal/shutdown" -Headers @{ 'x-aibj-internal-token' = $drainToken } -ContentType 'application/json' -Body '{}' -TimeoutSec 3 | Out-Null
      } catch {
        throw "$Role API graceful shutdown request failed during transition recovery: $($_.Exception.Message)"
      }
    }
    $exitDeadline = (Get-Date).AddSeconds($DrainTimeoutSeconds)
    while ((Get-Process -Id $apiPid -ErrorAction SilentlyContinue) -and (Get-Date) -lt $exitDeadline) {
      Start-Sleep -Milliseconds 250
    }
    if (Get-Process -Id $apiPid -ErrorAction SilentlyContinue) {
      if ($httpDrainAvailable -or (Test-AibjLoopbackListening $apiPort)) {
        Assert-RecoveredProcessExited $apiPid $apiEntry $apiProcess
      } else {
        Write-Warning "$Role API PID $apiPid did not exit within $DrainTimeoutSeconds seconds but is still not listening on 127.0.0.1:$apiPort; leaving the orphan process untouched."
      }
    }
  }
  $workerPid = if ($releaseState.workerPid) { [int]$releaseState.workerPid } else { 0 }
  if ($workerPid -gt 0 -and (Get-Process -Id $workerPid -ErrorAction SilentlyContinue)) {
    $workerProcess = Get-Process -Id $workerPid -ErrorAction Stop
    if (-not (Test-AibjProcessIdentity $workerPid $workerEntry)) { throw "$Role release Worker PID $workerPid does not match its entrypoint" }
    if (-not $releaseState.workerStopFile) { throw "$Role release Worker PID $workerPid has no release stop control file" }
    Write-AibjDurableText ([string]$releaseState.workerStopFile) ([string]$workerPid)
    $deadline = (Get-Date).AddSeconds($DrainTimeoutSeconds)
    while ((Get-Process -Id $workerPid -ErrorAction SilentlyContinue) -and (Get-Date) -lt $deadline) {
      if (-not (Test-AibjProcessIdentity $workerPid $workerEntry)) {
        $currentWorker = Get-Process -Id $workerPid -ErrorAction SilentlyContinue
        try {
          if (-not $currentWorker) { break }
          $currentWorker.Refresh()
          if ($currentWorker.HasExited) { break }
        } catch { break }
        throw "$Role release Worker PID $workerPid changed identity while stopping"
      }
      Start-Sleep -Milliseconds 250
    }
    if (Get-Process -Id $workerPid -ErrorAction SilentlyContinue) { throw "$Role release Worker PID $workerPid did not stop within $DrainTimeoutSeconds seconds during transition recovery" }
    Assert-RecoveredProcessExited $workerPid $workerEntry $workerProcess
  }
}

function Get-ProxyReleaseId {
  try {
    $response = Invoke-WebRequest -UseBasicParsing -Uri $ProxyHealthUrl -TimeoutSec 5
    if ($response.StatusCode -ne 200) { return '' }
    return [string]($response.Content | ConvertFrom-Json).releaseId
  } catch { return '' }
}

function Test-ProxyReleaseStable([string]$ExpectedReleaseId) {
  $deadline = (Get-Date).AddSeconds($ReadyTimeoutSeconds)
  $consecutiveSuccesses = 0
  do {
    if ((Get-ProxyReleaseId) -eq $ExpectedReleaseId) {
      try {
        Assert-ProxyBusinessRoutes
        $consecutiveSuccesses++
        if ($consecutiveSuccesses -ge 3) { return $true }
      } catch {
        $consecutiveSuccesses = 0
      }
    } else {
      $consecutiveSuccesses = 0
    }
    Start-Sleep -Milliseconds 250
  } while ((Get-Date) -lt $deadline)
  return $false
}

function Assert-ProxyRoute([string]$Name, [string]$Path) {
  $healthUri = [Uri]$ProxyHealthUrl
  $routeUri = [UriBuilder]::new($healthUri.Scheme, $healthUri.Host, $healthUri.Port)
  $routeUri.Path = $Path
  try {
    $response = Invoke-WebRequest -UseBasicParsing -Uri $routeUri.Uri.AbsoluteUri -TimeoutSec 3
    if ($response.StatusCode -ne 200) { throw "HTTP $($response.StatusCode)" }
    if ($Path -eq '/') { Assert-ProxyStartupAssets $routeUri.Uri.AbsoluteUri }
  } catch {
    throw "Proxy $Name route check failed at $($routeUri.Uri.AbsoluteUri): $($_.Exception.Message)"
  }
}

function Assert-ProxyStartupAssets([string]$RootUrl) {
  $rootUri = [Uri]$RootUrl
  $page = Invoke-WebRequest -UseBasicParsing -Uri $rootUri.AbsoluteUri -TimeoutSec 5
  $definitions = @(
    @{ kind = 'module entry'; pattern = '<script\b(?=[^>]*\btype\s*=\s*["'']module["''])(?=[^>]*\bsrc\s*=\s*["''](?<src>[^"''\s]+)["''])[^>]*>'; contentType = '(?i)(javascript|ecmascript)'; required = $true },
    @{ kind = 'module preload'; pattern = '<link\b(?=[^>]*\brel\s*=\s*["''][^"'']*\bmodulepreload\b[^"'']*["''])(?=[^>]*\bhref\s*=\s*["''](?<src>[^"''\s]+)["''])[^>]*>'; contentType = '(?i)(javascript|ecmascript)'; required = $false },
    @{ kind = 'stylesheet'; pattern = '<link\b(?=[^>]*\brel\s*=\s*["''][^"'']*\bstylesheet\b[^"'']*["''])(?=[^>]*\bhref\s*=\s*["''](?<src>[^"''\s]+)["''])[^>]*>'; contentType = '(?i)text/css'; required = $false }
  )
  $moduleEntries = 0
  foreach ($definition in $definitions) {
    foreach ($match in [Regex]::Matches($page.Content, $definition.pattern, [Text.RegularExpressions.RegexOptions]::IgnoreCase)) {
      $assetUri = [Uri]::new($rootUri, $match.Groups['src'].Value)
      if ($assetUri.Scheme -ne $rootUri.Scheme -or $assetUri.Host -ne $rootUri.Host -or $assetUri.Port -ne $rootUri.Port) { throw "$($definition.kind) must use the same origin as the web root: $assetUri" }
      $asset = Invoke-WebRequest -UseBasicParsing -Uri $assetUri.AbsoluteUri -TimeoutSec 5
      if ($asset.StatusCode -ne 200) { throw "$($definition.kind) returned HTTP $($asset.StatusCode)" }
      $contentType = [string]$asset.Headers['Content-Type']
      if ($contentType -notmatch $definition.contentType) { throw "$($definition.kind) expected a matching content type but received '$contentType'" }
      if ($definition.required) { $moduleEntries++ }
    }
  }
  if ($moduleEntries -eq 0) { throw 'No module entry script was found in the web root response' }
}

function Assert-ProxyBusinessRoutes {
  Assert-ProxyRoute 'API' '/api/auth/config'
  Assert-ProxyRoute 'static web' '/'
}

function Assert-TransitionState($candidate, [string]$label) {
  foreach ($key in @('releaseDir', 'releaseId', 'apiPort', 'apiPid', 'workerPid', 'workerStopFile', 'workerReadyFile')) {
    if (-not $candidate[$key]) { throw "Publish transition $label must contain $key" }
  }
  $releaseDir = [IO.Path]::GetFullPath([string]$candidate.releaseDir)
  $releaseDirFull = $releaseDir.TrimEnd('\') + '\'
  if (-not $releaseDirFull.StartsWith($releaseRootFull, [StringComparison]::OrdinalIgnoreCase)) { throw "Publish transition $label releaseDir is outside the releases directory" }
  if ([int]$candidate.apiPort -notin @($BluePort, $GreenPort)) { throw "Publish transition $label API port is outside the blue/green pair" }
  foreach ($key in @('workerStopFile', 'workerReadyFile')) {
    $controlPath = [IO.Path]::GetFullPath([string]$candidate[$key])
    if (-not $controlPath.StartsWith($releaseDirFull, [StringComparison]::OrdinalIgnoreCase)) { throw "Publish transition $label $key is outside its release directory" }
  }
  return $releaseDir
}

function Restore-TransitionConfig($transition) {
  $previousConfigPath = [string]$transition.previousConfigPath
  if ($previousConfigPath -and (Test-Path $previousConfigPath)) {
    Move-Item -Force $previousConfigPath $CaddyConfigPath
    & $CaddyExe reload --config $CaddyConfigPath --adapter caddyfile
    if ($LASTEXITCODE -ne 0) { throw "Caddy restore reload failed ($LASTEXITCODE)" }
  } elseif (-not $transition.previousState -and (Test-Path $CaddyConfigPath)) {
    Remove-Item -Force $CaddyConfigPath
  }
}

function Retry-TargetProxyReload($transition) {
  if (-not (Test-Path $CaddyConfigPath)) { throw "Target Caddy configuration was not found: $CaddyConfigPath" }
  & $CaddyExe validate --config $CaddyConfigPath --adapter caddyfile
  if ($LASTEXITCODE -ne 0) { throw "Target Caddy configuration validation failed ($LASTEXITCODE)" }
  & $CaddyExe reload --config $CaddyConfigPath --adapter caddyfile
  if ($LASTEXITCODE -ne 0) { throw "Target Caddy reload failed ($LASTEXITCODE)" }
  if (-not (Test-ProxyReleaseStable ([string]$transition.targetState.releaseId))) {
    throw "Target release $([string]$transition.targetState.releaseId) did not become ready after retrying Caddy reload"
  }
}

function Abort-TransitionToPreviousRelease($transition) {
  Restore-TransitionConfig $transition
  $previousReleaseId = [string]$transition.previousState.releaseId
  if (-not (Test-ProxyReleaseStable $previousReleaseId)) {
    throw "Previous release $previousReleaseId did not become ready after restoring its Caddy configuration"
  }
  Assert-ProxyBusinessRoutes
  Stop-TransitionRelease $transition.targetState 'Target'
  if ($transition.candidateConfigPath -and (Test-Path ([string]$transition.candidateConfigPath))) { Remove-Item -Force ([string]$transition.candidateConfigPath) -ErrorAction SilentlyContinue }
  Remove-Item -Force $transitionPath
  Write-Host "Aborted interrupted release transition; retained $previousReleaseId"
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

foreach ($key in @('releaseDir', 'releaseId', 'apiPort', 'workerStopFile', 'workerReadyFile')) {
  if (-not $state[$key]) { throw "State file must contain $key for recovery" }
}
$releaseDir = [IO.Path]::GetFullPath([string]$state.releaseDir)
$releaseDirFull = $releaseDir.TrimEnd('\') + '\'
if (-not $releaseDirFull.StartsWith($releaseRootFull, [StringComparison]::OrdinalIgnoreCase)) {
  throw "State releaseDir is outside the releases directory: $($state.releaseDir)"
}
$workerStopFile = [IO.Path]::GetFullPath([string]$state.workerStopFile)
$workerReadyFile = [IO.Path]::GetFullPath([string]$state.workerReadyFile)
if (-not $workerStopFile.StartsWith($releaseDirFull, [StringComparison]::OrdinalIgnoreCase) -or -not $workerReadyFile.StartsWith($releaseDirFull, [StringComparison]::OrdinalIgnoreCase)) {
  throw 'State Worker control files are outside the active release directory'
}
$apiPort = [int]$state.apiPort
if ($apiPort -notin @($BluePort, $GreenPort)) { throw "State API port is outside the blue/green pair: $apiPort" }
$activeSiteAddress = if ($state.siteAddress) { [string]$state.siteAddress } else { $SiteAddress }
$apiEntry = Join-Path $releaseDir 'dist\api\src\index.js'
$workerEntry = Join-Path $releaseDir 'dist\worker\src\index.js'
if (-not (Test-Path $apiEntry) -or -not (Test-Path $workerEntry)) { throw "Published release is missing API or Worker entrypoint: $releaseDir" }

function Get-ChildEnvironment([hashtable]$Overrides) {
  $environment = @{}
  Get-ChildItem Env: | ForEach-Object { $environment[$_.Name] = $_.Value }
  foreach ($key in $Overrides.Keys) { $environment[$key] = [string]$Overrides[$key] }
  return $environment
}

function Assert-PortAvailable([int]$Port) {
  $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, $Port)
  try { $listener.Start() } catch { throw "Cannot recover API: port $Port is already in use" } finally { $listener.Stop() }
}

function Get-AibjLogTail([string]$Path) {
  if (-not $Path -or -not (Test-Path $Path)) { return '' }
  $lines = @(Get-Content -Path $Path -Tail 20 -ErrorAction SilentlyContinue)
  if ($lines.Count -eq 0) { return '' }
  return ($lines -join "`n")
}

function Get-AibjProcessErrorLog([System.Diagnostics.Process]$Process) {
  if ($Process -and $Process.PSObject.Properties['ErrorLogPath']) { return [string]$Process.ErrorLogPath }
  return ''
}

function Test-AibjProcessRunning([System.Diagnostics.Process]$Process) {
  if (-not $Process) { return $false }
  try { $Process.Refresh(); return -not $Process.HasExited } catch { return $false }
}

function Wait-ApiReady([int]$Port, [string]$ReleaseId, [System.Diagnostics.Process]$Process = $null) {
  $deadline = (Get-Date).AddSeconds($ReadyTimeoutSeconds)
  do {
    if ($Process -and -not (Test-AibjProcessRunning $Process)) {
      $tail = Get-AibjLogTail (Get-AibjProcessErrorLog $Process)
      $detail = if ($tail) { " Last stderr: $tail" } else { '' }
      throw "API process PID $($Process.Id) exited before release $ReleaseId became ready.$detail"
    }
    try {
      $response = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$Port/readyz" -TimeoutSec 3
      if ($response.StatusCode -eq 200 -and ([string]($response.Content | ConvertFrom-Json).releaseId -eq $ReleaseId)) { return }
    } catch { }
    Start-Sleep -Seconds 1
  } while ((Get-Date) -lt $deadline)
  throw "API port $Port did not become ready for release $ReleaseId within $ReadyTimeoutSeconds seconds"
}

function Wait-WorkerReady([System.Diagnostics.Process]$WorkerProcess, [string]$ReadyFile) {
  $deadline = (Get-Date).AddSeconds($ReadyTimeoutSeconds)
  do {
    if (-not (Test-AibjProcessRunning $WorkerProcess)) {
      $tail = Get-AibjLogTail (Get-AibjProcessErrorLog $WorkerProcess)
      $detail = if ($tail) { " Last stderr: $tail" } else { '' }
      throw "Worker process PID $($WorkerProcess.Id) exited before becoming ready for release $($state.releaseId).$detail"
    }
    try {
      $readyAgeSeconds = if (Test-Path $ReadyFile) { ((Get-Date) - (Get-Item $ReadyFile).LastWriteTime).TotalSeconds } else { [double]::PositiveInfinity }
      if ((Get-Process -Id $WorkerProcess.Id -ErrorAction SilentlyContinue) -and $readyAgeSeconds -ge -5 -and $readyAgeSeconds -le 45 -and ((Get-Content -Raw $ReadyFile).Trim() -eq [string]$WorkerProcess.Id)) { return }
    } catch { }
    Start-Sleep -Seconds 1
  } while ((Get-Date) -lt $deadline)
  throw "Worker PID $($WorkerProcess.Id) did not become ready within $ReadyTimeoutSeconds seconds"
}

function Start-AibjProcess([string]$EntryPoint, [string]$Name) {
  $node = $NodeExe
  New-Item -ItemType Directory -Force -Path $LogDirectory | Out-Null
  $stamp = Get-Date -Format 'yyyyMMdd-HHmmssfff'
  $overrides = @{
    NODE_ENV = 'production'
    API_HOST = '127.0.0.1'
    API_PORT = $apiPort
    AIBJ_RELEASE_ID = [string]$state.releaseId
    BUSINESS_DATA_DIR = (Join-Path $ProjectRoot 'data')
    AIBJ_PROCESS_OWNED_ENV = 'NODE_ENV,API_HOST,API_PORT,AIBJ_RELEASE_ID,WORKER_STOP_FILE,WORKER_READY_FILE,BUSINESS_DATA_DIR'
  }
  if ($Name -eq 'worker') {
    $overrides.WORKER_STOP_FILE = $workerStopFile
    $overrides.WORKER_READY_FILE = $workerReadyFile
  }
  $stderr = Join-Path $LogDirectory "recovery-$Name-$stamp.err.log"
  $process = Start-Process -FilePath $node -ArgumentList $EntryPoint -WorkingDirectory $ProjectRoot -Environment (Get-ChildEnvironment $overrides) -RedirectStandardOutput (Join-Path $LogDirectory "recovery-$Name-$stamp.out.log") -RedirectStandardError $stderr -PassThru -WindowStyle Hidden
  $process | Add-Member -NotePropertyName ErrorLogPath -NotePropertyValue $stderr
  return $process
}

function Test-ActiveCaddyConfigTargets {
  if (-not (Test-Path $CaddyConfigPath)) { return $false }
  try {
    $normalizedConfig = (Get-Content -Raw $CaddyConfigPath).Replace('\', '/')
    $expectedWebRoot = ([IO.Path]::GetFullPath((Join-Path $releaseDir 'web'))).Replace('\', '/')
    $expectedApiTarget = "127.0.0.1:$apiPort"
    return $normalizedConfig.Contains($expectedWebRoot, [StringComparison]::OrdinalIgnoreCase) -and $normalizedConfig.Contains($expectedApiTarget, [StringComparison]::OrdinalIgnoreCase)
  } catch {
    return $false
  }
}

function Test-ActiveProxyRoutes {
  if ((Get-ProxyReleaseId) -ne [string]$state.releaseId) { return $false }
  try {
    Assert-ProxyBusinessRoutes
    return $true
  } catch {
    Write-Warning "Active proxy business route check failed: $($_.Exception.Message)"
    return $false
  }
}

function Restore-ActiveProxyConfiguration([bool]$RewriteConfig) {
  $candidateConfigPath = "$CaddyConfigPath.recovery.tmp"
  $previousConfigPath = "$CaddyConfigPath.recovery.previous"
  $hadPreviousConfig = Test-Path $CaddyConfigPath
  $failureMessage = ''
  try {
    if ($RewriteConfig) {
      $templatePath = Join-Path $ProjectRoot 'deploy\caddy\Caddyfile.template'
      if (-not (Test-Path $templatePath)) { throw "Caddy template was not found: $templatePath" }
      $webRoot = ([IO.Path]::GetFullPath((Join-Path $releaseDir 'web'))).Replace('\', '/')
      $config = (Get-Content -Raw $templatePath).Replace('{{SITE_ADDRESS}}', $activeSiteAddress).Replace('{{API_PORT}}', [string]$apiPort).Replace('{{WEB_ROOT}}', $webRoot)
      Write-AibjDurableText $candidateConfigPath $config
      & $CaddyExe validate --config $candidateConfigPath --adapter caddyfile
      if ($LASTEXITCODE -ne 0) { throw "Active Caddy configuration validation failed ($LASTEXITCODE)" }
      if ($hadPreviousConfig) { Copy-Item -Force $CaddyConfigPath $previousConfigPath }
      Move-Item -Force $candidateConfigPath $CaddyConfigPath
    }
    & $CaddyExe reload --config $CaddyConfigPath --adapter caddyfile
    if ($LASTEXITCODE -ne 0) { throw "Active Caddy configuration reload failed ($LASTEXITCODE)" }
    if (-not (Test-ProxyReleaseStable ([string]$state.releaseId))) {
      throw "Proxy did not become stable for active release $($state.releaseId)"
    }
    Assert-ProxyBusinessRoutes
    if (Test-Path $previousConfigPath) { Remove-Item -Force $previousConfigPath }
    Write-Host "Reconciled proxy to active release $($state.releaseId)"
  } catch {
    $failureMessage = $_.Exception.Message
    if ($RewriteConfig -and $hadPreviousConfig -and (Test-Path $previousConfigPath)) {
      Move-Item -Force $previousConfigPath $CaddyConfigPath
      try {
        & $CaddyExe reload --config $CaddyConfigPath --adapter caddyfile
        if ($LASTEXITCODE -ne 0) { throw "Caddy restore reload failed ($LASTEXITCODE)" }
      } catch {
        Write-Warning "Active Caddy config restore failed: $($_.Exception.Message)"
      }
    }
    throw "Active proxy reconciliation failed: $failureMessage"
  } finally {
    if (Test-Path $candidateConfigPath) { Remove-Item -Force $candidateConfigPath -ErrorAction SilentlyContinue }
    if (Test-Path $previousConfigPath) { Remove-Item -Force $previousConfigPath -ErrorAction SilentlyContinue }
  }
}

$apiProcess = $null
$apiPid = if ($state.apiPid) { [int]$state.apiPid } else { 0 }
if ($apiPid -gt 0 -and (Get-Process -Id $apiPid -ErrorAction SilentlyContinue)) {
  if (-not (Test-AibjProcessIdentity $apiPid $apiEntry)) { throw "State API PID $apiPid does not match the active release entrypoint" }
  $apiProcess = Get-Process -Id $apiPid -ErrorAction Stop
} else {
  Assert-PortAvailable $apiPort
  $apiProcess = Start-AibjProcess $apiEntry 'api'
  $state.apiPid = $apiProcess.Id
  Write-RecoveredState $state
}
Wait-ApiReady $apiPort ([string]$state.releaseId) $apiProcess

$workerProcess = $null
$workerPid = if ($state.workerPid) { [int]$state.workerPid } else { 0 }
if ($workerPid -gt 0 -and (Get-Process -Id $workerPid -ErrorAction SilentlyContinue)) {
  if (-not (Test-AibjProcessIdentity $workerPid $workerEntry)) { throw "State Worker PID $workerPid does not match the active release entrypoint" }
  $workerProcess = Get-Process -Id $workerPid -ErrorAction Stop
  Wait-WorkerReady $workerProcess $workerReadyFile
} else {
  if (Test-Path $workerStopFile) { Remove-Item -Force $workerStopFile }
  if (Test-Path $workerReadyFile) { Remove-Item -Force $workerReadyFile }
  $workerProcess = Start-AibjProcess $workerEntry 'worker'
  $state.workerPid = $workerProcess.Id
  Write-RecoveredState $state
  Wait-WorkerReady $workerProcess $workerReadyFile
}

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
