param(
  [string]$ProjectRoot = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)),
  [string]$SiteAddress = ':8780',
  [string]$StatePath = '',
  [string]$CaddyExe = 'caddy.exe',
  [string]$NodeExe = 'node.exe',
  [string]$CaddyConfigPath = '',
  [string]$LogDirectory = '',
  [string]$ProxyHealthUrl = 'http://127.0.0.1:8780/readyz',
  [string]$DatabaseHost = '127.0.0.1',
  [ValidateRange(1, 65535)]
  [int]$DatabasePort = 55432,
  [string]$DatabaseStartScript = '',
  [int]$BluePort = 8791,
  [int]$GreenPort = 8792,
  [ValidateRange(5, 3600)]
  [int]$ReadyTimeoutSeconds = 60,
  [ValidateRange(5, 3600)]
  [int]$DrainTimeoutSeconds = 90,
  [ValidateRange(2, 30)]
  [int]$KeepReleases = 3,
  [ValidatePattern('^(Local|Global)\\[A-Za-z0-9._-]+$')]
  [string]$MutexName = 'Global\AIBJ-Publish',
  [ValidateRange(5, 3600)]
  [int]$IntervalSeconds = 15,
  [switch]$AllowShortDrainForDrill,
  [switch]$Once
)

$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSVersion.Major -lt 7) { throw 'Watch-AIBJActiveRelease.ps1 requires PowerShell 7 (pwsh.exe)' }
if ($DrainTimeoutSeconds -lt 90 -and (-not $AllowShortDrainForDrill -or -not $Once)) {
  throw 'DrainTimeoutSeconds below 90 requires -AllowShortDrainForDrill together with -Once and is only for isolated drills.'
}
if ($AllowShortDrainForDrill -and $DrainTimeoutSeconds -ge 90) {
  throw 'AllowShortDrainForDrill requires DrainTimeoutSeconds below 90.'
}
$ProjectRoot = (Resolve-Path $ProjectRoot).Path
$nodeCommand = Get-Command $NodeExe -ErrorAction Stop
$NodeExe = [IO.Path]::GetFullPath($nodeCommand.Source)
if ($NodeExe -match '\\(?:\.cache|\.codex|AppData\\Local\\OpenAI|Program Files\\WindowsApps)\\') {
  throw "Node executable resolves to an unstable or transient runtime: $NodeExe. Pass -NodeExe with the deployment machine's stable Node.js installation path."
}
$recoveryScript = Join-Path $ProjectRoot 'scripts\windows\Recover-AIBJActiveRelease.ps1'
if (-not (Test-Path $recoveryScript)) { throw "Active release recovery script was not found: $recoveryScript" }
if ([string]::IsNullOrWhiteSpace($StatePath)) { $StatePath = Join-Path $ProjectRoot 'deploy\state.json' }
$StatePath = [IO.Path]::GetFullPath($StatePath)
if ([string]::IsNullOrWhiteSpace($CaddyConfigPath)) { $CaddyConfigPath = Join-Path $ProjectRoot 'deploy\caddy\Caddyfile' }
$CaddyConfigPath = [IO.Path]::GetFullPath($CaddyConfigPath)
if ([string]::IsNullOrWhiteSpace($LogDirectory)) { $LogDirectory = Join-Path $ProjectRoot 'logs' }
$LogDirectory = [IO.Path]::GetFullPath($LogDirectory)
$transitionPath = "$StatePath.transition.json"
$watchStatusPath = "$StatePath.watch.json"
$consecutiveFailures = 0
$lastSuccessAt = $null
$lastFailureAt = $null
$lastDiskCleanupAt = $null
$diskCleanupIntervalSeconds = 900
$cleanupScript = Join-Path $PSScriptRoot 'Cleanup-AIBJDisk.ps1'
if ([string]::IsNullOrWhiteSpace($DatabaseStartScript)) { $DatabaseStartScript = Join-Path $ProjectRoot 'scripts\start-local-db.ps1' }
$DatabaseStartScript = [IO.Path]::GetFullPath($DatabaseStartScript)
$databaseReady = $null
$databaseAutoStarted = $false
$databaseLastCheckedAt = $null

