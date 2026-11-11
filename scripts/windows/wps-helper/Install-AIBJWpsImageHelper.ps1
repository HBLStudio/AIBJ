param([string]$InstallDirectory = '', [switch]$NoLaunch, [switch]$NoShortcut)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
# Use Windows PowerShell's own modules even when launched from a PowerShell 7 host.
Import-Module (Join-Path $PSHOME 'Modules\Microsoft.PowerShell.Utility') -Force
Import-Module (Join-Path $PSHOME 'Modules\Microsoft.PowerShell.Management') -Force
try {
  $manifest = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
  if ($manifest.version -notmatch '^\d+\.\d+\.\d+$') { throw '安装包版本无效' }
  foreach ($entry in $manifest.files) {
    if ($entry.path -match '(^[\\/]|:|(^|[\\/])\.\.([\\/]|$))') { throw '安装包文件清单无效' }
    $source = Join-Path $PSScriptRoot $entry.path
    if ((Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash.ToLowerInvariant() -ne $entry.sha256) { throw '安装包内容不完整，请重新下载' }
  }
  if (-not $InstallDirectory) { $InstallDirectory = Join-Path $env:LOCALAPPDATA ('AIBJ\WpsImageHelper\' + $manifest.version) }
  $destination = [IO.Path]::GetFullPath($InstallDirectory)
  New-Item -ItemType Directory -Path $destination -Force | Out-Null
  foreach ($entry in $manifest.files) {
    $target = Join-Path $destination $entry.path
    New-Item -ItemType Directory -Path (Split-Path -Parent $target) -Force | Out-Null
    if ((Test-Path -LiteralPath $target) -and (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash.ToLowerInvariant() -eq $entry.sha256) { continue }
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot $entry.path) -Destination $target -Force
  }
  if (-not $NoShortcut) {
    $menu = Join-Path ([Environment]::GetFolderPath('Programs')) 'AIBJ图片助手.lnk'
    $shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($menu)
    $shortcut.TargetPath = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $shortcut.Arguments = '-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + (Join-Path $destination 'Start-AIBJWpsImageHelper.ps1') + '"'
    $shortcut.WorkingDirectory = $destination
    $shortcut.Save()
  }
  Write-Output '图片助手已安装到当前用户目录，不需要管理员权限，不默认开机启动。'
  if (-not $NoLaunch) { & (Join-Path $destination 'Start-AIBJWpsImageHelper.ps1') }
} catch {
  Write-Output '图片助手安装失败。请确认已完整解压；如已有助手运行，请先在助手页面退出后重试。'
  exit 1
}
