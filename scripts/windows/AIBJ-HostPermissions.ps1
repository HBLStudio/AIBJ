# DACL-only operations: never change ownership, service state, or business data.
$script:AibjAclSection = [Security.AccessControl.AccessControlSections]::Access

function New-AibjRestrictedAcl {
  param(
    [bool]$Directory,
    [Parameter(Mandatory)][string]$PublisherSid,
    [Parameter(Mandatory)][string]$WatcherSid,
    [Parameter(Mandatory)][string]$CaddySid,
    [ValidateSet('Root','Source','Runtime','Public','ProxyData','Secret','Configuration','ReleaseRoot','Policy')]
    [string]$Kind = 'Source'
  )
  $acl = if ($Directory) { [Security.AccessControl.DirectorySecurity]::new() } else { [Security.AccessControl.FileSecurity]::new() }
  $acl.SetAccessRuleProtection($true, $false)
  $inheritance = if ($Directory) { [Security.AccessControl.InheritanceFlags]'ContainerInherit,ObjectInherit' } else { [Security.AccessControl.InheritanceFlags]::None }
  $entries = [ordered]@{ 'S-1-5-18' = 'FullControl'; 'S-1-5-32-544' = 'FullControl' }
  $entries[$PublisherSid] = 'FullControl'
  if ($Kind -ne 'ProxyData') {
    $entries[$WatcherSid] = switch ($Kind) {
      'Runtime' { 'Modify' }
      'Configuration' { 'Modify' }
      'Secret' { 'Read' }
      'Policy' { 'Read' }
      default { 'ReadAndExecute' }
    }
  }
  if ($Kind -in @('Root','Public','Configuration','ProxyData')) {
    $entries[$CaddySid] = if ($Kind -eq 'ProxyData') { 'Modify' } else { 'ReadAndExecute' }
  }
  foreach ($entry in $entries.GetEnumerator()) {
    $identity = [Security.Principal.SecurityIdentifier]::new($entry.Key)
    $rule = [Security.AccessControl.FileSystemAccessRule]::new($identity, [Security.AccessControl.FileSystemRights]$entry.Value,
      $inheritance, [Security.AccessControl.PropagationFlags]::None, [Security.AccessControl.AccessControlType]::Allow)
    [void]$acl.AddAccessRule($rule)
  }
  return $acl
}

function Get-AibjPermissionBackup([string[]]$Paths) {
  foreach ($path in $Paths) {
    $item = Assert-AibjOrdinaryPath $path
    $acl = Get-Acl -LiteralPath $item.FullName
    [pscustomobject]@{
      Path = $item.FullName
      Directory = [bool]$item.PSIsContainer
      Sddl = $acl.GetSecurityDescriptorSddlForm($script:AibjAclSection)
    }
  }
}

function Get-AibjDaclFingerprint($Acl, [switch]$Effective) {
  $rules = @($Acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]) | ForEach-Object {
    $origin = if ($Effective) { '' } else { $_.IsInherited }
    "$($_.IdentityReference.Value):$([int]$_.FileSystemRights):$([int]$_.InheritanceFlags):$([int]$_.PropagationFlags):$($_.AccessControlType):$origin"
  } | Sort-Object)
  if ($Effective) { return $rules -join '|' }
  return "$($Acl.AreAccessRulesProtected)|$($rules -join '|')"
}

function Set-AibjRestrictedPermission {
  param([string]$Path, [string]$PublisherSid, [string]$WatcherSid, [string]$CaddySid, [string]$Kind = 'Source')
  $item = Assert-AibjOrdinaryPath $Path
  $acl = New-AibjRestrictedAcl -Directory $item.PSIsContainer -PublisherSid $PublisherSid -WatcherSid $WatcherSid -CaddySid $CaddySid -Kind $Kind
  if ($item.PSIsContainer) { [IO.FileSystemAclExtensions]::SetAccessControl([IO.DirectoryInfo]::new($item.FullName), $acl) }
  else { [IO.FileSystemAclExtensions]::SetAccessControl([IO.FileInfo]::new($item.FullName), $acl) }
  # Windows normalizes DACL auto-inheritance flags on disk; compare all actual
  # access entries and protection rather than the incidental SDDL flag encoding.
  $actual = Get-Acl -LiteralPath $item.FullName
  if ((Get-AibjDaclFingerprint $actual) -ne (Get-AibjDaclFingerprint $acl)) { throw "Permission verification failed: $Path" }
}

