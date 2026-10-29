param(
  [string]$ProjectRoot = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)),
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
if ($PSVersionTable.PSVersion.Major -lt 7) { throw 'Publish-AIBJ.ps1 requires PowerShell 7 (pwsh.exe)' }
. (Join-Path $PSScriptRoot 'AIBJ-ProcessIdentity.ps1')
. (Join-Path $PSScriptRoot 'AIBJ-WorkerStop.ps1')
. (Join-Path $PSScriptRoot 'AIBJ-PublishTiming.ps1')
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
function Resolve-AibjReleaseNotes {
  if ($SkipPreflight) { return '' }
  if ($ReleaseNotes -and $ReleaseNotesFile) {
    throw 'Pass only one of -ReleaseNotes or -ReleaseNotesFile'
  }
  $text = ''
  if ($ReleaseNotesFile) {
    $notesPath = $ReleaseNotesFile
    if (-not [IO.Path]::IsPathRooted($notesPath)) {
      $notesPath = Join-Path $ProjectRoot $notesPath
    }
    if (-not (Test-Path -LiteralPath $notesPath -PathType Leaf)) {
      throw "Release notes file was not found: $ReleaseNotesFile"
    }
    $text = [IO.File]::ReadAllText((Resolve-Path -LiteralPath $notesPath)).Trim()
  } else {
    $text = ([string]$ReleaseNotes).Trim()
  }
  if (-not $text) {
    throw 'Production publish requires -ReleaseNotes or -ReleaseNotesFile with the user-facing changelog for Feishu release notice.'
  }
  return $text
}
$publishMutex = [Threading.Mutex]::new($false, $MutexName)
try {
  $mutexAcquired = $publishMutex.WaitOne(0)
} catch [Threading.AbandonedMutexException] {
  $mutexAcquired = $true
}
if (-not $mutexAcquired) { $publishMutex.Dispose(); throw 'Another AIBJ publish is already running' }
trap {
  if ($script:AibjPublishStopwatch) { Write-Host ("[publish] total failed after {0:n1}s" -f $script:AibjPublishStopwatch.Elapsed.TotalSeconds) }
  if ($script:AibjCommittedReleaseId) { Write-Warning "Cutover already committed to $script:AibjCommittedReleaseId. Recover the unfinished transition; do not rerun Publish." }
  if ($publishMutex) {
    try { $publishMutex.ReleaseMutex() } catch { }
    $publishMutex.Dispose()
  }
  throw $_
}
$ProjectRoot = (Resolve-Path $ProjectRoot).Path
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

function Invoke-Checked([string]$FilePath, [string[]]$ArgumentList, [string]$WorkingDirectory = $ProjectRoot) {
  $stopwatch = [Diagnostics.Stopwatch]::StartNew()
  $commandLabel = Split-Path -Leaf $FilePath
  if ($ArgumentList.Count -ge 2 -and $ArgumentList[0] -eq 'run') { $commandLabel += " run $($ArgumentList[1])" }
  elseif ($ArgumentList.Count -gt 0 -and $ArgumentList[0] -like '*.mjs') { $commandLabel += ' ' + (Split-Path -Leaf $ArgumentList[0]) }
  Write-Host "[publish] $commandLabel started"
  Push-Location $WorkingDirectory
  try {
    & $FilePath @ArgumentList
    if ($LASTEXITCODE -ne 0) { throw "Command failed ($LASTEXITCODE): $FilePath $($ArgumentList -join ' ')" }
  } finally {
    Pop-Location
    $stopwatch.Stop()
    Write-Host ("[publish] {0} finished in {1:n1}s" -f $commandLabel, $stopwatch.Elapsed.TotalSeconds)
  }
}

function Invoke-StrictDatabaseHealth {
  $previous = [Environment]::GetEnvironmentVariable('VERIFY_DB_STRICT_SYNC', 'Process')
  $previousPendingMigrationAllowance = [Environment]::GetEnvironmentVariable('VERIFY_DB_ALLOW_PENDING_COMPATIBLE_MIGRATIONS', 'Process')
  $previousSummary = [Environment]::GetEnvironmentVariable('VERIFY_DB_SUMMARY', 'Process')
  $previousReport = [Environment]::GetEnvironmentVariable('VERIFY_DB_REPORT_PATH', 'Process')
  try {
    [Environment]::SetEnvironmentVariable('VERIFY_DB_STRICT_SYNC', '1', 'Process')
    [Environment]::SetEnvironmentVariable('VERIFY_DB_ALLOW_PENDING_COMPATIBLE_MIGRATIONS', '1', 'Process')
    [Environment]::SetEnvironmentVariable('VERIFY_DB_SUMMARY', '1', 'Process')
    if (-not $previousReport) {
      [Environment]::SetEnvironmentVariable('VERIFY_DB_REPORT_PATH', (Join-Path $ProjectRoot ".tmp\publish-db-$timestamp.json"), 'Process')
    }
    Invoke-Checked $npmPath @('run', 'db:verify')
    Write-Host "[publish] full database report: $([Environment]::GetEnvironmentVariable('VERIFY_DB_REPORT_PATH', 'Process'))"
  } finally {
    [Environment]::SetEnvironmentVariable('VERIFY_DB_STRICT_SYNC', $previous, 'Process')
    [Environment]::SetEnvironmentVariable('VERIFY_DB_ALLOW_PENDING_COMPATIBLE_MIGRATIONS', $previousPendingMigrationAllowance, 'Process')
    [Environment]::SetEnvironmentVariable('VERIFY_DB_SUMMARY', $previousSummary, 'Process')
    [Environment]::SetEnvironmentVariable('VERIFY_DB_REPORT_PATH', $previousReport, 'Process')
  }
}

