param(
  [Parameter(Mandatory = $true)]
  [string]$NodeDirectory
)

$ErrorActionPreference = 'Stop'
$RepoRoot = Split-Path -Parent $PSScriptRoot
$logDirectory = Join-Path $RepoRoot '.tmp'
New-Item -ItemType Directory -Force -Path $logDirectory | Out-Null
$logPath = Join-Path $logDirectory 'local-preview-startup.log'
$mutex = New-Object System.Threading.Mutex($false, 'Local\AIBJ.LocalPreview.Startup')
$ownsMutex = $false

try {
  try { $ownsMutex = $mutex.WaitOne(0) }
  catch [System.Threading.AbandonedMutexException] { $ownsMutex = $true }
  if (-not $ownsMutex) { return }

  if (-not (Test-Path -LiteralPath (Join-Path $NodeDirectory 'npm.cmd') -PathType Leaf)) {
    throw "npm.cmd missing from $NodeDirectory; reinstall the local preview startup entry."
  }
  $env:Path = "$NodeDirectory;$env:Path"
  $env:WEB_PORT = '5174'
  $env:AIBJ_DEV_API_PORT = '8793'
  $env:AIBJ_E2E_MODE = '0'
  $launcher = Join-Path $PSScriptRoot 'start-web.ps1'
  $powershell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'

  for ($attempt = 1; $attempt -le 5; $attempt++) {
    Add-Content -LiteralPath $logPath -Encoding utf8 -Value "$(Get-Date -Format o) Starting local preview (attempt $attempt/5)."
    try {
      & $powershell -NoProfile -ExecutionPolicy Bypass -File $launcher 2>&1 | Out-File -LiteralPath $logPath -Append -Encoding utf8
      if ($LASTEXITCODE -eq 0) {
        Add-Content -LiteralPath $logPath -Encoding utf8 -Value "$(Get-Date -Format o) Local preview ready: http://127.0.0.1:5174/"
        return
      }
      Add-Content -LiteralPath $logPath -Encoding utf8 -Value "$(Get-Date -Format o) Launcher exited with code $LASTEXITCODE."
    } catch {
      Add-Content -LiteralPath $logPath -Encoding utf8 -Value "$(Get-Date -Format o) Startup failed: $($_.Exception.Message)"
    }
    if ($attempt -lt 5) { Start-Sleep -Seconds 15 }
  }
  throw "Local preview failed after 5 attempts; see $logPath"
} finally {
  if ($ownsMutex) { $mutex.ReleaseMutex() }
  $mutex.Dispose()
}