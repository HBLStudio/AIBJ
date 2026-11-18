param(
  [string]$ProjectRoot = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)),
  [string]$ServiceDirectory = 'C:\ProgramData\AIBJ\services',
  [string]$BackupDirectory = '',
  [string]$PublisherSid = ([Security.Principal.WindowsIdentity]::GetCurrent().User.Value),
  [ValidatePattern('^(Local|Global)\\[A-Za-z0-9._-]+$')]
  [string]$MutexName = 'Global\AIBJ-Publish',
  [switch]$Apply,
  [switch]$Restore
)
$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSVersion.Major -lt 7) { throw 'Service identity migration requires PowerShell 7.' }
if ($Apply -and $Restore) { throw 'Apply and Restore cannot be combined.' }
$migrationPreparation = [ordered]@{
  Status = 'Blocked'
  UnverifiedPreparation = @(
    'Shared cross-identity publish mutex policy'
    'Actual executable and dependency directories'
    'Actual Caddy storage configuration'
  )
  MaintenanceAcceptance = 'Pending'
  PendingAcceptance = @('Low-privilege startup and recovery', 'Both mutex creation orders', 'Caddy reload and runtime data writes')
}
# File ACL verification cannot certify these capabilities. Until independent
# checks exist, block new identity changes before discovery or any side effects.
# A trusted backup restore remains available under its existing maintenance gate.
if ($Apply) {
  throw 'Service identity Apply is disabled: shared cross-identity mutex policy, actual runtime/dependency directories and actual Caddy storage are not verified. Low-privilege startup, both mutex creation orders, reload and data writes remain pending maintenance-window acceptance. No service changes were attempted.'
}
. (Join-Path $PSScriptRoot 'AIBJ-HostPermissions.ps1')
$ProjectRoot = Get-AibjPhysicalRoot $ProjectRoot
$ServiceDirectory = (Assert-AibjOrdinaryPath $ServiceDirectory).FullName
$services = @('AIBJ-Caddy', 'AIBJ-Watcher')
$current = foreach ($name in $services) {
  $service = Get-CimInstance Win32_Service -Filter "Name='$name'"
  if (-not $service) { throw "Service is not installed: $name" }
  $xmlPath = Join-Path $ServiceDirectory "$name.xml"
  [void](Assert-AibjOrdinaryPath $xmlPath)
  $xml = [xml](Get-Content -Raw -LiteralPath $xmlPath)
  if ($xml.service.id -ne $name) { throw "Service XML identity does not match: $xmlPath" }
  $expectedWrapper = Join-Path $ServiceDirectory "$name.exe"
  if ($service.PathName.Trim('"') -ne $expectedWrapper) { throw "Installed service wrapper does not match the selected directory: $name" }
  [pscustomobject]@{ Name = $name; State = $service.State; CurrentAccount = $service.StartName; TargetAccount = "NT SERVICE\$name"; XmlPath = $xmlPath }
}
if (-not $Apply -and -not $Restore) {
  $policy = Read-AibjHostPolicy $ProjectRoot $PublisherSid
  $verification = if ($policy -and $policy.Enabled) { Assert-AibjHostPolicy $policy } else { @{Verified=$false;Reason='Strict physical host policy is not enabled; migration remains incomplete.'} }
  [pscustomobject]@{
    Mode = 'ReadOnly'; Services = @($current); HostPermissions = $verification
    MigrationPreparation = $migrationPreparation
    Requirements = @('Maintenance window', 'Stopped services and drained API/Worker', 'Verified restricted file permissions', 'Administrator service-control access')
  } | ConvertTo-Json -Depth 5
  exit 0
}
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
if (-not ([Security.Principal.WindowsPrincipal]::new($identity)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'Windows service-control administrator access is required. No elevation or service changes were attempted.'
}
$mutex = Enter-AibjHostMutex -Name $MutexName -ProjectRoot $ProjectRoot
try {
Assert-AibjHostMaintenance $ProjectRoot
if (-not $BackupDirectory) { throw 'An explicit private BackupDirectory is required.' }
$backup = [IO.Path]::GetFullPath($BackupDirectory)
$manifestPath = Join-Path $backup 'service-identities.json'

function Set-AibjServiceIdentity([string]$Name, [string]$Account) {
  $service = Get-CimInstance Win32_Service -Filter "Name='$Name'"
  if ($service.State -ne 'Stopped') { throw "Service started during migration: $Name" }
  $result = Invoke-CimMethod -InputObject $service -MethodName Change -Arguments @{ StartName = $Account; StartPassword = '' }
  if ($result.ReturnValue -ne 0) { throw "Service account change failed: $Name (Windows $($result.ReturnValue))." }
  if ((Get-CimInstance Win32_Service -Filter "Name='$Name'").StartName -ne $Account) { throw "Service account verification failed: $Name" }
}
function Restore-AibjServiceIdentityBackup($Saved) {
  if (@($Saved.Services).Count -ne 2 -or @($Saved.Services.Name | Sort-Object -Unique).Count -ne 2) { throw 'Identity backup must contain both distinct services.' }
  # Validate every account, path and original XML before changing the first service.
  foreach ($item in $Saved.Services) {
    if ($item.Name -notin $services -or $item.CurrentAccount -notin @('LocalSystem', "NT SERVICE\$($item.Name)")) { throw 'Unsupported account in identity backup.' }
    [void](Assert-AibjOrdinaryPath (Join-Path $ServiceDirectory "$($item.Name).xml"))
    $bytes = [Convert]::FromBase64String($item.XmlBytes)
    if ([Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes)) -ne $item.XmlSha256 -or
        ([xml][Text.Encoding]::UTF8.GetString($bytes)).service.id -ne $item.Name) { throw 'Original XML integrity check failed.' }
  }
  foreach ($item in $Saved.Services) {
    Assert-AibjHostMaintenance $ProjectRoot
    Set-AibjServiceIdentity $item.Name $item.CurrentAccount
    [IO.File]::WriteAllBytes((Join-Path $ServiceDirectory "$($item.Name).xml"), [Convert]::FromBase64String($item.XmlBytes))
  }
}
if ($Restore) {
  $saved = Read-AibjTrustedJson -Path $manifestPath -PublisherSid $PublisherSid -Private
  if ($saved.SchemaVersion -ne 2 -or $saved.ServiceDirectory -ne $ServiceDirectory -or $saved.ProjectRoot -ne $ProjectRoot) { throw 'Identity backup does not match this physical host.' }
  Restore-AibjServiceIdentityBackup $saved
  Write-Host 'Restored prior service accounts and XML; services remain stopped for validation.'
  exit 0
}
foreach ($item in $current) {
  if ($item.CurrentAccount -notin @('LocalSystem', $item.TargetAccount)) { throw 'Custom accounts require their existing credential-aware migration workflow; no password is requested or stored here.' }
}
# File policy verification is intentionally explicit; merely generating XML is insufficient.
$policy = Read-AibjHostPolicy $ProjectRoot $PublisherSid
if (-not $policy -or -not $policy.Enabled) { throw 'Enable and verify the complete physical host permission policy before migration.' }
Assert-AibjHostPolicy $policy | Out-Null
foreach ($required in @('.env','scripts/windows/Watch-AIBJActiveRelease.ps1','scripts/windows/Recover-AIBJActiveRelease.ps1','deploy/caddy/Caddyfile','data')) {
  [void](Assert-AibjOrdinaryPath (Join-Path $ProjectRoot $required))
}
foreach ($item in $current) {
  $wrapper = Join-Path $ServiceDirectory "$($item.Name).exe"
  [void](Assert-AibjOrdinaryPath $wrapper)
  if (-not @($policy.ExternalRoots | Where-Object { Test-AibjPathWithin $wrapper $_.Path }).Count) { throw 'Service wrapper is not covered by the verified host policy.' }
  $xml = [xml](Get-Content -Raw -LiteralPath $item.XmlPath)
  Assert-AibjTrustedFile -Path (Get-AibjPhysicalPath $xml.service.executable) -PublisherSid $PublisherSid
}
if (Test-Path -LiteralPath $backup) { throw 'Use a new backup directory; never overwrite a prior identity backup.' }
New-AibjPrivateDirectory $backup
$originals = foreach ($item in $current) {
  $bytes = [IO.File]::ReadAllBytes($item.XmlPath)
  @{Name=$item.Name; CurrentAccount=$item.CurrentAccount; XmlBytes=[Convert]::ToBase64String($bytes); XmlSha256=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes))}
}
$saved = @{ SchemaVersion=2; ProjectRoot=$ProjectRoot; ServiceDirectory=$ServiceDirectory; Services=@($originals) }
Write-AibjPrivateJson -Path $manifestPath -Value $saved
try {
  foreach ($item in $current) {
    Assert-AibjHostMaintenance $ProjectRoot
    $xml = [xml](Get-Content -Raw -LiteralPath $item.XmlPath)
    foreach ($old in @($xml.service.SelectNodes('serviceaccount'))) { [void]$xml.service.RemoveChild($old) }
    $account = $xml.CreateElement('serviceaccount')
    $username = $xml.CreateElement('username')
    $username.InnerText = $item.TargetAccount
    [void]$account.AppendChild($username)
    [void]$xml.service.AppendChild($account)
    $xml.Save($item.XmlPath)
    Set-AibjServiceIdentity $item.Name $item.TargetAccount
  }
} catch {
  $original = $_
  try { Restore-AibjServiceIdentityBackup $saved }
  catch { throw "Service identity migration failed: $($original.Exception.Message); rollback incomplete: $($_.Exception.Message). Retain $manifestPath." }
  throw $original
}
Write-Host 'Changed and verified both service accounts. Services remain stopped; perform maintenance exit and runtime acceptance before declaring migration complete.'
} finally { $mutex.ReleaseMutex(); $mutex.Dispose() }
