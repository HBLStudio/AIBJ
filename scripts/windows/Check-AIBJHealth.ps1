param(
  [string]$ProjectRoot = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)),
  [string]$StatePath = '',
  [string]$ProxyHealthUrl = 'http://127.0.0.1:8780/readyz',
  [string]$DatabaseHost = '127.0.0.1',
  [ValidateRange(1, 65535)]
  [int]$DatabasePort = 55432,
  [ValidateRange(5, 3600)]
  [int]$WatcherStatusMaxAgeSeconds = 90
)

$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSVersion.Major -lt 7) { throw 'Check-AIBJHealth.ps1 requires PowerShell 7 (pwsh.exe)' }
$ProjectRoot = (Resolve-Path $ProjectRoot).Path
if ([string]::IsNullOrWhiteSpace($StatePath)) { $StatePath = Join-Path $ProjectRoot 'deploy\state.json' }
$StatePath = [IO.Path]::GetFullPath($StatePath)
$checks = [Collections.Generic.List[object]]::new()

function Add-HealthCheck([string]$Name, [bool]$Healthy, [string]$Detail, [object]$Value = $null) {
  $checks.Add([ordered]@{ name = $Name; healthy = $Healthy; detail = $Detail; value = $Value })
}

function Test-TcpPort([string]$HostName, [int]$Port) {
  $client = [Net.Sockets.TcpClient]::new()
  try {
    $task = $client.ConnectAsync($HostName, $Port)
    if (-not $task.Wait(1500)) { return $false }
    return $client.Connected
  } catch {
    return $false
  } finally {
    $client.Dispose()
  }
}

function Test-HttpReady([string]$Name, [string]$Url, [string]$ExpectedReleaseId = '') {
  try {
    $response = Invoke-WebRequest -UseBasicParsing -SkipHttpErrorCheck -Uri $Url -TimeoutSec 5
    $body = [string]$response.Content
    $ready = [int]$response.StatusCode -eq 200
    if ($ExpectedReleaseId -and $body -notmatch [Regex]::Escape($ExpectedReleaseId)) { $ready = $false }
    $detail = "HTTP $([int]$response.StatusCode)"
    if (-not $ready) { $detail += "; response did not confirm the expected ready state" }
    Add-HealthCheck $Name $ready $detail $body.Substring(0, [Math]::Min(300, $body.Length))
  } catch {
    Add-HealthCheck $Name $false $_.Exception.Message
  }
}

$state = $null
if (-not (Test-Path -LiteralPath $StatePath -PathType Leaf)) {
  Add-HealthCheck 'published_state' $false "State file was not found: $StatePath"
} else {
  try {
    $state = Get-Content -Raw -LiteralPath $StatePath | ConvertFrom-Json
    $stateValid = [bool]$state.releaseId -and [bool]$state.apiPort -and [bool]$state.releaseDir
    Add-HealthCheck 'published_state' $stateValid 'State file is readable and contains releaseId, apiPort, and releaseDir' ([string]$state.releaseId)
  } catch {
    Add-HealthCheck 'published_state' $false "State file is not valid JSON: $($_.Exception.Message)"
  }
}

$watchStatusPath = "$StatePath.watch.json"
if (-not (Test-Path -LiteralPath $watchStatusPath -PathType Leaf)) {
  Add-HealthCheck 'watcher' $false "Watcher status file was not found: $watchStatusPath"
} else {
  try {
    $watch = Get-Content -Raw -LiteralPath $watchStatusPath | ConvertFrom-Json
    $updatedAtUtc = ([datetime]$watch.updatedAt).ToUniversalTime()
    $ageSeconds = ([DateTime]::UtcNow - $updatedAtUtc).TotalSeconds
    $watchHealthy = [string]$watch.status -eq 'healthy' -and [int]$watch.consecutiveFailures -eq 0 -and $ageSeconds -ge -30 -and $ageSeconds -le $WatcherStatusMaxAgeSeconds
    $detail = "status=$([string]$watch.status), failures=$([int]$watch.consecutiveFailures), age=$([Math]::Round($ageSeconds, 1))s"
    Add-HealthCheck 'watcher' $watchHealthy $detail ([string]$watch.releaseId)
  } catch {
    Add-HealthCheck 'watcher' $false "Watcher status is not valid or is stale: $($_.Exception.Message)"
  }
}

$databaseHealthy = Test-TcpPort $DatabaseHost $DatabasePort
Add-HealthCheck 'database' $databaseHealthy "TCP ${DatabaseHost}:${DatabasePort} $(if ($databaseHealthy) { 'is reachable' } else { 'is unreachable' })" "${DatabaseHost}:${DatabasePort}"

$transitionPath = "$StatePath.transition.json"
$transitionHealthy = -not (Test-Path -LiteralPath $transitionPath -PathType Leaf)
Add-HealthCheck 'transition' $transitionHealthy $(if ($transitionHealthy) { 'No unfinished publish transition' } else { "Unfinished transition exists: $transitionPath" })

if ($state) {
  try {
    $workerHealthy = $true
    $workerDetail = "PID $([int]$state.workerPid)"
    $workerProcess = Get-Process -Id ([int]$state.workerPid) -ErrorAction SilentlyContinue
    if (-not $workerProcess) {
      $workerHealthy = $false
      $workerDetail += ' is not running'
    }
    $readyFile = [IO.Path]::GetFullPath([string]$state.workerReadyFile)
    if (-not (Test-Path -LiteralPath $readyFile -PathType Leaf)) {
      $workerHealthy = $false
      $workerDetail += '; ready file is missing'
    } else {
      if ((Get-Content -Raw -LiteralPath $readyFile).Trim() -ne [string]$state.workerPid) {
        $workerHealthy = $false
        $workerDetail += '; ready file PID does not match'
      }
      $workerAgeSeconds = ((Get-Date) - (Get-Item -LiteralPath $readyFile).LastWriteTime).TotalSeconds
      if ($workerAgeSeconds -lt -5 -or $workerAgeSeconds -gt 45) {
        $workerHealthy = $false
        $workerDetail += "; heartbeat age=$([Math]::Round($workerAgeSeconds, 1))s"
      }
    }
    Add-HealthCheck 'worker' $workerHealthy $workerDetail
  } catch {
    Add-HealthCheck 'worker' $false "Worker health could not be checked: $($_.Exception.Message)"
  }
  Test-HttpReady 'active_api' "http://127.0.0.1:$([int]$state.apiPort)/readyz" ([string]$state.releaseId)
}
Test-HttpReady 'proxy' $ProxyHealthUrl $(if ($state) { [string]$state.releaseId } else { '' })

$healthy = @($checks | Where-Object { -not $_.healthy }).Count -eq 0
$result = [ordered]@{
  status = if ($healthy) { 'healthy' } else { 'degraded' }
  checkedAt = (Get-Date).ToUniversalTime().ToString('o')
  statePath = $StatePath
  checks = @($checks)
}
$result | ConvertTo-Json -Depth 6
if (-not $healthy) { exit 2 }
