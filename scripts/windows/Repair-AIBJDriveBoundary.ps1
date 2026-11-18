param(
  [string]$RootPath = 'D:\',
  [string]$ProjectRoot = '',
  [string]$BackupPath = '',
  [switch]$Apply,
  [switch]$Restore
)

$ErrorActionPreference = 'Stop'
if ($Apply -and $Restore) { throw 'Apply and Restore cannot be used together.' }
if ([string]::IsNullOrWhiteSpace($ProjectRoot)) {
  $ProjectRoot = Join-Path $RootPath 'AIBJ'
}

. (Join-Path $PSScriptRoot 'AIBJ-HostPermissions.ps1')

function Assert-AibjBoundaryAdministrator {
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  $principal = [Security.Principal.WindowsPrincipal]::new($identity)
  if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Drive boundary changes require an elevated administrator PowerShell. No permissions were changed.'
  }
}

function Resolve-AibjBoundaryDirectory([string]$Path, [string]$Label) {
  $item = Get-Item -Force -LiteralPath $Path -ErrorAction Stop
  if (-not $item.PSIsContainer) { throw "$Label must be a directory: $Path" }
  if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
    throw "$Label must not be a reparse point: $Path"
  }
  return $item
}

function Get-AibjBoundarySnapshot([string]$Path) {
  $acl = Get-Acl -LiteralPath $Path -ErrorAction Stop
  $rules = @($acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]) | ForEach-Object {
    [pscustomobject]@{
      Sid = $_.IdentityReference.Value
      Rights = "$($_.FileSystemRights)"
      RightsValue = [int]$_.FileSystemRights
      Type = "$($_.AccessControlType)"
      Inherited = [bool]$_.IsInherited
      Inheritance = "$($_.InheritanceFlags)"
      Propagation = "$($_.PropagationFlags)"
    }
  })
  return [pscustomobject]@{
    Path = (Get-Item -Force -LiteralPath $Path).FullName
    Owner = $acl.Owner
    Protected = [bool]$acl.AreAccessRulesProtected
    DaclSddl = $acl.GetSecurityDescriptorSddlForm([Security.AccessControl.AccessControlSections]::Access)
    Rules = $rules
  }
}

function Read-AibjBoundaryBackup([string]$Path, [string]$RootFullName) {
  if ([string]::IsNullOrWhiteSpace($Path)) { throw 'An explicit private BackupPath is required.' }
  $fullPath = [IO.Path]::GetFullPath($Path)
  $saved = Read-AibjTrustedJson -Path $fullPath -Private
  if ($saved.SchemaVersion -ne 1 -or
      $saved.Kind -ne 'AIBJ drive boundary DACL backup' -or
      $saved.RootPath -ne $RootFullName -or
      [string]::IsNullOrWhiteSpace([string]$saved.DaclSddl)) {
    throw 'Drive boundary backup does not match the selected physical root.'
  }
  $descriptor = [Security.AccessControl.RawSecurityDescriptor]::new([string]$saved.DaclSddl)
  if (-not $descriptor.DiscretionaryAcl -or $descriptor.Owner -or $descriptor.Group -or $descriptor.SystemAcl) {
    throw 'Drive boundary backup must contain only a non-null DACL.'
  }
  return $saved
}

function Set-AibjBoundaryDacl([string]$Path, [string]$DaclSddl) {
  $acl = [Security.AccessControl.DirectorySecurity]::new()
  $acl.SetSecurityDescriptorSddlForm(
    $DaclSddl,
    [Security.AccessControl.AccessControlSections]::Access
  )
  [IO.FileSystemAclExtensions]::SetAccessControl([IO.DirectoryInfo]::new($Path), $acl)
}

function Get-AibjAuthenticatedUserRules($Snapshot) {
  return @($Snapshot.Rules | Where-Object { $_.Sid -eq 'S-1-5-11' })
}

function Test-AibjBoundaryWriteRule($Rule) {
  $writeMask = [long]0x500D0156
  return $Rule.Type -eq 'Allow' -and (([long]$Rule.RightsValue -band $writeMask) -ne 0)
}

