$ErrorActionPreference = 'Stop'
$RepoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $RepoRoot

$webPort = if ($env:WEB_PORT) { [int]$env:WEB_PORT } else { 5174 }
$devApiPort = if ($env:AIBJ_DEV_API_PORT) { [int]$env:AIBJ_DEV_API_PORT } else { 8793 }
$productionWorkspaceTestOnly = if ($env:PRODUCTION_WORKSPACE_TEST_ONLY) { $env:PRODUCTION_WORKSPACE_TEST_ONLY } else { 'true' }
$localWeb = "http://127.0.0.1:$webPort"
$localRedirect = "$localWeb/api/auth/feishu/callback"

if ($devApiPort -eq 8791 -or $devApiPort -eq 8792) {
  throw "AIBJ_DEV_API_PORT $devApiPort is a blue-green production port; use 8793."
}
if ($productionWorkspaceTestOnly -notin @('true', 'false')) {
  throw "PRODUCTION_WORKSPACE_TEST_ONLY must be true or false."
}

function Test-AibjHttpOk([string]$Uri) {
  try {
    $response = Invoke-WebRequest -UseBasicParsing -Uri $Uri -TimeoutSec 2
    return $response.StatusCode -eq 200
  } catch {
    return $false
  }
}

function Test-AibjLocalPreviewOk {
  if (-not (Test-AibjHttpOk "$localWeb/")) { return $false }
  try {
    $config = Invoke-RestMethod -Uri "$localWeb/api/auth/config" -TimeoutSec 2
    return [string]$config.redirectUri -match '127\.0\.0\.1'
  } catch {
    return $false
  }
}

function Start-AibjDetachedCmd([string]$CommandLine) {
  $startup = ([WmiClass] 'Win32_ProcessStartup').CreateInstance()
  $startup.ShowWindow = 0
  $result = ([WmiClass] 'Win32_Process').Create($CommandLine, $RepoRoot, $startup)
  if ($null -eq $result -or [int]$result.ReturnValue -ne 0) {
    $code = if ($result) { $result.ReturnValue } else { 'null' }
    throw "Failed to start detached process (WMI $code): $CommandLine"
  }
  return [int]$result.ProcessId
}

function Wait-AibjHttpOk([string]$Uri, [int]$Seconds, [string]$Label, [int]$LauncherProcessId = 0, [string]$ErrorLog = '') {
  $deadline = (Get-Date).AddSeconds($Seconds)
  do {
    if (Test-AibjHttpOk $Uri) {
      Write-Output "尚达 PCM $Label"
      return
    }
    if ($LauncherProcessId -gt 0 -and -not (Get-Process -Id $LauncherProcessId -ErrorAction SilentlyContinue)) {
      throw "尚达 PCM $Label launcher exited before readiness; see $ErrorLog"
    }
    Start-Sleep -Milliseconds 500
  } while ((Get-Date) -lt $deadline)
  throw "AIBJ $Label did not become ready ($Uri)"
}

function Stop-AibjPortListener([int]$Port) {
  $connections = @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)
  $pids = @($connections | Select-Object -ExpandProperty OwningProcess -Unique | Where-Object { $_ -gt 0 })
  foreach ($processId in $pids) {
    Stop-Process -Id $processId -Force -ErrorAction SilentlyContinue
  }
  $stopDeadline = (Get-Date).AddSeconds(5)
  while ((Get-Date) -lt $stopDeadline) {
    $still = @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)
    if ($still.Count -eq 0) { return }
    Start-Sleep -Milliseconds 200
  }
  throw "Port $Port is still listening after stopping the previous preview process"
}

$tmpDir = Join-Path $RepoRoot '.tmp'
New-Item -ItemType Directory -Force -Path $tmpDir | Out-Null
$launchId = (Get-Date -Format 'yyyyMMdd-HHmmssfff') + '-' + [guid]::NewGuid().ToString('N').Substring(0, 8)

if (-not (Test-AibjHttpOk "http://127.0.0.1:$devApiPort/readyz")) {
  $apiOut = Join-Path $tmpDir "api-dev-$launchId.out.log"
  $apiErr = Join-Path $tmpDir "api-dev-$launchId.err.log"
$owned = 'API_PORT,API_HOST,NODE_ENV,WEB_BASE_URL,FEISHU_OAUTH_REDIRECT_URI,PRODUCTION_WORKSPACE_TEST_ONLY'
  $apiCmd = "cmd.exe /c set API_PORT=$devApiPort&& set API_HOST=127.0.0.1&& set NODE_ENV=development&& set WEB_BASE_URL=$localWeb&& set FEISHU_OAUTH_REDIRECT_URI=$localRedirect&& set PRODUCTION_WORKSPACE_TEST_ONLY=$productionWorkspaceTestOnly&& set AIBJ_PROCESS_OWNED_ENV=$owned&& npm.cmd run dev:api > `"$apiOut`" 2> `"$apiErr`""
  $apiPid = Start-AibjDetachedCmd $apiCmd
  Wait-AibjHttpOk "http://127.0.0.1:$devApiPort/readyz" 45 "debug API ready on 127.0.0.1:$devApiPort (PID $apiPid)" $apiPid $apiErr
} else {
  Write-Output "尚达 PCM debug API already ready on 127.0.0.1:$devApiPort"
}

if (Test-AibjLocalPreviewOk) {
  Write-Output "尚达 PCM Web already ready on 127.0.0.1:$webPort"
  return
}

if (Test-AibjHttpOk "$localWeb/") {
  Write-Output "尚达 PCM Web on 127.0.0.1:$webPort is not using the local debug API; restarting preview"
  Stop-AibjPortListener $webPort
}

$webOut = Join-Path $tmpDir "web-dev-$launchId.out.log"
$webErr = Join-Path $tmpDir "web-dev-$launchId.err.log"
$webCmd = "cmd.exe /c set WEB_PORT=$webPort&& set AIBJ_DEV_API_PORT=$devApiPort&& npm.cmd run dev:web > `"$webOut`" 2> `"$webErr`""
$webPid = Start-AibjDetachedCmd $webCmd
Wait-AibjHttpOk "$localWeb/" 30 "Web ready on 127.0.0.1:$webPort (PID $webPid)" $webPid $webErr
if (-not (Test-AibjLocalPreviewOk)) {
  throw "尚达 PCM Web on 127.0.0.1:$webPort started, but /api/auth/config is not a local 127.0.0.1 callback"
}
