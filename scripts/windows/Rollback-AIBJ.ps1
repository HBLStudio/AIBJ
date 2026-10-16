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
if ($PSVersionTable.PSVersion.Major -lt 7) { throw 'Rollback-AIBJ.ps1 requires PowerShell 7 (pwsh.exe)' }
. (Join-Path $PSScriptRoot 'AIBJ-ProcessIdentity.ps1')
if ($DrainTimeoutSeconds -lt 90 -and (-not $AllowShortDrainForDrill -or -not $SkipPreflight)) {
  throw 'DrainTimeoutSeconds below 90 requires -AllowShortDrainForDrill together with -SkipPreflight and is only for isolated drills.'
}
if ($SkipPreflight -and -not $AllowShortDrainForDrill) {
  throw 'SkipPreflight is only allowed with AllowShortDrainForDrill for isolated drills.'
}
if ($AllowShortDrainForDrill -and $DrainTimeoutSeconds -ge 90) {
  throw 'AllowShortDrainForDrill requires DrainTimeoutSeconds below 90.'
}
$publishMutex = [Threading.Mutex]::new($false, $MutexName)
try {
  $mutexAcquired = $publishMutex.WaitOne(0)
} catch [Threading.AbandonedMutexException] {
  $mutexAcquired = $true
}
if (-not $mutexAcquired) { $publishMutex.Dispose(); throw 'Another AIBJ publish or rollback is already running' }
trap {
  if ($publishMutex) {
    try { $publishMutex.ReleaseMutex() } catch { }
    $publishMutex.Dispose()
  }
  throw $_
}
$ProjectRoot = (Resolve-Path $ProjectRoot).Path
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

function Get-ChildEnvironment([hashtable]$Overrides) {
  $environment = @{}
  Get-ChildItem Env: | ForEach-Object { $environment[$_.Name] = $_.Value }
  foreach ($key in $Overrides.Keys) { $environment[$key] = [string]$Overrides[$key] }
  return $environment
}

function Get-InternalDrainToken {
  if ($env:INTERNAL_DRAIN_TOKEN) { return $env:INTERNAL_DRAIN_TOKEN }
  $envFile = Join-Path $ProjectRoot '.env'
  if (Test-Path $envFile) {
    $entry = Get-Content $envFile | Where-Object { $_ -match '^\s*INTERNAL_DRAIN_TOKEN\s*=\s*(.+?)\s*$' } | Select-Object -First 1
    if ($entry) { return (($entry -replace '^\s*INTERNAL_DRAIN_TOKEN\s*=\s*', '').Trim().Trim('"').Trim("'")) }
  }
  throw 'INTERNAL_DRAIN_TOKEN must be set in the process environment or production .env'
}

