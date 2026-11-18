param(
  [string]$ProjectRoot = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)),
  [string]$ServiceDirectory = 'C:\ProgramData\AIBJ\services',
  [string]$CaddyDirectory = 'C:\ProgramData\AIBJ\caddy',
  [string]$WinSwDirectory = 'C:\ProgramData\AIBJ\winsw',
  [string]$LogDirectory = 'C:\ProgramData\AIBJ\logs\service',
  [string]$ProxyDataDirectory = 'C:\ProgramData\AIBJ\caddy-data',
  [string]$PublisherSid = ([Security.Principal.WindowsIdentity]::GetCurrent().User.Value),
  [string]$BackupPath = '',
  [string]$ReportPath = '',
  [ValidatePattern('^(Local|Global)\\[A-Za-z0-9._-]+$')]
  [string]$MutexName = 'Global\AIBJ-Publish',
  [switch]$Apply,
  [switch]$Restore,
  [switch]$SecretsOnly
)
$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSVersion.Major -lt 7) { throw 'Host permission management requires PowerShell 7.' }
. (Join-Path $PSScriptRoot 'AIBJ-HostPermissions.ps1')
if ($Apply -and $Restore) { throw 'Apply and Restore cannot be used together.' }
$ProjectRoot = Get-AibjPhysicalRoot $ProjectRoot
$watcherSid = Get-AibjServiceSid 'AIBJ-Watcher'
$caddySid = Get-AibjServiceSid 'AIBJ-Caddy'
$envPath = Join-Path $ProjectRoot '.env'
$policyPath = Join-Path $ProjectRoot '.aibj-host-permissions.json'
$external = @(
  @{ Path=$ServiceDirectory; Kind='Public' }, @{ Path=$CaddyDirectory; Kind='Public' },
  @{ Path=$WinSwDirectory; Kind='Public' }, @{ Path=$LogDirectory; Kind='Runtime' }, @{ Path=$ProxyDataDirectory; Kind='ProxyData' }
)
$mutex = $null
try {
  if ($Apply -and -not $SecretsOnly) { Assert-AibjProjectBoundary $ProjectRoot $PublisherSid }
  if ($Restore) {
    if (-not $BackupPath) { throw 'Restore requires an exact private BackupPath.' }
    $roots = @(@('.env','.aibj-host-permissions.json','package.json','package-lock.json','api','web','worker','shared','scripts','dist','node_modules','data','deploy','releases','logs','backups') |
      ForEach-Object { Join-Path $ProjectRoot $_ } | Where-Object { Test-Path -LiteralPath $_ })
    $roots += @($external.Path | Where-Object { Test-Path -LiteralPath $_ })
    $saved = Read-AibjPermissionBackup -Path $BackupPath -ProjectRoot $ProjectRoot -AllowedRoots @($roots) -PublisherSid $PublisherSid
    $secretRestore = $SecretsOnly -and @($saved.Entries).Count -eq 1 -and $saved.Entries[0].Path -eq $envPath
    if ($SecretsOnly -and -not $secretRestore) { throw 'SecretsOnly restore requires exactly the environment file backup.' }
    if (-not $secretRestore) { $mutex = Enter-AibjHostMutex -Name $MutexName -ProjectRoot $ProjectRoot; Assert-AibjHostMaintenance $ProjectRoot }
    Restore-AibjPermissions -Backup $saved.Entries -AllowedRoots @($roots)
    if (-not $secretRestore -and $saved.PolicyCreatedAfterApply -eq $true -and (Test-Path -LiteralPath $policyPath)) {
      Assert-AibjTrustedFile -Path $policyPath -PublisherSid $PublisherSid
      Remove-Item -LiteralPath $policyPath -Force
    }
    Write-Host "Restored and verified $(@($saved.Entries).Count) original access policies."
    return
  }
  if ($SecretsOnly) { $targets = @([pscustomobject]@{Path=$envPath;Kind='Secret'}) }
  else { $targets = @(Get-AibjHostTargets $ProjectRoot $external | Sort-Object Path -Unique) }
  if (-not $Apply) {
    $report = Get-AibjHostAudit $targets
    if ($ReportPath) { $report | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $ReportPath -Encoding utf8 }
    $report | ConvertTo-Json -Depth 6
    return
  }
  if (-not $BackupPath) { throw 'Apply requires an explicit private BackupPath outside the permission targets.' }
  if (-not $SecretsOnly) {
    $mutex = Enter-AibjHostMutex -Name $MutexName -ProjectRoot $ProjectRoot
    Assert-AibjHostMaintenance $ProjectRoot
  }
  $changes = @($targets | Where-Object { $_.Kind -ne 'Root' })
  Assert-AibjDaclWritable @($changes.Path)
  foreach ($target in $changes) {
    if (Test-AibjPathWithin ([IO.Path]::GetFullPath($BackupPath)) $target.Path) { throw 'Permission backup must be outside target trees.' }
  }
  $policy = @{
    SchemaVersion=1; Enabled=$true; ProjectRoot=$ProjectRoot; PublisherSid=$PublisherSid
    WatcherSid=$watcherSid; CaddySid=$caddySid; ExternalRoots=@($external | Where-Object { Test-Path -LiteralPath $_.Path })
  }
  $policyExisted = Test-Path -LiteralPath $policyPath
  if (-not $SecretsOnly -and $policyExisted) {
    $oldPolicy = Read-AibjHostPolicy $ProjectRoot $PublisherSid
    $oldRoots = @($oldPolicy.ExternalRoots | ForEach-Object { "$($_.Path)|$($_.Kind)" } | Sort-Object) -join "`n"
    $newRoots = @($policy.ExternalRoots | ForEach-Object { "$($_.Path)|$($_.Kind)" } | Sort-Object) -join "`n"
    if (-not $oldPolicy.Enabled -or $oldRoots -ne $newRoots) {
      throw 'Existing strict policy configuration differs; review it before replacing its settings.'
    }
  }
  $backup = @(Get-AibjPermissionBackup @($changes.Path))
  Assert-AibjBackupEntries -Entries $backup -AllowedRoots @($changes.Path)
  Write-AibjPrivateJson -Path $BackupPath -Value @{
    SchemaVersion=1; ProjectRoot=$ProjectRoot; CreatedAt=[datetime]::UtcNow.ToString('o')
    Entries=$backup; PolicyCreatedAfterApply=(-not $SecretsOnly -and -not $policyExisted)
  }
  if (-not $SecretsOnly) { Assert-AibjHostMaintenance $ProjectRoot }
  try {
    foreach ($target in $changes | Sort-Object { $_.Path.Length } -Descending) {
      Set-AibjRestrictedPermission -Path $target.Path -PublisherSid $PublisherSid -WatcherSid $watcherSid -CaddySid $caddySid -Kind $target.Kind
    }
    if (-not $SecretsOnly) {
      if (-not $policyExisted) {
        Write-AibjHostPolicy $policy
      }
      Assert-AibjHostPolicy $policy | Out-Null
    }
  } catch {
    $original = $_
    try {
      if (-not $SecretsOnly -and -not $policyExisted -and (Test-Path -LiteralPath $policyPath)) { Remove-Item -LiteralPath $policyPath -Force }
      Restore-AibjPermissions -Backup $backup -AllowedRoots @($changes.Path)
    } catch { throw "Permission application failed: $($original.Exception.Message); rollback incomplete: $($_.Exception.Message). Retain $BackupPath." }
    throw $original
  }
  Write-Host "Applied and verified $($changes.Count) access policies. Original policies saved: $BackupPath"
  Write-Host 'No service identity or service state was changed. Service migration and runtime acceptance are separate.'
} finally {
  if ($mutex) { $mutex.ReleaseMutex(); $mutex.Dispose() }
}