function Invoke-BackwardCompatibleMigrations {
  $previous = [Environment]::GetEnvironmentVariable('AIBJ_ALLOW_DESTRUCTIVE_MIGRATIONS', 'Process')
  try {
    [Environment]::SetEnvironmentVariable('AIBJ_ALLOW_DESTRUCTIVE_MIGRATIONS', '0', 'Process')
    Invoke-Checked $npmPath @('run', 'db:migrate')
  } finally {
    [Environment]::SetEnvironmentVariable('AIBJ_ALLOW_DESTRUCTIVE_MIGRATIONS', $previous, 'Process')
  }
}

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

function Invoke-AibjHttpGet([string]$Url, [int]$TimeoutSeconds = 3) {
  $client = [Net.Http.HttpClient]::new()
  $client.Timeout = [TimeSpan]::FromSeconds([Math]::Max(1, $TimeoutSeconds))
  try {
    $response = $client.GetAsync($Url).GetAwaiter().GetResult()
    $content = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
    return [pscustomobject]@{ StatusCode = [int]$response.StatusCode; Content = $content }
  } finally {
    $client.Dispose()
  }
}

function Wait-ApiReady([int]$Port, [string]$ExpectedReleaseId, [System.Diagnostics.Process]$Process = $null) {
  $deadline = (Get-Date).AddSeconds($ReadyTimeoutSeconds)
  do {
    if ($Process -and -not (Test-AibjProcessRunning $Process)) {
      $tail = Get-AibjLogTail (Get-AibjProcessErrorLog $Process)
      $detail = if ($tail) { " Last stderr: $tail" } else { '' }
      throw "API process PID $($Process.Id) exited before release $ExpectedReleaseId became ready.$detail"
    }
    try {
      $response = Invoke-AibjHttpGet "http://127.0.0.1:$Port/readyz" 3
      if ($response.StatusCode -eq 200) {
        $body = $response.Content | ConvertFrom-Json
        if ([string]$body.releaseId -eq $ExpectedReleaseId) { return }
      }
    } catch { }
    Start-Sleep -Seconds 1
  } while ((Get-Date) -lt $deadline)
  throw "API port $Port did not become ready within $ReadyTimeoutSeconds seconds"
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

function Wait-ProxyReady([string]$ExpectedReleaseId) {
  $deadline = (Get-Date).AddSeconds($ReadyTimeoutSeconds)
  $consecutiveSuccesses = 0
  do {
    try {
      $response = Invoke-AibjHttpGet $ProxyHealthUrl 3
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
  throw "Proxy endpoint $ProxyHealthUrl did not remain ready for release $ExpectedReleaseId within $ReadyTimeoutSeconds seconds"
}

function Wait-WorkerReady([System.Diagnostics.Process]$WorkerProcess, [string]$ReadyFile) {
  $deadline = (Get-Date).AddSeconds($ReadyTimeoutSeconds)
  do {
    if (-not (Test-AibjProcessRunning $WorkerProcess)) {
      $tail = Get-AibjLogTail (Get-AibjProcessErrorLog $WorkerProcess)
      $detail = if ($tail) { " Last stderr: $tail" } else { '' }
      throw "Worker process PID $($WorkerProcess.Id) exited before becoming ready.$detail"
    }
    try {
      $readyAgeSeconds = if (Test-Path $ReadyFile) { ((Get-Date) - (Get-Item $ReadyFile).LastWriteTime).TotalSeconds } else { [double]::PositiveInfinity }
      if ((Get-Process -Id $WorkerProcess.Id -ErrorAction SilentlyContinue) -and $readyAgeSeconds -ge -5 -and $readyAgeSeconds -le 45 -and ((Get-Content -Raw $ReadyFile).Trim() -eq [string]$WorkerProcess.Id)) { return }
    } catch { }
    Start-Sleep -Seconds 1
  } while ((Get-Date) -lt $deadline)
  throw "Worker PID $($WorkerProcess.Id) did not become ready within $ReadyTimeoutSeconds seconds"
}

function Assert-PortAvailable([int]$Port) {
  $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, $Port)
  try {
    $listener.Start()
  } catch {
    throw "API target port $Port is already in use"
  } finally {
    $listener.Stop()
  }
}

function Start-AibjProcess([string]$EntryPoint, [int]$Port, [string]$Name, [string]$WorkerStopFile = '', [string]$WorkerReadyFile = '') {
  $node = $NodeExe
  $stdout = Join-Path $logDir "$Name-$timestamp.out.log"
  $stderr = Join-Path $logDir "$Name-$timestamp.err.log"
  $overrides = @{
    NODE_ENV = 'production'
    API_HOST = '127.0.0.1'
    API_PORT = $Port
    AIBJ_RELEASE_ID = $timestamp
    BUSINESS_DATA_DIR = (Join-Path $ProjectRoot 'data')
    AIBJ_PROCESS_OWNED_ENV = 'NODE_ENV,API_HOST,API_PORT,AIBJ_RELEASE_ID,WORKER_STOP_FILE,WORKER_READY_FILE,BUSINESS_DATA_DIR'
  }
  if ($WorkerStopFile) { $overrides.WORKER_STOP_FILE = $WorkerStopFile }
  if ($WorkerReadyFile) { $overrides.WORKER_READY_FILE = $WorkerReadyFile }
  $environment = Get-ChildEnvironment $overrides
  $process = Start-Process -FilePath $node -ArgumentList $EntryPoint -WorkingDirectory $ProjectRoot -Environment $environment -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru -WindowStyle Hidden
  $process | Add-Member -NotePropertyName ErrorLogPath -NotePropertyValue $stderr
  return $process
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
    $process = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
    if (-not $process) { return }
    if ($ExpectedEntryPoint -and -not (Test-AibjProcessIdentity $ProcessId $ExpectedEntryPoint)) {
      Write-Warning "Process PID $ProcessId changed identity while stopping; leaving it untouched."
      return
    }
    Start-Sleep -Milliseconds 250
  } while ((Get-Date) -lt $deadline)
  throw "Process PID $ProcessId did not exit within $TimeoutSeconds seconds after graceful shutdown"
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
  $candidateStatePath = "$StatePath.$timestamp.tmp"
  Write-AibjDurableText $candidateStatePath ($State | ConvertTo-Json)
  Move-Item -Force $candidateStatePath $StatePath
}

function Write-PublishTransition([hashtable]$Transition) {
  $candidateTransitionPath = "$TransitionPath.$timestamp.tmp"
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

function Invoke-AibjDiskCleanup([string[]]$ProtectedReleaseDirs) {
  $cleanupScript = Join-Path $PSScriptRoot 'Cleanup-AIBJDisk.ps1'
  if (-not (Test-Path -LiteralPath $cleanupScript)) {
    Write-Warning "Disk cleanup script was not found: $cleanupScript"
    return
  }
  try {
    & $cleanupScript -ProjectRoot $ProjectRoot -KeepReleases $KeepReleases -LogRetentionDays 7 -ProtectedReleaseDirs $ProtectedReleaseDirs -LogDirectories @($logDir)
  } catch {
    Write-Warning "Unable to clean stale releases or logs: $($_.Exception.Message)"
  }
}

function Write-AibjReleaseNotes([string]$Path, [string]$Content) {
  $encoding = [Text.UTF8Encoding]::new($false)
  [IO.File]::WriteAllText($Path, $Content, $encoding)
}

function Send-AibjReleaseNotice([string]$ReleaseId, [string]$NotesPath) {
  if ($SkipPreflight) { return }
  if ($SkipNotify) {
    Write-Output "Skipped notify of release $ReleaseId"
    return
  }
  try {
    Invoke-Checked $npmPath @('run', 'notify:release', '--', '--release-id', $ReleaseId, '--notes-file', $NotesPath)
  } catch {
    Write-Warning "Published, but Feishu release notice failed: $($_.Exception.Message)"
    Write-Warning "Retry: npm.cmd run notify:release -- --release-id $ReleaseId --notes-file `"$NotesPath`""
  }
}

Invoke-Checked $npmPath @('run', 'check:config', '--', '--production')
if (-not $SkipBuild) { Invoke-Checked $npmPath @('run', 'build') }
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
  $stageArgs = @((Join-Path $PSScriptRoot '..\stage-release.mjs'), (Join-Path $ProjectRoot 'dist'), (Join-Path $ProjectRoot 'web\dist'), $stagingDir)
  if ($oldState -and $oldState.releaseDir -and (Test-Path (Join-Path ([string]$oldState.releaseDir) 'web'))) {
    $stageArgs += (Join-Path ([string]$oldState.releaseDir) 'web')
  }
  Invoke-Checked $NodeExe $stageArgs
  if (-not (Test-Path (Join-Path $stagingDir 'dist\api\src\index.js')) -or -not (Test-Path (Join-Path $stagingDir 'dist\worker\src\index.js'))) {
    throw 'Staged release is missing API or Worker entrypoint'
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
$newWorkerStopFile = Join-Path $releaseDir 'worker.stop'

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
$newWorkerReadyFile = Join-Path $releaseDir 'worker.ready'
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
