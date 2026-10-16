param(
  [string]$ProjectRoot = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)),
  [string]$CaddyExe = 'caddy.exe',
  [string]$NodeExe = 'node.exe',
  [string]$CaddyConfigPath = '',
  [string]$StatePath = '',
  [string]$ProxyHealthUrl = 'http://127.0.0.1:8780/readyz',
  [int]$BluePort = 8791,
  [int]$GreenPort = 8792,
  [ValidateSet('publish', 'rollback')]
  [string]$Operation = 'publish',
  [switch]$SkipProxyCheck,
  [switch]$AllowMissingCaddyConfig
)

$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSVersion.Major -lt 7) { throw 'Test-AIBJDeployment.ps1 requires PowerShell 7 (pwsh.exe)' }
. (Join-Path $PSScriptRoot 'AIBJ-ProcessIdentity.ps1')
$ProjectRoot = (Resolve-Path $ProjectRoot).Path
if (-not $CaddyConfigPath) { $CaddyConfigPath = Join-Path $ProjectRoot 'deploy\caddy\Caddyfile' }
if (-not $StatePath) { $StatePath = Join-Path $ProjectRoot 'deploy\state.json' }
$transitionPath = "$StatePath.transition.json"
$releaseRoot = Join-Path $ProjectRoot 'releases'
$releaseRootFull = [IO.Path]::GetFullPath($releaseRoot).TrimEnd('\') + '\'
$failures = [Collections.Generic.List[string]]::new()
$warnings = [Collections.Generic.List[string]]::new()

function Add-Failure([string]$Message) { $failures.Add($Message) }
function Add-Warning([string]$Message) { $warnings.Add($Message) }

$maintenancePath = Join-Path $ProjectRoot 'deploy\maintenance.json'
if (Test-Path -LiteralPath $maintenancePath) { Add-Failure "AIBJ maintenance window is active at $maintenancePath; refuse publish/rollback until Exit-AIBJMaintenance.ps1" }

function Get-PreflightCommandSummary([object[]]$Output, [string]$Pattern) {
  $line = @($Output | ForEach-Object { [string]$_ } | Where-Object { $_ -match $Pattern } | Select-Object -Last 1)
  if ($line.Count -eq 0) { return '' }
  return $line[0].Trim()
}

$nodePath = ''
$node = Get-Command $NodeExe -ErrorAction SilentlyContinue
if (-not $node) {
  Add-Failure "Node executable was not found: $NodeExe"
} else {
  $nodePath = [IO.Path]::GetFullPath($node.Source)
  if ($nodePath -match '\\(?:\.cache|\.codex|AppData\\Local\\OpenAI|Program Files\\WindowsApps)\\') {
    Add-Failure "Node executable resolves to an unstable or transient runtime: $nodePath"
  }
}
$npm = Get-Command npm.cmd -ErrorAction SilentlyContinue
if (-not $npm) { Add-Failure 'npm.cmd is not available on PATH' }
elseif ($nodePath) {
  $expectedNpmPath = [IO.Path]::GetFullPath((Join-Path (Split-Path -Parent $nodePath) 'npm.cmd'))
  $resolvedNpmPath = [IO.Path]::GetFullPath($npm.Source)
  if (-not [StringComparer]::OrdinalIgnoreCase.Equals($resolvedNpmPath, $expectedNpmPath)) {
    Add-Failure "npm.cmd does not belong to the selected Node.js installation: expected $expectedNpmPath, got $resolvedNpmPath"
  }
}
$caddy = Get-Command $CaddyExe -ErrorAction SilentlyContinue
if (-not $caddy) {
  Add-Failure "Caddy executable was not found: $CaddyExe"
} elseif (-not (Test-Path $CaddyConfigPath)) {
  if ($AllowMissingCaddyConfig) { Add-Warning "Caddy config is missing and was explicitly allowed: $CaddyConfigPath" }
  else { Add-Failure "Caddy config was not found: $CaddyConfigPath" }
} else {
  try {
    Push-Location $ProjectRoot
    try { & $caddy.Source validate --config $CaddyConfigPath --adapter caddyfile } finally { Pop-Location }
    if ($LASTEXITCODE -ne 0) { Add-Failure "Caddy config validation failed ($LASTEXITCODE): $CaddyConfigPath" }
  } catch { Add-Failure "Caddy config validation could not run: $($_.Exception.Message)" }
}

if ($npm) {
  try {
    Push-Location $ProjectRoot
    try {
      $configOutput = @(& $npm.Source run check:config -- --production 2>&1)
      if ($LASTEXITCODE -ne 0) {
        $summary = Get-PreflightCommandSummary $configOutput 'Production configuration is incomplete:'
        $detail = if ($summary) { ": $summary" } else { '; inspect .env and required secrets' }
        Add-Failure "Production configuration check failed$detail"
      }
      if ($Operation -eq 'publish') {
        $previousStrictSync = [Environment]::GetEnvironmentVariable('VERIFY_DB_STRICT_SYNC', 'Process')
        $previousPendingMigrationAllowance = [Environment]::GetEnvironmentVariable('VERIFY_DB_ALLOW_PENDING_COMPATIBLE_MIGRATIONS', 'Process')
        try {
          [Environment]::SetEnvironmentVariable('VERIFY_DB_STRICT_SYNC', '1', 'Process')
          [Environment]::SetEnvironmentVariable('VERIFY_DB_ALLOW_PENDING_COMPATIBLE_MIGRATIONS', '1', 'Process')
          $databaseOutput = @(& $npm.Source run db:verify 2>&1)
          if ($LASTEXITCODE -ne 0) {
            $summary = Get-PreflightCommandSummary $databaseOutput 'sync_health_failed:'
            $detail = if ($summary) { ": $summary" } else { '; resolve pending/dead-letter/migration gaps before publishing' }
            Add-Failure "Database sync health check failed$detail"
          }
        } finally {
          [Environment]::SetEnvironmentVariable('VERIFY_DB_STRICT_SYNC', $previousStrictSync, 'Process')
          [Environment]::SetEnvironmentVariable('VERIFY_DB_ALLOW_PENDING_COMPATIBLE_MIGRATIONS', $previousPendingMigrationAllowance, 'Process')
        }
      }
    } finally { Pop-Location }
  } catch { Add-Failure "Production configuration check could not run: $($_.Exception.Message)" }
}

function Test-PortAvailable([int]$Port) {
  $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, $Port)
  try { $listener.Start(); return $true } catch { return $false } finally { $listener.Stop() }
}

