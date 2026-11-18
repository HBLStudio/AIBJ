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
  return Start-AibjManagedProcess $EntryPoint $overrides $stdout $stderr
}

function Get-AibjLogTail([string]$Path) {
  if (-not $Path -or -not (Test-Path $Path)) { return '' }
  $lines = @(Get-Content -Path $Path -Tail 20 -ErrorAction SilentlyContinue)
  if ($lines.Count -eq 0) { return '' }
  return ($lines -join "`n")
}

function Get-AibjProcessErrorLog([System.Diagnostics.Process]$Process) {
  if ($Process -and $Process.PSObject.Properties['BootstrapErrorLogPath'] -and (Test-Path -LiteralPath $Process.BootstrapErrorLogPath) -and (Get-Item -LiteralPath $Process.BootstrapErrorLogPath).Length -gt 0) { return [string]$Process.BootstrapErrorLogPath }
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
