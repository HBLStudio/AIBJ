$ErrorActionPreference = 'Stop'
$stdoutLog = Join-Path $env:TEMP 'aibj-api-dev.stdout.log'
$stderrLog = Join-Path $env:TEMP 'aibj-api-dev.stderr.log'
$apiPort = if ($env:API_PORT) { [int]$env:API_PORT } else { 8791 }

# Idempotent launcher: reuse an already-ready AIBJ API instead of creating a
# second tsx watcher that competes for the same port.
try {
  $ready = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$apiPort/readyz" -TimeoutSec 2
  if ($ready.StatusCode -eq 200) {
    Write-Output "尚达 PCM API already ready on 127.0.0.1:$apiPort"
    exit 0
  }
} catch {
  # No ready instance; continue with the single startup below.
}

Remove-Item -LiteralPath $stdoutLog,$stderrLog -Force -ErrorAction SilentlyContinue
$process = Start-Process -FilePath 'cmd.exe' -ArgumentList '/c','npm.cmd run dev:api' -WorkingDirectory (Get-Location) -WindowStyle Hidden -RedirectStandardOutput $stdoutLog -RedirectStandardError $stderrLog -PassThru
$deadline = (Get-Date).AddSeconds(30)
do {
  Start-Sleep -Milliseconds 500
  try {
    $response = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$apiPort/readyz" -TimeoutSec 2
    if ($response.StatusCode -eq 200) {
      Write-Output "尚达 PCM API ready on 127.0.0.1:$apiPort (PID $($process.Id))"
      exit 0
    }
  } catch {
    # The watcher may still be compiling or restarting after a source error.
  }
  try { $process.Refresh() } catch { break }
  if ($process.HasExited) { break }
} while ((Get-Date) -lt $deadline)

$stdoutTail = if (Test-Path -LiteralPath $stdoutLog) { (Get-Content -LiteralPath $stdoutLog -Tail 20) -join [Environment]::NewLine } else { '<missing>' }
$stderrTail = if (Test-Path -LiteralPath $stderrLog) { (Get-Content -LiteralPath $stderrLog -Tail 20) -join [Environment]::NewLine } else { '<missing>' }
throw "AIBJ API did not become ready on 127.0.0.1:$apiPort. stdout: $stdoutTail`nstderr: $stderrTail"