$rootItem = Resolve-AibjBoundaryDirectory $RootPath 'RootPath'
$projectItem = Resolve-AibjBoundaryDirectory $ProjectRoot 'ProjectRoot'
$rootFull = $rootItem.FullName
$projectFull = $projectItem.FullName
$rootPrefix = $rootFull.TrimEnd('\') + '\'
if (-not $projectFull.StartsWith($rootPrefix, [StringComparison]::OrdinalIgnoreCase)) {
  throw "ProjectRoot must be inside RootPath: $projectFull"
}

$before = Get-AibjBoundarySnapshot $rootFull
$authenticatedRules = Get-AibjAuthenticatedUserRules $before
$writeRules = @($authenticatedRules | Where-Object { Test-AibjBoundaryWriteRule $_ })

if (-not $Apply -and -not $Restore) {
  [pscustomobject]@{
    Mode = 'ReadOnly'
    Root = $before
    ProjectRoot = $projectFull
    AuthenticatedUserRules = $authenticatedRules
    BroadWriteRuleCount = $writeRules.Count
    Boundary = $(try {
      Assert-AibjProjectBoundary $projectFull ([Security.Principal.WindowsIdentity]::GetCurrent().User.Value)
      'pass'
    } catch {
      'fail'
    })
  } | ConvertTo-Json -Depth 12
  exit 0
}

Assert-AibjBoundaryAdministrator
$saved = Read-AibjBoundaryBackup $BackupPath $rootFull

if ($Restore) {
  Set-AibjBoundaryDacl $rootFull ([string]$saved.DaclSddl)
  $after = Get-AibjBoundarySnapshot $rootFull
  if ($after.DaclSddl -ne [string]$saved.DaclSddl) {
    throw 'Drive boundary restore verification failed.'
  }
  [pscustomobject]@{
    Mode = 'Restore'
    RootPath = $rootFull
    BackupPath = [IO.Path]::GetFullPath($BackupPath)
    DaclRestored = $true
  } | ConvertTo-Json -Depth 8
  exit 0
}

if ($before.DaclSddl -ne [string]$saved.DaclSddl) {
  throw 'The current D:\ DACL differs from the trusted backup; refusing to overwrite an unreviewed ACL.'
}
if ($authenticatedRules.Count -ne 2 -or
    @($authenticatedRules | Where-Object { $_.Type -ne 'Allow' }).Count -ne 0 -or
    $writeRules.Count -ne 2) {
  throw 'The root Authenticated Users ACL is not the reviewed two-rule Modify baseline; inspect it before applying.'
}

$acl = Get-Acl -LiteralPath $rootFull
$sid = [Security.Principal.SecurityIdentifier]::new('S-1-5-11')
$rulesToRemove = @($acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]) | Where-Object {
  $_.IdentityReference.Value -eq $sid.Value
})
foreach ($rule in $rulesToRemove) {
  [void]$acl.RemoveAccessRuleSpecific($rule)
}
$readRights = [Security.AccessControl.FileSystemRights]'ReadAndExecute,Synchronize'
$directRead = [Security.AccessControl.FileSystemAccessRule]::new(
  $sid,
  $readRights,
  [Security.AccessControl.InheritanceFlags]::None,
  [Security.AccessControl.PropagationFlags]::None,
  [Security.AccessControl.AccessControlType]::Allow
)
$inheritedRead = [Security.AccessControl.FileSystemAccessRule]::new(
  $sid,
  $readRights,
  [Security.AccessControl.InheritanceFlags]'ContainerInherit,ObjectInherit',
  [Security.AccessControl.PropagationFlags]::InheritOnly,
  [Security.AccessControl.AccessControlType]::Allow
)
[void]$acl.AddAccessRule($directRead)
[void]$acl.AddAccessRule($inheritedRead)
[IO.FileSystemAclExtensions]::SetAccessControl([IO.DirectoryInfo]::new($rootFull), $acl)

$after = Get-AibjBoundarySnapshot $rootFull
$afterAuthenticatedRules = Get-AibjAuthenticatedUserRules $after
$afterWriteRules = @($afterAuthenticatedRules | Where-Object { Test-AibjBoundaryWriteRule $_ })
if ($afterWriteRules.Count -ne 0) {
  throw 'Drive boundary verification found a remaining Authenticated Users write rule.'
}
try {
  Assert-AibjProjectBoundary $projectFull ([Security.Principal.WindowsIdentity]::GetCurrent().User.Value)
} catch {
  throw "Drive boundary changed, but project boundary verification failed: $($_.Exception.Message)"
}

[pscustomobject]@{
  Mode = 'Apply'
  RootPath = $rootFull
  ProjectRoot = $projectFull
  BackupPath = [IO.Path]::GetFullPath($BackupPath)
  BroadWriteRuleCountBefore = $writeRules.Count
  BroadWriteRuleCountAfter = $afterWriteRules.Count
  ProjectBoundary = 'pass'
} | ConvertTo-Json -Depth 8