function Find-AibjProcess([string]$EntryPoint) {
  $expectedEntry = [IO.Path]::GetFullPath($EntryPoint).Replace('\', '/')
  return Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
    Where-Object {
      $command = Get-AibjProcessCommandLine ([int]$_.ProcessId)
      $command -and $command.Replace('\', '/').Contains($expectedEntry, [StringComparison]::OrdinalIgnoreCase)
    } |
    Select-Object -First 1
}

function Start-AibjProcess([string]$EntryPoint, [int]$Port, [string]$Name, [string]$WorkerStopFile = '', [string]$WorkerReadyFile = '') {
  $node = $NodeExe
  $stamp = Get-Date -Format 'yyyyMMdd-HHmmssfff'
  $logDir = Join-Path $ProjectRoot 'logs'
  $stdout = Join-Path $logDir "rollback-$Name-$stamp.out.log"
  $stderr = Join-Path $logDir "rollback-$Name-$stamp.err.log"
  $overrides = @{
    NODE_ENV = 'production'
    API_HOST = '127.0.0.1'
    API_PORT = $Port
    AIBJ_RELEASE_ID = $releaseId
    BUSINESS_DATA_DIR = (Join-Path $ProjectRoot 'data')
    AIBJ_PROCESS_OWNED_ENV = 'NODE_ENV,API_HOST,API_PORT,AIBJ_RELEASE_ID,WORKER_STOP_FILE,WORKER_READY_FILE,BUSINESS_DATA_DIR'
  }
  if ($WorkerStopFile) { $overrides.WORKER_STOP_FILE = $WorkerStopFile }
  if ($WorkerReadyFile) { $overrides.WORKER_READY_FILE = $WorkerReadyFile }
  $process = Start-Process -FilePath $node -ArgumentList $EntryPoint -WorkingDirectory $ProjectRoot -Environment (Get-ChildEnvironment $overrides) -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru -WindowStyle Hidden
  $process | Add-Member -NotePropertyName ErrorLogPath -NotePropertyValue $stderr
  return $process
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

function Wait-ApiReady([int]$Port, [System.Diagnostics.Process]$Process = $null) {
  $deadline = (Get-Date).AddSeconds($ReadyTimeoutSeconds)
  do {
    if ($Process -and -not (Test-AibjProcessRunning $Process)) {
      $tail = Get-AibjLogTail (Get-AibjProcessErrorLog $Process)
      $detail = if ($tail) { " Last stderr: $tail" } else { '' }
      throw "API process PID $($Process.Id) exited before release $releaseId became ready.$detail"
    }
    try {
      $response = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$Port/readyz" -TimeoutSec 3
      if ($response.StatusCode -eq 200) {
        $body = $response.Content | ConvertFrom-Json
        if ([string]$body.releaseId -eq $releaseId) { return }
      }
    } catch { }
    Start-Sleep -Seconds 1
  } while ((Get-Date) -lt $deadline)
  throw "API port $Port did not become ready for release $releaseId within $ReadyTimeoutSeconds seconds"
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

function Wait-ProxyReady([string]$ExpectedReleaseId = $releaseId) {
  $deadline = (Get-Date).AddSeconds($ReadyTimeoutSeconds)
  $consecutiveSuccesses = 0
  do {
    try {
      $response = Invoke-WebRequest -UseBasicParsing -Uri $ProxyHealthUrl -TimeoutSec 3
      if ($response.StatusCode -eq 200) {
        $body = $response.Content | ConvertFrom-Json
        if ([string]$body.releaseId -eq $ExpectedReleaseId) {
          Assert-ProxyRoute 'API' '/api/auth/config'
          Assert-ProxyRoute 'static web' '/'
          $consecutiveSuccesses++
          if ($consecutiveSuccesses -ge 3) {
            return
          }
        } else { $consecutiveSuccesses = 0 }
      } else {
        $consecutiveSuccesses = 0
      }
    } catch { $consecutiveSuccesses = 0 }
    Start-Sleep -Milliseconds 250
  } while ((Get-Date) -lt $deadline)
  throw "Proxy endpoint $ProxyHealthUrl did not remain ready for release $releaseId within $ReadyTimeoutSeconds seconds"
}

function Wait-WorkerReady([System.Diagnostics.Process]$WorkerProcess, [string]$ReadyFile) {
  $deadline = (Get-Date).AddSeconds($ReadyTimeoutSeconds)
  do {
    if (-not (Test-AibjProcessRunning $WorkerProcess)) {
      $tail = Get-AibjLogTail (Get-AibjProcessErrorLog $WorkerProcess)
      $detail = if ($tail) { " Last stderr: $tail" } else { '' }
      throw "Worker process PID $($WorkerProcess.Id) exited before becoming ready for release $releaseId.$detail"
    }
    try {
      $readyAgeSeconds = if (Test-Path $ReadyFile) { ((Get-Date) - (Get-Item $ReadyFile).LastWriteTime).TotalSeconds } else { [double]::PositiveInfinity }
      if ((Get-Process -Id $WorkerProcess.Id -ErrorAction SilentlyContinue) -and $readyAgeSeconds -ge -5 -and $readyAgeSeconds -le 45 -and ((Get-Content -Raw $ReadyFile).Trim() -eq [string]$WorkerProcess.Id)) { return }
    } catch { }
    Start-Sleep -Seconds 1
  } while ((Get-Date) -lt $deadline)
  throw "Worker PID $($WorkerProcess.Id) did not become ready for release $releaseId within $ReadyTimeoutSeconds seconds"
}

function Wait-AibjProcessExit([int]$ProcessId, [int]$TimeoutSeconds = 20, [string]$ExpectedEntryPoint = '') {
  if ($ProcessId -le 0) { return }
  $process = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
  if (-not $process) { return }
  if ($ExpectedEntryPoint -and -not (Test-AibjProcessIdentity $ProcessId $ExpectedEntryPoint)) {
    Write-Warning "Process PID $ProcessId no longer matches its expected entrypoint; leaving it untouched."
    return
  }
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  do {
    if (-not (Get-Process -Id $ProcessId -ErrorAction SilentlyContinue)) { return }
    if ($ExpectedEntryPoint -and -not (Test-AibjProcessIdentity $ProcessId $ExpectedEntryPoint)) {
      Write-Warning "Process PID $ProcessId changed identity while stopping; leaving it untouched."
      return
    }
    Start-Sleep -Milliseconds 250
  } while ((Get-Date) -lt $deadline)
  throw "Process PID $ProcessId did not exit within $TimeoutSeconds seconds after graceful shutdown"
}

function Request-AibjWorkerStop([int]$ProcessId, [string]$StopFile, [int]$TimeoutSeconds = 20, [string]$ExpectedEntryPoint = '') {
  if ($ProcessId -le 0) { return }
  if (-not $StopFile) { throw "Worker PID $ProcessId has no release stop control file" }
  if ($ExpectedEntryPoint -and -not (Test-AibjProcessIdentity $ProcessId $ExpectedEntryPoint)) {
    throw "Worker PID $ProcessId does not match its expected entrypoint"
  }
  Write-AibjDurableText $StopFile ([string]$ProcessId)
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Process -Id $ProcessId -ErrorAction SilentlyContinue) -and (Get-Date) -lt $deadline) {
    if ($ExpectedEntryPoint -and -not (Test-AibjProcessIdentity $ProcessId $ExpectedEntryPoint)) {
      $currentWorker = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
      try {
        if (-not $currentWorker) { break }
        $currentWorker.Refresh()
        if ($currentWorker.HasExited) { break }
      } catch { break }
      throw "Worker PID $ProcessId changed identity while stopping"
    }
    Start-Sleep -Milliseconds 250
  }
  if (Get-Process -Id $ProcessId -ErrorAction SilentlyContinue) { throw "Worker PID $ProcessId did not stop within $TimeoutSeconds seconds" }
}

function Stop-AibjApiGracefully([int]$ProcessId, [int]$Port, [string]$ExpectedEntryPoint) {
  if ($ProcessId -le 0 -or -not (Get-Process -Id $ProcessId -ErrorAction SilentlyContinue)) { return }
  if (-not (Test-AibjProcessIdentity $ProcessId $ExpectedEntryPoint)) { throw "API PID $ProcessId does not match its expected entrypoint" }
  Invoke-WebRequest -Method Post -UseBasicParsing -Uri "http://127.0.0.1:$Port/internal/drain" -Headers @{ 'x-aibj-internal-token' = $drainToken } -ContentType 'application/json' -Body '{}' -TimeoutSec 3 | Out-Null
  $deadline = (Get-Date).AddSeconds($DrainTimeoutSeconds)
  $drained = $false
  do {
    $status = Invoke-RestMethod -UseBasicParsing -Uri "http://127.0.0.1:$Port/internal/status" -Headers @{ 'x-aibj-internal-token' = $drainToken } -TimeoutSec 3
    if ([int]$status.activeRequests -eq 0) {
      $drained = $true
      break
    }
    Start-Sleep -Seconds 1
  } while ((Get-Date) -lt $deadline)
  if (-not $drained) { throw "API PID $ProcessId did not drain within $DrainTimeoutSeconds seconds" }
  Invoke-WebRequest -Method Post -UseBasicParsing -Uri "http://127.0.0.1:$Port/internal/shutdown" -Headers @{ 'x-aibj-internal-token' = $drainToken } -ContentType 'application/json' -Body '{}' -TimeoutSec 3 | Out-Null
  $exitDeadline = (Get-Date).AddSeconds($DrainTimeoutSeconds)
  while ((Get-Process -Id $ProcessId -ErrorAction SilentlyContinue) -and (Get-Date) -lt $exitDeadline) { Start-Sleep -Milliseconds 250 }
  if (Get-Process -Id $ProcessId -ErrorAction SilentlyContinue) { Wait-AibjProcessExit $ProcessId $DrainTimeoutSeconds $ExpectedEntryPoint }
}

function Write-PublishState([hashtable]$State) {
  $candidateStatePath = "$StatePath.rollback.tmp"
  Write-AibjDurableText $candidateStatePath ($State | ConvertTo-Json)
  Move-Item -Force $candidateStatePath $StatePath
}

function Write-PublishTransition([hashtable]$Transition) {
  $candidateTransitionPath = "$TransitionPath.rollback.tmp"
  Write-AibjDurableText $candidateTransitionPath ($Transition | ConvertTo-Json -Depth 10)
  Move-Item -Force $candidateTransitionPath $TransitionPath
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

$targetWorkerStopFile = Join-Path $ReleaseDir 'worker.stop'
$targetWorkerReadyFile = Join-Path $ReleaseDir 'worker.ready'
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
    & $cleanupScript -ProjectRoot $ProjectRoot -KeepReleases $KeepReleases -LogRetentionDays 7 -ProtectedReleaseDirs $protectedReleaseDirs -LogDirectories @((Join-Path $ProjectRoot 'logs'))
  } catch {
    Write-Warning "Unable to clean stale releases or logs: $($_.Exception.Message)"
  }
}

Write-Host "Rolled back proxy and backend to $ReleaseDir on API port $targetPort"
$publishMutex.ReleaseMutex()
$publishMutex.Dispose()