function Get-PortOwnerDescription([int]$Port) {
  try {
    $owners = @(Get-NetTCPConnection -LocalAddress '127.0.0.1' -LocalPort $Port -State Listen -ErrorAction Stop | Select-Object -ExpandProperty OwningProcess -Unique)
    if (-not $owners.Count) { return '' }
    $descriptions = foreach ($ownerProcessId in $owners) {
      $command = (Get-AibjProcessCommandLine ([int]$ownerProcessId)).Trim()
      if ($command.Length -gt 180) { $command = $command.Substring(0, 180) + '...' }
      if ($command) { "PID $ownerProcessId ($command)" } else { "PID $ownerProcessId" }
    }
    return ($descriptions -join '; ')
  } catch { return '' }
}

$state = $null
if (Test-Path $transitionPath) { Add-Failure "An unfinished publish transition exists; run the recovery watcher before $Operation" }
if (Test-Path $StatePath) {
  try { $state = Get-Content -Raw $StatePath | ConvertFrom-Json } catch { Add-Failure "State file is not valid JSON: $StatePath" }
}
$activePort = 0
if ($state) {
  if (-not $state.releaseDir -or -not $state.releaseId -or -not $state.apiPort) {
    Add-Failure 'State file must contain releaseDir, releaseId and apiPort'
  } else {
    if (-not $state.apiPid -or -not $state.workerPid) {
      Add-Failure 'State file must contain apiPid and workerPid for safe cutover'
    }
    $activePort = [int]$state.apiPort
    if ($activePort -notin @($BluePort, $GreenPort)) { Add-Failure "State file API port is outside the blue/green pair: $activePort" }
    try {
      $stateReleaseFull = [IO.Path]::GetFullPath([string]$state.releaseDir).TrimEnd('\') + '\'
      if (-not $stateReleaseFull.StartsWith($releaseRootFull, [StringComparison]::OrdinalIgnoreCase)) { Add-Failure 'State releaseDir is outside the releases directory' }
      $stateReleaseDir = [string]$state.releaseDir
      if (-not (Test-Path (Join-Path $stateReleaseDir 'web'))) { Add-Failure "State release web directory is missing: $($state.releaseDir)" }
      if ($state.workerStopFile) {
        $stopFile = [IO.Path]::GetFullPath([string]$state.workerStopFile)
        if (-not $stopFile.StartsWith($stateReleaseFull, [StringComparison]::OrdinalIgnoreCase)) { Add-Failure 'State workerStopFile is outside the active release directory' }
      }
      $apiEntry = Join-Path $stateReleaseDir 'dist\api\src\index.js'
      if (-not (Test-Path $apiEntry)) { Add-Failure "State release API entrypoint is missing: $apiEntry" }
      elseif ($state.apiPid -and -not (Test-AibjProcessIdentity ([int]$state.apiPid) $apiEntry)) {
        Add-Failure "Active API PID $($state.apiPid) does not match the state release entrypoint"
      }
    } catch { Add-Failure "State releaseDir is not a valid path: $($state.releaseDir)" }
    try {
      $response = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$activePort/readyz" -TimeoutSec 5
      $body = $response.Content | ConvertFrom-Json
      if ($response.StatusCode -ne 200 -or [string]$body.releaseId -ne [string]$state.releaseId) {
        Add-Failure "Active API does not identify release $($state.releaseId): http://127.0.0.1:$activePort/readyz"
      }
    } catch { Add-Failure "Active API health check failed: http://127.0.0.1:$activePort/readyz ($($_.Exception.Message))" }
    if ($state.workerPid) {
      try {
        $workerEntry = Join-Path ([string]$state.releaseDir) 'dist\worker\src\index.js'
        if (-not (Test-Path $workerEntry)) {
          Add-Failure "State release Worker entrypoint is missing: $workerEntry"
        } elseif (-not (Test-AibjProcessIdentity ([int]$state.workerPid) $workerEntry)) {
          Add-Failure "Active Worker PID $($state.workerPid) does not match the state release entrypoint"
        }
      } catch { Add-Failure "Active Worker process identity check failed: $($_.Exception.Message)" }
      if ($state.workerReadyFile) {
        try {
          $readyFile = [IO.Path]::GetFullPath([string]$state.workerReadyFile)
          if (-not $readyFile.StartsWith($stateReleaseFull, [StringComparison]::OrdinalIgnoreCase)) {
            Add-Failure 'State workerReadyFile is outside the active release directory'
          } elseif (-not (Test-Path $readyFile)) {
            Add-Failure "Active Worker readiness file is missing: $readyFile"
          } elseif ((Get-Content -Raw $readyFile).Trim() -ne [string]$state.workerPid -or -not (Get-Process -Id ([int]$state.workerPid) -ErrorAction SilentlyContinue)) {
            Add-Failure "Active Worker is not ready with PID $($state.workerPid): $readyFile"
          }
        } catch { Add-Failure "Active Worker readiness check failed: $($_.Exception.Message)" }
      } else {
        Add-Warning 'State has no workerReadyFile; Worker readiness cannot be verified for this older release'
      }
    }
  }
}

if ($state -and $state.releaseDir -and $state.apiPort -and (Test-Path $CaddyConfigPath)) {
  try {
    $normalizedConfig = (Get-Content -Raw $CaddyConfigPath).Replace('\', '/')
    $expectedWebRoot = ([IO.Path]::GetFullPath((Join-Path ([string]$state.releaseDir) 'web'))).Replace('\', '/')
    if (-not $normalizedConfig.Contains($expectedWebRoot, [StringComparison]::OrdinalIgnoreCase)) {
      Add-Failure "Caddy config does not point to the active release web root: $expectedWebRoot"
    }
    $expectedApiTarget = "127.0.0.1:$([int]$state.apiPort)"
    if (-not $normalizedConfig.Contains($expectedApiTarget, [StringComparison]::OrdinalIgnoreCase)) {
      Add-Failure "Caddy config does not point to the active API port: $expectedApiTarget"
    }
    if ($state.siteAddress) {
      $siteAddressPattern = '(?m)^\s*' + [Regex]::Escape([string]$state.siteAddress) + '\s*\{'
      if (-not [Regex]::IsMatch($normalizedConfig, $siteAddressPattern)) {
        Add-Failure "Caddy config does not use the active site address: $($state.siteAddress)"
      }
    } else { Add-Warning 'State has no siteAddress; Caddy site address cannot be verified for this older release' }
  } catch { Add-Failure "Caddy config target inspection failed: $($_.Exception.Message)" }
}

if ($state) {
  foreach ($port in @($BluePort, $GreenPort)) {
    if (-not (Test-PortAvailable $port)) {
      if ($port -eq $activePort) { Add-Warning "Active API port is occupied as expected: $port" }
      else {
        $owner = Get-PortOwnerDescription $port
        $detail = if ($owner) { " Occupied by $owner" } else { '' }
        Add-Failure "Standby API port is not available: $port.$detail"
      }
    }
  }
} else {
  foreach ($port in @($BluePort, $GreenPort)) {
    if (-not (Test-PortAvailable $port)) {
      $owner = Get-PortOwnerDescription $port
      $detail = if ($owner) { " Occupied by $owner" } else { '' }
      if ($port -eq $GreenPort) {
        Add-Failure "First-publish target API port is not available: $port.$detail"
      } else {
        Add-Warning "First-publish standby API port is occupied and will not be used as the new release target: $port.$detail"
      }
    }
  }
}

if ($state -and -not $SkipProxyCheck) {
  try {
    $response = Invoke-WebRequest -UseBasicParsing -SkipHttpErrorCheck -Uri $ProxyHealthUrl -TimeoutSec 5
    $body = $response.Content | ConvertFrom-Json
    if ($response.StatusCode -ne 200 -or [string]$body.releaseId -ne [string]$state.releaseId) {
      Add-Failure "Proxy health does not identify the active release $($state.releaseId): $ProxyHealthUrl"
    }
  } catch { Add-Failure "Proxy health check failed: $ProxyHealthUrl ($($_.Exception.Message))" }
} elseif (-not $state -and (Test-Path $CaddyConfigPath)) {
  try {
    $response = Invoke-WebRequest -UseBasicParsing -SkipHttpErrorCheck -Uri $ProxyHealthUrl -TimeoutSec 5
    if ($response.StatusCode -ne 503 -or [string]$response.Content -notmatch '(?i)no active release') {
      Add-Failure "No active state exists, but the configured proxy is not the expected bootstrap 503 endpoint: $ProxyHealthUrl"
    }
  } catch { Add-Failure "Bootstrap proxy check failed: $ProxyHealthUrl ($($_.Exception.Message))" }
} elseif (-not $state -and -not (Test-Path $CaddyConfigPath)) {
  try {
    $response = Invoke-WebRequest -UseBasicParsing -SkipHttpErrorCheck -Uri $ProxyHealthUrl -TimeoutSec 5
    if ($response.StatusCode -eq 200) {
      Add-Failure "No active state or Caddy config exists, but the proxy still serves an active release: $ProxyHealthUrl"
    } elseif ($response.StatusCode -ne 503 -or [string]$response.Content -notmatch '(?i)no active release') {
      Add-Failure "No active state or Caddy config exists, but the proxy is not the expected bootstrap 503 endpoint: $ProxyHealthUrl"
    }
  } catch {
    Add-Warning "First-publish proxy is not reachable; continuing only because both state and Caddy config are absent: $ProxyHealthUrl"
  }
  Add-Warning 'No publish state or Caddy config exists; first-deployment proxy identity check accepted only when no active release is reachable'
} elseif (-not $state) {
  Add-Warning 'No publish state exists; proxy release identity check was skipped for the first deployment'
}

foreach ($warning in $warnings) { Write-Warning $warning }
if ($failures.Count -gt 0) {
  foreach ($failure in $failures) { Write-Error $failure -ErrorAction Continue }
  exit 2
}
Write-Host 'AIBJ deployment preflight passed.'
