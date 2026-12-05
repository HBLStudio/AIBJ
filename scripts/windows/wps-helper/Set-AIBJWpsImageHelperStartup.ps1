[CmdletBinding(DefaultParameterSetName = 'Enabled')]
param(
  [Parameter(Mandatory, ParameterSetName = 'Enabled')][switch]$Enabled,
  [Parameter(Mandatory, ParameterSetName = 'LegacyDisabled')][switch]$Disabled,
  [string]$InstallRoot = '',
  [switch]$TestMode,
  [string]$TestRegistryFile = ''
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'WpsImageHelper.Common.ps1')
$lock = $null
try {
  if ($Disabled) { throw '开机后台启动为必备项，不支持关闭；如需停止，请退出本次运行' }
  if (-not $Enabled) { throw '开机后台启动为必备项' }
  $root = Resolve-HelperInstallRoot $InstallRoot
  $context = Get-HelperContext $root -TestMode:$TestMode -TestRegistryFile $TestRegistryFile
  Assert-HelperOwnedRoot $context
  $lock = Enter-HelperSettingsLock $context.Root
  $file = Get-HelperChild $context.Root 'settings.json'
  $settings = Read-HelperSettings $context.Root
  $previousText = [IO.File]::ReadAllText($file)
  $previousStartup = Get-HelperStartupValue $context
  $previousTask = Get-HelperScheduledTaskValue $context
  $startupMode = Sync-HelperStartup $context $true
  try {
    $settings.startAtLogin = $true
    Write-HelperJson $file $settings
    Start-HelperBackground $context $startupMode
  } catch {
    Set-HelperStartupValue $context $previousStartup
    if ($startupMode -eq 'ScheduledTask') {
      if ($context.TestMode) { Set-HelperScheduledTaskValue $context ([bool]$previousTask) }
      elseif ($previousTask) { Set-HelperScheduledTaskValue $context $true $previousTask }
      else { Set-HelperScheduledTaskValue $context $false }
    }
    Write-HelperText $file $previousText
    throw
  }
  Write-Output '已启用开机后台启动；助手将在当前用户登录后于后台运行。'
} catch {
  Write-Error ('启动设置未保存：' + $_.Exception.Message)
  exit 1
} finally { Exit-HelperSettingsLock $lock }
