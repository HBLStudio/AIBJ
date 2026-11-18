function Initialize-AibjPathApi {
  if ('Aibj.HostPath' -as [type]) { return }
  Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
namespace Aibj {
  public static class HostPath {
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    public static extern SafeFileHandle CreateFile(string name, uint access, uint share,
      IntPtr security, uint creation, uint flags, IntPtr template);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    public static extern uint GetFinalPathNameByHandle(SafeFileHandle handle, StringBuilder path, uint size, uint flags);
  }
}
'@
}

function Get-AibjPhysicalPath([string]$Path) {
  Initialize-AibjPathApi
  $full = [IO.Path]::GetFullPath($Path)
  $handle = [Aibj.HostPath]::CreateFile($full, 0x80, 7, [IntPtr]::Zero, 3, 0x02000000, [IntPtr]::Zero)
  try {
    if ($handle.IsInvalid) { throw "Cannot resolve physical path: $full (Windows $([Runtime.InteropServices.Marshal]::GetLastWin32Error()))." }
    $buffer = [Text.StringBuilder]::new(32768)
    $length = [Aibj.HostPath]::GetFinalPathNameByHandle($handle, $buffer, $buffer.Capacity, 0)
    if (-not $length -or $length -ge $buffer.Capacity) { throw "Cannot resolve physical path: $full" }
    $resolved = $buffer.ToString()
    if ($resolved.StartsWith('\\?\UNC\')) { return '\\' + $resolved.Substring(8) }
    if ($resolved.StartsWith('\\?\')) { return $resolved.Substring(4) }
    return $resolved
  } finally { $handle.Dispose() }
}

function Get-AibjPhysicalRoot([string]$Path) {
  # Explicitly choosing a project root authorizes its known alias, not links below it.
  $physical = Get-AibjPhysicalPath $Path
  $item = Get-Item -Force -LiteralPath $physical
  if (-not $item.PSIsContainer) { throw "Project root must be a directory: $Path" }
  return $item.FullName
}

function Assert-AibjOrdinaryPath([string]$Path) {
  $full = [IO.Path]::GetFullPath($Path)
  $physical = Get-AibjPhysicalPath $full
  $item = Get-Item -Force -LiteralPath $full -ErrorAction Stop
  if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
      -not $full.TrimEnd('\').Equals($physical.TrimEnd('\'), [StringComparison]::OrdinalIgnoreCase)) {
    throw "Refusing a reparse point or intermediate link: $Path"
  }
  return $item
}

function Test-AibjPathWithin([string]$Path, [string]$Root) {
  $full = [IO.Path]::GetFullPath($Path).TrimEnd('\')
  $parent = [IO.Path]::GetFullPath($Root).TrimEnd('\')
  return $full.Equals($parent, [StringComparison]::OrdinalIgnoreCase) -or
    $full.StartsWith($parent + '\', [StringComparison]::OrdinalIgnoreCase)
}

function Get-AibjTrustedSids([string]$PublisherSid = ([Security.Principal.WindowsIdentity]::GetCurrent().User.Value)) {
  return @($PublisherSid, 'S-1-5-18', 'S-1-5-32-544')
}

function Assert-AibjTrustedFile {
  param([string]$Path, [string]$PublisherSid = ([Security.Principal.WindowsIdentity]::GetCurrent().User.Value), [switch]$Private)
  $trusted = @(Get-AibjTrustedSids $PublisherSid)
  $item = Assert-AibjOrdinaryPath $Path
  $cursor = $item
  $first = $true
  while ($cursor) {
    $acl = Get-Acl -LiteralPath $cursor.FullName
    if ($acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -notin $trusted) { throw "Untrusted owner: $($cursor.FullName)" }
    $mask = if ($first) { 0x500D0156 } else { 0x500D0040 }
    $bad = @($acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]) | Where-Object {
      $_.IdentityReference.Value -notin $trusted -and $_.AccessControlType -eq 'Allow' -and
      (($first -and $Private) -or -not ($_.PropagationFlags -band [Security.AccessControl.PropagationFlags]::InheritOnly)) -and
      (($first -and $Private) -or ([int]$_.FileSystemRights -band $mask))
    })
    if ($bad.Count) { throw "Backup/policy path is not private or has untrusted writable access: $($cursor.FullName)" }
    $cursor = if ($cursor.PSIsContainer) { $cursor.Parent } else { $cursor.Directory }
    $first = $false
  }
}

function New-AibjPrivateDirectory([string]$Path) {
  if (Test-Path -LiteralPath $Path) { throw 'Private directory must be new.' }
  $parent = Split-Path -Parent ([IO.Path]::GetFullPath($Path))
  Assert-AibjTrustedFile -Path $parent
  [void][IO.Directory]::CreateDirectory($Path)
  $acl = [Security.AccessControl.DirectorySecurity]::new()
  $acl.SetAccessRuleProtection($true, $false)
  foreach ($sid in Get-AibjTrustedSids) {
    [void]$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new($sid),
      'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow'))
  }
  [IO.FileSystemAclExtensions]::SetAccessControl([IO.DirectoryInfo]::new($Path), $acl)
  Assert-AibjTrustedFile -Path $Path -Private
}
