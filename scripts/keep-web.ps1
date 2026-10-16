$ErrorActionPreference = 'Stop'
$RepoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $RepoRoot

& (Join-Path $PSScriptRoot 'start-web.ps1')

$webPort = if ($env:WEB_PORT) { [int]$env:WEB_PORT } else { 5174 }
$uri = "http://127.0.0.1:$webPort/"

# Playwright requires a long-running webServer command. Vite is started
# detached by start-web.ps1; this waiter is what Playwright will stop.
while ($true) {
  try {
    $response = Invoke-WebRequest -UseBasicParsing -Uri $uri -TimeoutSec 2
    if ($response.StatusCode -ne 200) { exit 1 }
  } catch {
    exit 1
  }
  Start-Sleep -Seconds 5
}
