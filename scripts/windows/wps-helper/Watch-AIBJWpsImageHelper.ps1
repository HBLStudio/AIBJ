[CmdletBinding()]
param(
  [switch]$OpenManagement,
  [string]$InstallRoot = $PSScriptRoot,
  [string]$MutexName = 'Local\AIBJWpsImageHelperSupervisor',
  [int]$Port = 8794
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'WpsImageHelper.Common.ps1')

$context = Get-HelperContext $InstallRoot
Assert-HelperOwnedRoot $context
$stopFile = Get-HelperChild $context.Root 'stop-this-session.json'
$logDirectory = Get-HelperChild $context.Root 'logs'
$logFile = Get-HelperChild $logDirectory 'supervisor.log'
$mutex = New-Object Threading.Mutex($false, $MutexName)
$ownsMutex = $false
$restartTimes = New-Object 'System.Collections.Generic.Queue[datetime]'
$healthUrl = 'http://127.0.0.1:' + $Port + '/health'

function Write-SupervisorLog([string]$Message) {
  try {
    New-Item -ItemType Directory -Path $logDirectory -Force | Out-Null
    if ((Test-Path -LiteralPath $logFile) -and (Get-Item -LiteralPath $logFile).Length -gt 1MB) {
      Move-Item -LiteralPath $logFile -Destination ($logFile + '.1') -Force
    }
    Add-Content -LiteralPath $logFile -Encoding UTF8 -Value ('{0:o} {1}' -f [DateTime]::Now, $Message)
  } catch {}
}

try {
  try { $ownsMutex = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $ownsMutex = $true }
  if (-not $ownsMutex) {
    if ($OpenManagement) {
      for ($attempt = 0; $attempt -lt 20; $attempt++) {
        try {
          $health = Invoke-RestMethod -Uri $healthUrl -TimeoutSec 2
          if ($health.app -eq 'aibj-wps-images') { Start-Process -FilePath ('http://127.0.0.1:' + $Port + '/'); break }
        } catch {}
        Start-Sleep -Seconds 1
      }
    }
    exit 0
  }
  if (Test-Path -LiteralPath $stopFile) { Remove-Item -LiteralPath $stopFile -Force }
  Write-SupervisorLog '看护器已启动。'
  $startScript = Get-HelperChild $context.Root 'Start-AIBJWpsImageHelper.ps1'
  $currentFile = Get-HelperChild $context.Root 'current.json'
  $current = Get-Content -LiteralPath $currentFile -Raw -Encoding UTF8 | ConvertFrom-Json
  $versionRoot = Get-HelperChild $context.Root $current.directory
  $manifest = Get-Content -LiteralPath (Get-HelperChild $versionRoot 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
  $restartLimit = 5
  $retryDelay = 15
  $openManagement = [bool]$OpenManagement

  while ($true) {
    if (Test-Path -LiteralPath $stopFile) {
      Write-SupervisorLog '检测到用户主动退出，本次登录不再自动启动。'
      break
    }
    $health = $null
    try { $health = Invoke-RestMethod -Uri $healthUrl -TimeoutSec 3 } catch {}
    if ($health -and $health.app -eq 'aibj-wps-images' -and $health.version -eq $manifest.version) {
      $restartTimes.Clear()
      $retryDelay = 15
      if ($openManagement) {
        Start-Process -FilePath 'http://127.0.0.1:8794/'
        $openManagement = $false
      }
      Start-Sleep -Seconds 15
      continue
    }
    if ($health -and $health.app -eq 'aibj-wps-images' -and $health.version -ne $manifest.version) {
      Write-SupervisorLog ('检测到不同版本助手正在运行，当前看护器版本为' + $manifest.version + '，不会强制关闭旧进程。')
      Start-Sleep -Seconds 60
      continue
    }
    if ($health -and $health.app -ne 'aibj-wps-images') {
      Write-SupervisorLog ('本机端口' + $Port + '由其他程序占用，暂停自动重启。')
      Start-Sleep -Seconds 60
      continue
    }
    $client = New-Object Net.Sockets.TcpClient
    try {
      $connect = $client.BeginConnect('127.0.0.1', $Port, $null, $null)
      if ($connect.AsyncWaitHandle.WaitOne(500)) {
        try { $client.EndConnect($connect); $portOccupied = $true } catch { $portOccupied = $false }
      } else { $portOccupied = $false }
    } finally { $client.Close() }
    if ($portOccupied) {
      Write-SupervisorLog ('本机端口' + $Port + '有程序监听但未响应助手健康检查，暂停自动重启。')
      Start-Sleep -Seconds 60
      continue
    }
    $now = [DateTime]::UtcNow
    while ($restartTimes.Count -gt 0 -and ($now - $restartTimes.Peek()).TotalMinutes -ge 15) { $null = $restartTimes.Dequeue() }
    if ($restartTimes.Count -ge $restartLimit) {
      Write-SupervisorLog '15分钟内启动失败次数过多，延长重试间隔至5分钟。'
      Start-Sleep -Seconds 300
      continue
    }
    try {
      Write-SupervisorLog '助手未运行，尝试启动。'
      $powershell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
      $arguments = '-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $startScript + '" -Background'
      Start-Process -FilePath $powershell -ArgumentList $arguments -WindowStyle Hidden
      $restartTimes.Enqueue($now)
      Start-Sleep -Seconds $retryDelay
    } catch {
      $restartTimes.Enqueue($now)
      Write-SupervisorLog ('启动失败：' + $_.Exception.Message)
      Start-Sleep -Seconds $retryDelay
      $retryDelay = [Math]::Min($retryDelay * 2, 300)
    }
  }
} catch {
  Write-SupervisorLog ('看护器异常：' + $_.Exception.Message)
  exit 1
} finally {
  if ($ownsMutex) { $mutex.ReleaseMutex() }
  $mutex.Dispose()
}
