[CmdletBinding(DefaultParameterSetName = 'Enabled')]
param(
  [Parameter(Mandatory, ParameterSetName = 'Enabled')][switch]$Enabled,
  [Parameter(Mandatory, ParameterSetName = 'Disabled')][switch]$Disabled,
  [string]$InstallRoot = '',
  [switch]$TestMode,
  [string]$TestRegistryFile = ''
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'WpsImageHelper.Common.ps1')
$lock = $null
try {
  if (-not $Enabled -and -not $Disabled) { throw '请选择启用或关闭开机后台启动' }
  $root = Resolve-HelperInstallRoot $InstallRoot
  $context = Get-HelperContext $root -TestMode:$TestMode -TestRegistryFile $TestRegistryFile
  Assert-HelperOwnedRoot $context
  $lock = Enter-HelperSettingsLock $context.Root
  $file = Get-HelperChild $context.Root 'settings.json'
  $settings = Read-HelperSettings $context.Root
  $previousText = [IO.File]::ReadAllText($file)
  $previousStartup = Get-HelperStartupValue $context
  try {
    Sync-HelperStartup $context ([bool]$Enabled)
    $settings.startAtLogin = [bool]$Enabled
    Write-HelperJson $file $settings
  } catch {
    Set-HelperStartupValue $context $previousStartup
    Write-HelperText $file $previousText
    throw
  }
  if ($Enabled) { Write-Output '已启用：下次登录时在后台启动；本次不会自动拉起助手。' }
  else { Write-Output '已关闭开机后台启动；本次运行状态不变。' }
} catch {
  Write-Error ('启动设置未保存：' + $_.Exception.Message)
  exit 1
} finally { Exit-HelperSettingsLock $lock }