function Write-WatchStatus([string]$Status, [string]$ErrorMessage = '') {
  try {
    $observedReleaseId = ''
    if (Test-Path $StatePath) {
      try { $observedReleaseId = [string]((Get-Content -Raw $StatePath | ConvertFrom-Json).releaseId) } catch { }
    }
    if (-not $observedReleaseId -and (Test-Path $transitionPath)) {
      try { $observedReleaseId = [string]((Get-Content -Raw $transitionPath | ConvertFrom-Json).targetState.releaseId) } catch { }
    }
    $boundedError = if ($ErrorMessage.Length -gt 2000) { $ErrorMessage.Substring(0, 2000) } else { $ErrorMessage }
    $statusPayload = [ordered]@{
      status = $Status
      releaseId = $observedReleaseId
      statePath = $StatePath
      transitionPath = $transitionPath
      attemptStartedAt = $attemptStartedAt.ToUniversalTime().ToString('o')
      updatedAt = (Get-Date).ToUniversalTime().ToString('o')
      watcherPid = $PID
      consecutiveFailures = $consecutiveFailures
      lastSuccessAt = $lastSuccessAt
      lastFailureAt = $lastFailureAt
      lastError = $boundedError
      databaseHost = $DatabaseHost
      databasePort = $DatabasePort
      databaseReady = $databaseReady
      databaseAutoStarted = $databaseAutoStarted
      databaseLastCheckedAt = $databaseLastCheckedAt
    }
    $candidateStatusPath = "$watchStatusPath.$PID.tmp"
    Write-AibjDurableText $candidateStatusPath ($statusPayload | ConvertTo-Json -Depth 5)
    Move-Item -Force $candidateStatusPath $watchStatusPath
  } catch {
    Write-Warning "Watcher status could not be written: $($_.Exception.Message)"
  }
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

function Invoke-AibjDiskCleanupIfDue {
  if ($script:lastDiskCleanupAt -and ((Get-Date) - $script:lastDiskCleanupAt).TotalSeconds -lt $diskCleanupIntervalSeconds) { return }
  if (-not (Test-Path -LiteralPath $cleanupScript)) { return }
  $logDirs = @((Join-Path $ProjectRoot 'logs'), $LogDirectory) | Where-Object { $_ } | ForEach-Object {
    try { [IO.Path]::GetFullPath($_) } catch { $null }
  } | Where-Object { $_ } | Select-Object -Unique
  $protected = @()
  if (Test-Path $StatePath) {
    try {
      $active = Get-Content -Raw $StatePath | ConvertFrom-Json
      if ($active.releaseDir) { $protected += [string]$active.releaseDir }
    } catch { }
  }
  try {
    & $cleanupScript -ProjectRoot $ProjectRoot -NodeExe $NodeExe -KeepReleases $KeepReleases -LogRetentionDays 7 -ProtectedReleaseDirs $protected -LogDirectories $logDirs
  } catch {
    Write-Warning "AIBJ disk cleanup failed: $($_.Exception.Message)"
  }
  $script:lastDiskCleanupAt = Get-Date
}

function Get-FirstPublishProxyState {
  $configExists = Test-Path $CaddyConfigPath
  try {
    $response = Invoke-WebRequest -UseBasicParsing -SkipHttpErrorCheck -Uri $ProxyHealthUrl -TimeoutSec 5
    if ($response.StatusCode -eq 503 -and [string]$response.Content -match '(?i)no active release') { return 'bootstrap' }
    if ($response.StatusCode -eq 200) { return 'active' }
    return 'unexpected'
  } catch {
    return if ($configExists) { 'unreachable' } else { 'no_config' }
  }
}

function Test-AibjDatabaseReady {
  $client = [Net.Sockets.TcpClient]::new()
  try {
    $connectTask = $client.ConnectAsync($DatabaseHost, $DatabasePort)
    if (-not $connectTask.Wait(1500)) { return $false }
    return $client.Connected
  } catch {
    return $false
  } finally {
    $client.Dispose()
  }
}

function Ensure-AibjDatabase {
  $script:databaseLastCheckedAt = (Get-Date).ToUniversalTime().ToString('o')
  if (Test-AibjDatabaseReady) {
    $script:databaseReady = $true
    return
  }
  if (-not (Test-Path -LiteralPath $DatabaseStartScript -PathType Leaf)) {
    throw "Local database is unreachable at ${DatabaseHost}:${DatabasePort}, and the start script was not found: $DatabaseStartScript"
  }
  Write-Warning "Local database is unreachable at ${DatabaseHost}:${DatabasePort}; starting it with $DatabaseStartScript"
  Push-Location $ProjectRoot
  try {
    & $DatabaseStartScript
    if ($LASTEXITCODE -and $LASTEXITCODE -ne 0) { throw "Database start script exited with code $LASTEXITCODE" }
  } finally {
    Pop-Location
  }
  for ($attempt = 0; $attempt -lt 10; $attempt++) {
    if (Test-AibjDatabaseReady) {
      $script:databaseReady = $true
      $script:databaseAutoStarted = $true
      return
    }
    Start-Sleep -Milliseconds 500
  }
  throw "Local database did not become reachable at ${DatabaseHost}:${DatabasePort} after running $DatabaseStartScript"
}

do {
  $attemptStartedAt = Get-Date
  $maintenancePath = Join-Path $ProjectRoot 'deploy\maintenance.json'
  if (Test-Path -LiteralPath $maintenancePath) {
    Write-Host "AIBJ maintenance window is active at $maintenancePath; skip recovery."
    $consecutiveFailures = 0
    Write-WatchStatus 'maintenance'
  } elseif (-not (Test-Path $StatePath) -and -not (Test-Path $transitionPath)) {
    $firstPublishProxyState = Get-FirstPublishProxyState
    if ($firstPublishProxyState -in @('no_config', 'bootstrap')) {
      Write-Host "No active release state or interrupted transition found at $StatePath; waiting for the first publish."
      $consecutiveFailures = 0
      Write-WatchStatus 'waiting_for_first_publish'
    } else {
      $consecutiveFailures++
      $lastFailureAt = (Get-Date).ToUniversalTime().ToString('o')
      $message = switch ($firstPublishProxyState) {
        'active' { "State file is missing while the proxy still serves an active release: $ProxyHealthUrl" }
        'unreachable' { "State file is missing while the configured Caddy proxy is unreachable: $ProxyHealthUrl" }
        default { "State file is missing while the configured proxy is not the expected bootstrap 503 endpoint: $ProxyHealthUrl" }
      }
      Write-WatchStatus 'recovery_failed' $message
      Write-Warning $message
    }
  } else {
    try {
      Ensure-AibjDatabase
      Write-WatchStatus 'recovering'
      $recoveryParameters = [ordered]@{
        ProjectRoot = $ProjectRoot
        SiteAddress = $SiteAddress
        StatePath = $StatePath
        CaddyExe = $CaddyExe
        NodeExe = $NodeExe
        CaddyConfigPath = $CaddyConfigPath
        LogDirectory = $LogDirectory
        ProxyHealthUrl = $ProxyHealthUrl
        BluePort = $BluePort
        GreenPort = $GreenPort
        ReadyTimeoutSeconds = $ReadyTimeoutSeconds
        DrainTimeoutSeconds = $DrainTimeoutSeconds
        MutexName = $MutexName
      }
      if ($AllowShortDrainForDrill) {
        $recoveryParameters.AllowShortDrainForDrill = $true
        $recoveryParameters.SkipProxyCheck = $true
      }
      & $recoveryScript @recoveryParameters
      $consecutiveFailures = 0
      $lastSuccessAt = (Get-Date).ToUniversalTime().ToString('o')
      Write-WatchStatus 'healthy'
      Write-Host "Active release verified at $($attemptStartedAt.ToString('o'))"
      Invoke-AibjDiskCleanupIfDue
    } catch {
      $errorMessage = $_.Exception.Message
      if ($_.Exception.InnerException) { $errorMessage = $_.Exception.InnerException.Message }
      $consecutiveFailures++
      $lastFailureAt = (Get-Date).ToUniversalTime().ToString('o')
      Write-WatchStatus 'recovery_failed' $errorMessage
      Write-Warning "Active release recovery attempt failed: $errorMessage"
    }
  }
  if ($Once) { break }
  $elapsedSeconds = ((Get-Date) - $attemptStartedAt).TotalSeconds
  Start-Sleep -Seconds ([Math]::Max(1, $IntervalSeconds - [Math]::Floor($elapsedSeconds)))
} while ($true)
