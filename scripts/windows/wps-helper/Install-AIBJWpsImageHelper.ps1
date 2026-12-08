[CmdletBinding()]
param(
  [string]$InstallDirectory = '',
  [switch]$NoLaunch,
  [switch]$NoShortcut,
  [switch]$NonInteractive,
  [switch]$ConfirmInstall,
  [switch]$QuickInstall,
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
$stage = '准备安装'
$rollbackError = $null
$startupWarning = $null

function Get-InstallFailureDetails([string]$Step, [System.Management.Automation.ErrorRecord]$Failure) {
  $details = @(
    ('步骤：' + $Step)
    ('错误：' + $Failure.Exception.Message)
    ('错误编号：' + $Failure.FullyQualifiedErrorId)
    ('Windows 错误值：0x' + $Failure.Exception.HResult.ToString('X8'))
  )
  for ($cause = $Failure.Exception.InnerException; $cause; $cause = $cause.InnerException) {
    $details += '底层错误（0x' + $cause.HResult.ToString('X8') + '）：' + $cause.Message
  }
  if ($Failure.InvocationInfo.MyCommand.Name) { $details += '失败操作：' + $Failure.InvocationInfo.MyCommand.Name }
  if ($Failure.ScriptStackTrace) { $details += $Failure.ScriptStackTrace }
  if ($Failure.Exception.Data.Contains('AIBJStartupRollbackError')) {
    $details += '恢复启动设置时的错误：' + $Failure.Exception.Data['AIBJStartupRollbackError']
  }
  return $details -join [Environment]::NewLine
}

try {
  . (Join-Path $PSScriptRoot 'WpsImageHelper.InstallDialog.ps1')
  if ($TestMode -and -not $NoLaunch) { throw '隔离安装必须指定 -NoLaunch，不能实际启动助手' }
  $context = Get-HelperContext $InstallDirectory -TestMode:$TestMode -TestRegistryFile $TestRegistryFile
  $destination = $context.Root
  $isUpdate = Test-Path -LiteralPath (Get-HelperChild $destination 'settings.json')
  $settings = Read-HelperSettings $destination
  if ($QuickInstall) {
    $choice = @{ Trust = $true }
  } elseif ($NonInteractive) {
    if (-not $ConfirmInstall) { Write-Output '已取消安装，未更改文件、启动项或菜单。'; exit 0 }
    $choice = @{ Trust = [bool]$TrustOfficialSite }
  } else {
    $choice = Show-HelperInstallDialog $isUpdate $settings
    if (-not $choice.Confirmed) { Write-Output '已取消安装，未更改文件、启动项或菜单。'; exit 0 }
  }
  if (-not $isUpdate) {
    if ($choice.Trust) { $settings.trustedOrigins = @($script:HelperOfficialOrigin) }
  }
  $stage = '核对安装包文件'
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
  $stage = '检查现有安装并自动结束旧助手'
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
  if (-not $NonInteractive) { $progress = Show-HelperSetupProgress }
  if ($QuickInstall) {
    Stop-HelperForInstall $context
  } elseif (-not (Wait-HelperStopped $context -NonInteractive:$NonInteractive)) {
    Write-Output '已取消安装，原版本和设置未更改。'; exit 0
  }
  $stage = '备份现有安装文件'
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
  $stage = '读取现有后台启动设置'
  $previousStartup = Get-HelperStartupValue $context
  $previousTask = Get-HelperScheduledTaskValue $context
  $stage = '读取开始菜单快捷方式'
  $menu = Get-HelperMenuDirectory $context
  $menuSnapshots = @{}
  $shortcutNames = @('尚达 PCM 图片助手.lnk', '卸载尚达 PCM 图片助手.lnk')
  $legacyShortcutNames = @('AIBJ图片助手.lnk', '卸载AIBJ图片助手.lnk')
  foreach ($name in @($shortcutNames + $legacyShortcutNames)) {
    $file = Get-HelperFullPath (Join-Path $menu $name)
    $menuSnapshots[$file] = if (Test-Path -LiteralPath $file) { [IO.File]::ReadAllBytes($file) } else { $null }
  }
  $startupMode = $null
  try {
    $stage = '写入助手文件和设置'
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
    $stage = '登记 Windows 登录后的后台启动'
    $startupMode = Sync-HelperStartup $context $true
    if (-not $NoShortcut) {
      $stage = '创建开始菜单快捷方式'
      New-Item -ItemType Directory -Path $menu -Force | Out-Null
      $shell = New-Object -ComObject WScript.Shell
      foreach ($name in $shortcutNames) {
        $shortcut = $shell.CreateShortcut((Join-Path $menu $name))
        $shortcut.WorkingDirectory = $destination
        $shortcut.WindowStyle = 7
        if ($name -eq $shortcutNames[0]) {
          $shortcut.TargetPath = Join-Path $env:SystemRoot 'System32\wscript.exe'
          $shortcut.Arguments = '"' + (Get-HelperChild $destination 'Launch-AIBJWpsImageHelper.vbs') + '"'
        } else {
          $shortcut.TargetPath = Join-Path $env:SystemRoot 'System32\wscript.exe'
          $shortcut.Arguments = '"' + (Get-HelperChild $destination 'Uninstall-AIBJWpsImageHelper.vbs') + '"'
        }
        $shortcut.Save()
      }
      foreach ($name in $legacyShortcutNames) {
        $legacy = Join-Path $menu $name
        if (-not (Test-Path -LiteralPath $legacy)) { continue }
        $shortcut = $shell.CreateShortcut($legacy)
        if ($shortcut.WorkingDirectory -eq $destination) { Remove-Item -LiteralPath $legacy -Force }
      }
    }
    $stage = '启用本次安装的版本'
    Write-HelperJson (Get-HelperChild $destination 'current.json') @{ version = $manifest.version; directory = $relative }
    if (-not $NoLaunch) {
      $stage = '启动当前用户的后台助手'
      $stopFile = Get-HelperChild $destination 'stop-this-session.json'
      if (Test-Path -LiteralPath $stopFile) { Remove-Item -LiteralPath $stopFile -Force }
      Start-HelperBackground $context $startupMode -Installed
      $health = $null
      $healthDeadline = [DateTime]::UtcNow.AddSeconds(20)
      while ([DateTime]::UtcNow -lt $healthDeadline) {
        $health = Get-HelperHealth -TimeoutMilliseconds 800
        if ($health -and $health.app -eq 'aibj-wps-images' -and $health.version -eq $manifest.version) { break }
        $health = $null
        $remaining = [int](($healthDeadline - [DateTime]::UtcNow).TotalMilliseconds)
        if ($remaining -gt 0) { Start-Sleep -Milliseconds ([Math]::Min(500, $remaining)) }
      }
      if (-not $health) {
        $startupWarning = '文件已安装，但后台助手没有在 20 秒内启动。请右键任务栏托盘中的图片助手，选择「重新打开助手」；如果仍无法连接，请重新运行安装文件。'
      }
    }
  } catch {
    $failure = $_
    try {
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
      if ($startupMode) {
        Set-HelperStartupValue $context $previousStartup
        if ($startupMode -eq 'ScheduledTask') {
          if ($context.TestMode) { Set-HelperScheduledTaskValue $context ([bool]$previousTask) }
          elseif ($previousTask) { Set-HelperScheduledTaskValue $context $true $previousTask }
          else { Set-HelperScheduledTaskValue $context $false }
        }
      }
      if (-not $payloadExisted) {
        $failedPayload = Get-HelperChild $destination $relative
        if ($failedPayload -ne $payload) { throw '待清理的版本目录与本次安装不一致' }
        if (Test-Path -LiteralPath $failedPayload -PathType Container) { Remove-Item -LiteralPath $failedPayload -Recurse -Force }
        $versions = Get-HelperChild $destination 'versions'
        if ((Test-Path -LiteralPath $versions -PathType Container) -and -not (Get-ChildItem -LiteralPath $versions -Force | Select-Object -First 1)) { Remove-Item -LiteralPath $versions }
      }
    } catch { $rollbackError = $_ }
    throw $failure
  }
  $stage = '释放安装锁'
  Exit-HelperSettingsLock $lock
  $lock = $null
  $stage = '显示安装完成结果'
  Write-Output '图片助手已安装到当前用户目录。开机后台启动为必备设置；首次安装自动信任正式网站，更新保留原网站信任。'
  if (-not $NonInteractive) {
    if ($null -ne $progress) { $progress.Dispose() }
    $progress = $null
    if ($startupWarning) { [Windows.Forms.MessageBox]::Show($startupWarning, '安装完成，但助手未启动', 'OK', 'Warning') | Out-Null }
    elseif ($QuickInstall) { Show-HelperSetupComplete $(if ($isUpdate) { '图片助手已更新，可以继续粘贴图片了。' } else { '图片助手已安装好，可以回去粘贴图片了。' }) }
    else { [Windows.Forms.MessageBox]::Show('图片助手已准备好。请返回网页检查连接，再重新复制WPS图片区域并粘贴。', '安装完成', 'OK', 'Information') | Out-Null }
  }
} catch {
  $failure = $_
  if ($null -ne $progress) { $progress.Dispose(); $progress = $null }
  $diagnostics = Get-InstallFailureDetails $stage $failure
  if ($rollbackError) { $diagnostics += [Environment]::NewLine + (Get-InstallFailureDetails '恢复安装前的状态' $rollbackError) }
  try { Exit-HelperSettingsLock $lock }
  catch { $diagnostics += [Environment]::NewLine + (Get-InstallFailureDetails '释放安装锁' $_) }
  finally { $lock = $null }
  Write-Output ('图片助手安装失败：' + $failure.Exception.Message)
  Write-Output $diagnostics
  if (-not $NonInteractive) { Show-HelperSetupFailure '安装' $failure.Exception.Message $diagnostics }
  exit 1
} finally {
  if ($null -ne $progress) { $progress.Dispose() }
  Exit-HelperSettingsLock $lock
}
