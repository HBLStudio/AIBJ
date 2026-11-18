function Assert-AibjBackupEntries($Entries, [string[]]$AllowedRoots) {
  if (-not $Entries -or -not $AllowedRoots.Count) { throw 'Backup entries and explicit allowed roots are required.' }
  $roots = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
  foreach ($root in $AllowedRoots) { [void]$roots.Add((Assert-AibjOrdinaryPath $root).FullName) }
  $seen = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
  foreach ($entry in $Entries) {
    if ($entry.Path -isnot [string] -or $entry.Directory -isnot [bool] -or $entry.Sddl -isnot [string] -or
        -not [IO.Path]::IsPathFullyQualified($entry.Path)) { throw 'Invalid permission backup entry.' }
    $item = Assert-AibjOrdinaryPath $entry.Path
    $cursor = $item.FullName
    $allowed = $false
    while ($cursor) {
      if ($roots.Contains($cursor)) { $allowed = $true; break }
      $cursor = [IO.Path]::GetDirectoryName($cursor)
    }
    if (-not $seen.Add($item.FullName) -or -not $allowed) {
      throw "Duplicate or out of scope backup path: $($entry.Path)"
    }
    if ($entry.Directory -ne [bool]$item.PSIsContainer) { throw "Path type changed since permission backup: $($entry.Path)" }
    $raw = [Security.AccessControl.RawSecurityDescriptor]::new($entry.Sddl)
    if (-not $raw.DiscretionaryAcl -or $raw.Owner -or $raw.Group -or $raw.SystemAcl) { throw 'Backup must contain a non-null DACL only.' }
    # Parse every descriptor before the first filesystem write.
    $acl = if ($item.PSIsContainer) { [Security.AccessControl.DirectorySecurity]::new() } else { [Security.AccessControl.FileSecurity]::new() }
    $acl.SetSecurityDescriptorSddlForm($entry.Sddl, $script:AibjAclSection)
  }
}

function Read-AibjTrustedJson {
  param([string]$Path, [string]$PublisherSid = ([Security.Principal.WindowsIdentity]::GetCurrent().User.Value), [switch]$Private)
  Assert-AibjTrustedFile -Path $Path -PublisherSid $PublisherSid -Private:$Private
  # Block replacement and concurrent writes while validating and parsing.
  $stream = [IO.File]::Open($Path, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
  try {
    Assert-AibjTrustedFile -Path $Path -PublisherSid $PublisherSid -Private:$Private
    if ($stream.Length -gt 134217728) { throw 'Permission manifest is too large.' }
    $reader = [IO.StreamReader]::new($stream, [Text.Encoding]::UTF8, $true, 4096, $true)
    try { return $reader.ReadToEnd() | ConvertFrom-Json -ErrorAction Stop } finally { $reader.Dispose() }
  } finally { $stream.Dispose() }
}

function Read-AibjPermissionBackup {
  param([string]$Path, [string]$ProjectRoot, [string[]]$AllowedRoots, [string]$PublisherSid = ([Security.Principal.WindowsIdentity]::GetCurrent().User.Value))
  $saved = Read-AibjTrustedJson -Path $Path -PublisherSid $PublisherSid -Private
  if ($saved.SchemaVersion -ne 1 -or $saved.ProjectRoot -ne $ProjectRoot) { throw 'Permission backup does not match this physical project.' }
  Assert-AibjBackupEntries $saved.Entries $AllowedRoots
  return $saved
}

function Write-AibjPrivateJson([string]$Path, $Value) {
  if (Test-Path -LiteralPath $Path) { throw 'Refusing to overwrite an existing private backup.' }
  $parent = Split-Path -Parent ([IO.Path]::GetFullPath($Path))
  Assert-AibjTrustedFile -Path $parent -Private
  $bytes = [Text.UTF8Encoding]::new($false).GetBytes(($Value | ConvertTo-Json -Depth 12))
  $stream = [IO.File]::Open($Path, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
  try {
    $acl = [Security.AccessControl.FileSecurity]::new()
    $acl.SetAccessRuleProtection($true,$false)
    foreach ($sid in Get-AibjTrustedSids) {
      [void]$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new($sid),'FullControl','Allow'))
    }
    [IO.FileSystemAclExtensions]::SetAccessControl([IO.FileInfo]::new($Path),$acl)
    Assert-AibjTrustedFile -Path $Path -Private
    $stream.Write($bytes, 0, $bytes.Length); $stream.Flush($true)
  } finally { $stream.Dispose() }
  Assert-AibjTrustedFile -Path $Path -Private
  if ((Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash -ne [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes))) {
    throw 'Backup integrity verification failed.'
  }
}

function Restore-AibjPermissions {
  param($Backup, [string[]]$AllowedRoots)
  Assert-AibjBackupEntries $Backup $AllowedRoots
  Assert-AibjDaclWritable @($Backup.Path)
  $failures = [Collections.Generic.List[string]]::new()
  foreach ($entry in @($Backup | Sort-Object { $_.Path.Length })) {
    try {
      $item = Assert-AibjOrdinaryPath $entry.Path
      $acl = if ($item.PSIsContainer) { [Security.AccessControl.DirectorySecurity]::new() } else { [Security.AccessControl.FileSecurity]::new() }
      $acl.SetSecurityDescriptorSddlForm($entry.Sddl, $script:AibjAclSection)
      if ($item.PSIsContainer) { [IO.FileSystemAclExtensions]::SetAccessControl([IO.DirectoryInfo]::new($item.FullName), $acl) }
      else { [IO.FileSystemAclExtensions]::SetAccessControl([IO.FileInfo]::new($item.FullName), $acl) }
      $actual = (Get-Acl -LiteralPath $item.FullName).GetSecurityDescriptorSddlForm($script:AibjAclSection)
      if ($actual -ne $entry.Sddl) { throw "Permission restore verification failed: $($entry.Path)" }
    } catch { $failures.Add("$($entry.Path): $($_.Exception.Message)") }
  }
  if ($failures.Count) { throw "Incomplete permission restore; retain backup. $($failures -join '; ')" }
}
