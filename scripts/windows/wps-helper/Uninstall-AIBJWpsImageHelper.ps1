[CmdletBinding()]
param(
  [string]$InstallRoot = $PSScriptRoot,
  [switch]$NonInteractive,
  [switch]$ConfirmUninstall,
  [switch]$TestMode,
  [string]$TestRegistryFile = ''
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'WpsImageHelper.Common.ps1')
. (Join-Path $PSScriptRoot 'WpsImageHelper.InstallDialog.ps1')
$lock = $null
try {
  $context = Get-HelperContext $InstallRoot -TestMode:$TestMode -TestRegistryFile $TestRegistryFile
  Assert-HelperOwnedRoot $context
  if ($NonInteractive) {
    if (-not $ConfirmUninstall) { Write-Output '已取消卸载。'; exit 0 }
  } else {
    Add-Type -AssemblyName System.Windows.Forms
    $answer = [Windows.Forms.MessageBox]::Show(
      '卸载将移除当前用户的登录计划任务和旧启动项、助手开始菜单入口、已保存网站信任及启动设置，并删除助手安装文件。卸载程序会自动结束图片助手；不会删除网页中已保存的业务图片。是否继续？',
      '卸载尚达 PCM 图片助手', 'OKCancel', 'Question')
    if ($answer -ne [Windows.Forms.DialogResult]::OK) { Write-Output '已取消卸载。'; exit 0 }
  }
  if (-not (Wait-HelperStopped $context -NonInteractive:$NonInteractive)) { Write-Output '已取消卸载。'; exit 0 }
  $root = $context.Root
  $lock = Enter-HelperSettingsLock $root
  $files = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
  $directories = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
  foreach ($file in $script:HelperRootFiles) { $null = $files.Add((Get-HelperChild $root $file)) }
  $versions = Get-HelperChild $root 'versions'
  if (Test-Path -LiteralPath $versions) {
    foreach ($version in Get-ChildItem -LiteralPath $versions -Force) {
      $null = Get-HelperFullPath $version.FullName
      if (-not $version.PSIsContainer -or $version.Name -notmatch '^\d+\.\d+\.\d+-[a-f0-9]{12}$') { continue }
      $manifestPath = Get-HelperChild $version.FullName 'manifest.json'
      if (-not (Test-Path -LiteralPath $manifestPath)) { continue }
      $manifest = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
      if ($manifest.version -notmatch '^\d+\.\d+\.\d+$' -or -not $version.Name.StartsWith($manifest.version + '-')) { throw '版本目录不符，停止卸载' }
      foreach ($entry in $manifest.files) {
        $file = Get-HelperChild $version.FullName $entry.path
        $null = $files.Add($file)
        $parent = [IO.Path]::GetDirectoryName($file)
        while ($parent -and $parent.StartsWith($versions + '\', [StringComparison]::OrdinalIgnoreCase)) {
          $null = $directories.Add($parent)
          $parent = [IO.Path]::GetDirectoryName($parent)
        }
      }
      $null = $files.Add($manifestPath)
      $null = $directories.Add($version.FullName)
    }
    $null = $directories.Add($versions)
  }
  # Validate every owned target before changing anything. Never recursively
  # delete an install root: user files and unrecognized directories survive.
  foreach ($file in $files) {
    $null = Get-HelperFullPath $file
    if ((Test-Path -LiteralPath $file) -and -not (Test-Path -LiteralPath $file -PathType Leaf)) { throw '安装文件已变为目录，停止卸载' }
  }
  $menu = Get-HelperMenuDirectory $context
  $shortcuts = @()
  foreach ($name in @('尚达 PCM 图片助手.lnk', '卸载尚达 PCM 图片助手.lnk', 'AIBJ图片助手.lnk', '卸载AIBJ图片助手.lnk')) {
    $link = Get-HelperFullPath (Join-Path $menu $name)
    if (Test-Path -LiteralPath $link) {
      $shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($link)
      if ($shortcut.WorkingDirectory -ne $root) { throw '开始菜单入口不属于此安装目录，停止卸载' }
      $shortcuts += $link
    }
  }
  $startup = Get-HelperStartupValue $context
  if ($startup -and -not $startup.Contains('"' + (Get-HelperChild $root 'Launch-AIBJWpsImageHelper.vbs') + '"')) { throw '启动项不属于此安装目录，停止卸载' }
  Sync-HelperStartup $context $false
  foreach ($link in $shortcuts) { Remove-Item -LiteralPath $link }
  foreach ($file in $files) { if (Test-Path -LiteralPath $file -PathType Leaf) { Remove-Item -LiteralPath $file } }
  foreach ($directory in ($directories | Sort-Object Length -Descending)) {
    if ((Test-Path -LiteralPath $directory) -and -not (Get-ChildItem -LiteralPath $directory -Force | Select-Object -First 1)) { Remove-Item -LiteralPath $directory }
  }
  Exit-HelperSettingsLock $lock
  $lock = $null
  if (-not (Get-ChildItem -LiteralPath $root -Force | Select-Object -First 1)) { Remove-Item -LiteralPath $root }
  Write-Output '已卸载：当前用户登录任务、旧启动项、菜单、网站信任与设置已移除。目录中其他文件予以保留；未强制关闭助手。'
  if (-not $NonInteractive) { [Windows.Forms.MessageBox]::Show('图片助手已卸载。网页中已保存的业务图片不受影响。', '卸载完成', 'OK', 'Information') | Out-Null }
} catch {
  $failure = $_
  $diagnostics = '错误：' + $failure.Exception.Message
  try { Exit-HelperSettingsLock $lock }
  catch { $diagnostics += [Environment]::NewLine + '释放卸载锁时的错误：' + $_.Exception.Message }
  finally { $lock = $null }
  Write-Output ('卸载未完成：' + $failure.Exception.Message)
  if (-not $NonInteractive) { Show-HelperSetupFailure '卸载' $failure.Exception.Message $diagnostics }
  exit 1
} finally { Exit-HelperSettingsLock $lock }
