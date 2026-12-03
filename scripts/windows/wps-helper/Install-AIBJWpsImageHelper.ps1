[CmdletBinding()]
param(
  [string]$InstallDirectory = '',
  [switch]$NoLaunch,
  [switch]$NoShortcut,
  [switch]$NonInteractive,
  [switch]$ConfirmInstall,
  [ValidateSet('Enabled', 'Disabled')][string]$StartupChoice = 'Enabled',
  [switch]$TrustOfficialSite,
  [switch]$TestMode,
  [string]$TestRegistryFile = ''
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
# Use Windows PowerShell's own modules even when launched from a PowerShell 7 host.
Import-Module (Join-Path $PSHOME 'Modules\Microsoft.PowerShell.Utility') -Force
Import-Module (Join-Path $PSHOME 'Modules\Microsoft.PowerShell.Management') -Force
. (Join-Path $PSScriptRoot 'WpsImageHelper.Common.ps1')
$lock = $null
$progress = $null
try {
  . (Join-Path $PSScriptRoot 'WpsImageHelper.InstallDialog.ps1')
  if ($TestMode -and -not $NoLaunch) { throw '隔离安装必须指定 -NoLaunch，不能实际启动助手' }
  $context = Get-HelperContext $InstallDirectory -TestMode:$TestMode -TestRegistryFile $TestRegistryFile
  $destination = $context.Root
  $isUpdate = Test-Path -LiteralPath (Get-HelperChild $destination 'settings.json')
  $settings = Read-HelperSettings $destination
  if ($NonInteractive) {
    if (-not $ConfirmInstall) { Write-Output '已取消安装，未更改文件、启动项或菜单。'; exit 0 }
    $choice = @{ Trust = [bool]$TrustOfficialSite }
  } else {
    $choice = Show-HelperInstallDialog $isUpdate $settings
    if (-not $choice.Confirmed) { Write-Output '已取消安装，未更改文件、启动项或菜单。'; exit 0 }
  }
  if (-not $isUpdate) {
    if ($choice.Trust) { $settings.trustedOrigins = @($script:HelperOfficialOrigin) }
  }
  $manifest = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
  if ($manifest.version -notmatch '^\d+\.\d+\.\d+$' -or -not $manifest.files.Count) { throw '安装包版本或文件清单无效' }
  $seen = @{}
  foreach ($entry in $manifest.files) {
    if ($seen.ContainsKey($entry.path) -or $entry.path -in @('settings.json', 'current.json', 'installation.json', 'test-context.json', 'manifest.json')) { throw '安装包包含重复或保留文件' }
    $seen[$entry.path] = $true
    $source = Get-HelperChild $PSScriptRoot $entry.path
    if ((Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash.ToLowerInvariant() -ne $entry.sha256) { throw '安装包内容不完整，请重新下载' }
    if ($null -ne $entry.size -and (Get-Item -LiteralPath $source).Length -ne $entry.size) { throw '安装包文件大小不符' }
  }
  if ($destination -eq $PSScriptRoot -or $PSScriptRoot.StartsWith($destination + '\', [StringComparison]::OrdinalIgnoreCase)) { throw '安装目录不能包含安装包来源' }
  $marker = Get-HelperChild $destination 'installation.json'
  if (Test-Path -LiteralPath $marker) { Assert-HelperOwnedRoot $context }
  elseif (Test-Path -LiteralPath $destination) {
    foreach ($existing in Get-ChildItem -LiteralPath $destination -Force) {
      # The previous installer stored versions directly beneath the shared root.
      if ($existing.Name -eq 'settings.json') { continue }
      if ($existing.PSIsContainer -and $existing.Name -match '^\d+\.\d+\.\d+$' -and (Test-Path -LiteralPath (Join-Path $existing.FullName 'helper.mjs')) -and (Test-Path -LiteralPath (Join-Path $existing.FullName 'node.exe'))) { continue }
      throw '目录内已有其他文件，请选择独立的助手安装目录'
    }
  }
  if (-not (Wait-HelperStopped $context -NonInteractive:$NonInteractive)) { Write-Output '已取消安装，原版本和设置未更改。'; exit 0 }
  if (-not $NonInteractive) { $progress = Show-HelperSetupProgress }
  $packageHash = (Get-FileHash -LiteralPath (Join-Path $PSScriptRoot 'manifest.json') -Algorithm SHA256).Hash.ToLowerInvariant().Substring(0, 12)
  $relative = 'versions\' + $manifest.version + '-' + $packageHash
  $payload = Get-HelperChild $destination $relative
  New-Item -ItemType Directory -Path $destination -Force | Out-Null
  $lock = Enter-HelperSettingsLock $destination
  # The dialog may have been open while the running helper saved a trust change.
  $isUpdate = Test-Path -LiteralPath (Get-HelperChild $destination 'settings.json')
  if ($isUpdate) { $settings = Read-HelperSettings $destination }
  $settings.startAtLogin = $true
  $payloadExisted = Test-Path -LiteralPath $payload
  $snapshots = @{}
  foreach ($file in $script:HelperRootFiles) {
    $target = Get-HelperChild $destination $file
    $snapshots[$target] = if (Test-Path -LiteralPath $target -PathType Leaf) { [IO.File]::ReadAllBytes($target) } else { $null }
  }
  $previousStartup = Get-HelperStartupValue $context
  $previousTask = Get-HelperScheduledTaskValue $context
  $menu = Get-HelperMenuDirectory $context
  $menuSnapshots = @{}
  foreach ($name in @('AIBJ图片助手.lnk', '卸载AIBJ图片助手.lnk')) {
    $file = Get-HelperFullPath (Join-Path $menu $name)
    $menuSnapshots[$file] = if (Test-Path -LiteralPath $file) { [IO.File]::ReadAllBytes($file) } else { $null }
  }
  $startupSynced = $false
  try {
    foreach ($entry in $manifest.files) {
      $target = Get-HelperChild $payload $entry.path
      New-Item -ItemType Directory -Path (Split-Path -Parent $target) -Force | Out-Null
      if ((Test-Path -LiteralPath $target) -and (Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash.ToLowerInvariant() -eq $entry.sha256) { continue }
      Copy-Item -LiteralPath (Get-HelperChild $PSScriptRoot $entry.path) -Destination $target -Force
    }
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'manifest.json') -Destination (Get-HelperChild $payload 'manifest.json') -Force
    foreach ($file in $script:HelperRootFiles) {
      if ($seen.ContainsKey($file)) { Copy-Item -LiteralPath (Get-HelperChild $payload $file) -Destination (Get-HelperChild $destination $file) -Force }
    }
    if ($context.TestMode) { Write-HelperJson (Get-HelperChild $destination 'test-context.json') @{ registryFile = $context.RegistryFile } }
    Write-HelperJson (Get-HelperChild $destination 'settings.json') $settings
    Write-HelperJson $marker @{ app = 'aibj-wps-images'; installRoot = $destination }
    Sync-HelperStartup $context $true
    $startupSynced = $true
    if (-not $NoShortcut) {
      New-Item -ItemType Directory -Path $menu -Force | Out-Null
      $shell = New-Object -ComObject WScript.Shell
      foreach ($name in @('AIBJ图片助手.lnk', '卸载AIBJ图片助手.lnk')) {
        $shortcut = $shell.CreateShortcut((Join-Path $menu $name))
        $shortcut.WorkingDirectory = $destination
        $shortcut.WindowStyle = 7
        if ($name -eq 'AIBJ图片助手.lnk') {
          $shortcut.TargetPath = Join-Path $env:SystemRoot 'System32\wscript.exe'
          $shortcut.Arguments = '"' + (Get-HelperChild $destination 'Launch-AIBJWpsImageHelper.vbs') + '"'
        } else {
          $shortcut.TargetPath = Join-Path $env:SystemRoot 'System32\wscript.exe'
          $shortcut.Arguments = '"' + (Get-HelperChild $destination 'Uninstall-AIBJWpsImageHelper.vbs') + '"'
        }
        $shortcut.Save()
      }
    }
    Write-HelperJson (Get-HelperChild $destination 'current.json') @{ version = $manifest.version; directory = $relative }
    if (-not $NoLaunch) { Start-HelperScheduledTask $context }
  } catch {
    $failure = $_
    foreach ($target in $snapshots.Keys) {
      if ($null -ne $snapshots[$target]) { [IO.File]::WriteAllBytes($target, $snapshots[$target]) }
      elseif (Test-Path -LiteralPath $target -PathType Leaf) { Remove-Item -LiteralPath $target }
    }
    if (-not $NoShortcut) {
      foreach ($target in $menuSnapshots.Keys) {
        if ($null -ne $menuSnapshots[$target]) { [IO.File]::WriteAllBytes($target, $menuSnapshots[$target]) }
        elseif (Test-Path -LiteralPath $target) { Remove-Item -LiteralPath $target }
      }
    }
    if ($startupSynced) {
      Set-HelperStartupValue $context $previousStartup
      if ($context.TestMode) { Set-HelperScheduledTaskValue $context ([bool]$previousTask) }
      elseif ($previousTask) { Set-HelperScheduledTaskValue $context $true $previousTask }
      else { Set-HelperScheduledTaskValue $context $false }
    }
    if (-not $payloadExisted) {
      $failedPayload = Get-HelperChild $destination $relative
      if (Test-Path -LiteralPath $failedPayload -PathType Container) { Remove-Item -LiteralPath $failedPayload -Recurse -Force }
      $versions = Get-HelperChild $destination 'versions'
      if ((Test-Path -LiteralPath $versions -PathType Container) -and -not (Get-ChildItem -LiteralPath $versions -Force | Select-Object -First 1)) { Remove-Item -LiteralPath $versions }
    }
    throw $failure
  }
  Write-Output '图片助手已安装到当前用户目录。开机后台启动为必备设置；网站信任按确认选择生效，更新保留原网站信任。'
  if (-not $NonInteractive) {
    $progress.Dispose(); $progress = $null
    [Windows.Forms.MessageBox]::Show('图片助手已准备好。请返回网页检查连接，再重新复制WPS图片区域并粘贴。', '安装完成', 'OK', 'Information') | Out-Null
  }
} catch {
  if ($null -ne $progress) { $progress.Dispose(); $progress = $null }
  Write-Output ('图片助手安装失败：' + $_.Exception.Message)
  if (-not $NonInteractive) { Show-HelperSetupFailure '安装' $_.Exception.Message }
  exit 1
} finally {
  if ($null -ne $progress) { $progress.Dispose() }
  Exit-HelperSettingsLock $lock
}
