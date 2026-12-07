[CmdletBinding()]
param([switch]$Background)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'WpsImageHelper.Common.ps1')
try {
  $context = Get-HelperContext $PSScriptRoot
  Assert-HelperOwnedRoot $context
  $current = Get-Content -LiteralPath (Get-HelperChild $PSScriptRoot 'current.json') -Raw -Encoding UTF8 | ConvertFrom-Json
  if ($current.version -notmatch '^\d+\.\d+\.\d+$' -or $current.directory -notmatch '^versions[\\/]\d+\.\d+\.\d+-[a-f0-9]{12}$') { throw '当前版本记录无效' }
  $payload = Get-HelperChild $PSScriptRoot $current.directory
  $node = Get-HelperChild $payload 'node.exe'
  $helper = Get-HelperChild $payload 'helper.mjs'
  $manifest = Get-Content -LiteralPath (Get-HelperChild $payload 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
  if ($manifest.version -ne $current.version) { throw '安装版本不一致，请重新安装' }
  $health = $null
  try { $health = Invoke-RestMethod -Uri 'http://127.0.0.1:8794/health' -TimeoutSec 2 } catch {}
  if ($null -ne $health -and $health.app -ne 'aibj-wps-images') { throw '端口已被其他程序占用' }
  if ($null -ne $health -and $health.version -ne $current.version) { throw '请先退出旧版图片助手再重试' }
  if ($null -eq $health) {
    Start-Process -FilePath $node -ArgumentList @(('"' + $helper + '"')) -WorkingDirectory $payload -WindowStyle Hidden
    for ($attempt = 0; $attempt -lt 20; $attempt++) {
      Start-Sleep -Milliseconds 250
      try { $health = Invoke-RestMethod -Uri 'http://127.0.0.1:8794/health' -TimeoutSec 1; break } catch {}
    }
  }
  if ($null -eq $health -or $health.app -ne 'aibj-wps-images' -or $health.version -ne $current.version) { throw '助手未启动或版本不符' }
  if (-not $Background) { Start-Process -FilePath 'http://127.0.0.1:8794/' }
} catch {
  # Login remains silent on failure. No watchdog or relaunch loop.
  if (-not $Background) {
    Add-Type -AssemblyName System.Windows.Forms
    [void][Windows.Forms.MessageBox]::Show(('图片助手未能启动：' + $_.Exception.Message), '尚达 PCM 图片助手')
  }
  exit 1
}