function Get-AibjServiceSid([string]$ServiceName) {
  # Virtual service SIDs are deterministic, including on clean CI hosts where
  # the production services have deliberately not been installed.
  $hash = [Security.Cryptography.SHA1]::HashData([Text.Encoding]::Unicode.GetBytes($ServiceName.ToUpperInvariant()))
  $parts = for ($index=0; $index -lt 5; $index++) { [BitConverter]::ToUInt32($hash,4*$index) }
  return 'S-1-5-80-' + ($parts -join '-')
}

function Get-AibjPermissionTree([string]$Path, [switch]$RejectLinks, [string]$AllowedLinkRoot = '') {
  $item = Assert-AibjOrdinaryPath $Path
  $item
  if ($item.PSIsContainer) {
    foreach ($child in Get-ChildItem -Force -LiteralPath $item.FullName) {
      # Protect the containing directory but never follow workspace package links.
      if ($child.Attributes -band [IO.FileAttributes]::ReparsePoint) {
        if ($RejectLinks) { throw "Linked candidate input is forbidden: $($child.FullName)" }
        if ($AllowedLinkRoot) {
          $target = Get-AibjPhysicalPath $child.FullName
          $relative = [IO.Path]::GetRelativePath($AllowedLinkRoot,$target)
          if (-not (Test-AibjPathWithin $target $AllowedLinkRoot) -or
              $relative -notmatch '^(api|web|worker|shared|scripts|dist|node_modules|releases)(\\|$)' -or
              (Get-AibjPermissionKind $relative) -notin @('Source','Public','ReleaseRoot')) {
            throw "Link target is outside the protected source trees: $($child.FullName)"
          }
        }
        Write-Warning "Skipped reparse point (not traversed): $($child.FullName)"
        continue
      }
      Get-AibjPermissionTree $child.FullName -RejectLinks:$RejectLinks -AllowedLinkRoot $AllowedLinkRoot
    }
  }
}

function Get-AibjPermissionKind([string]$RelativePath) {
  $relative = $RelativePath.Replace('/', '\').Trim('\')
  if (-not $relative) { return 'Root' }
  if ($relative -in @('.aibj-host-permissions.json', '.aibj-publish-identity.json')) { return 'Policy' }
  if ($relative -match '(^|\\)\.env(?:\.|$)') { return 'Secret' }
  if ($relative -match '^(data|logs|backups)(\\|$)') { return 'Runtime' }
  if ($relative -match '^deploy\\caddy(\\|$)') { return 'Configuration' }
  if ($relative -match '^deploy(\\|$)') { return 'Runtime' }
  if ($relative -match '^releases\\[^\\]+\\web(\\|$)') { return 'Public' }
  if ($relative -match '^releases\\[^\\]+\\\.control(\\|$)') { return 'Runtime' }
  if ($relative -match '^releases\\[^\\]+\\(worker\.ready|worker\.stop|.*\.pid|.*\.log)(\.|$)') { return 'Runtime' }
  if ($relative -match '^releases(\\[^\\]+)?$') { return 'ReleaseRoot' }
  return 'Source'
}

. (Join-Path $PSScriptRoot 'AIBJ-HostPaths.ps1')
. (Join-Path $PSScriptRoot 'AIBJ-HostBackup.ps1')
. (Join-Path $PSScriptRoot 'AIBJ-HostMaintenance.ps1')
. (Join-Path $PSScriptRoot 'AIBJ-HostPolicy.ps1')
. (Join-Path $PSScriptRoot 'AIBJ-HostCandidatePermissions.ps1')

function Assert-AibjDaclWritable([string[]]$Paths) {
  if (-not ('Aibj.HostAclAccess' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
namespace Aibj {
  public static class HostAclAccess {
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    public static extern SafeFileHandle CreateFile(string name, uint access, uint share, IntPtr security,
      uint creation, uint flags, IntPtr template);
  }
}
'@
  }
  foreach ($path in $Paths) {
    [void](Assert-AibjOrdinaryPath $path)
    $handle = [Aibj.HostAclAccess]::CreateFile($path, 0x40000, 7, [IntPtr]::Zero, 3, 0x02000000, [IntPtr]::Zero)
    try {
      if ($handle.IsInvalid) { throw "Current account cannot change permissions on: $path (Windows $([Runtime.InteropServices.Marshal]::GetLastWin32Error())). No permissions changed." }
    } finally { $handle.Dispose() }
  }
}
