function Get-AibjHostTargets([string]$ProjectRoot, $ExternalRoots = @()) {
  [void](Assert-AibjOrdinaryPath $ProjectRoot)
  [pscustomobject]@{ Path = $ProjectRoot; Kind = 'Root' }
  $roots = @('.env', '.aibj-host-permissions.json', '.aibj-publish-identity.json', 'package.json', 'package-lock.json',
    'api', 'web', 'worker', 'shared', 'scripts', 'dist', 'node_modules', 'data', 'deploy', 'releases', 'logs', 'backups')
  foreach ($name in $roots) {
    $candidate = Join-Path $ProjectRoot $name
    if (-not (Test-Path -LiteralPath $candidate)) { continue }
    foreach ($item in Get-AibjPermissionTree $candidate -AllowedLinkRoot $ProjectRoot) {
      [pscustomobject]@{ Path = $item.FullName; Kind = (Get-AibjPermissionKind ([IO.Path]::GetRelativePath($ProjectRoot, $item.FullName))) }
    }
  }
  foreach ($entry in $ExternalRoots) {
    if ($entry.Kind -notin @('Public','Runtime','ProxyData')) { throw 'Invalid external permission category.' }
    if (-not (Test-Path -LiteralPath $entry.Path)) { continue }
    foreach ($item in Get-AibjPermissionTree $entry.Path -RejectLinks) {
      $kind = $entry.Kind
      if ($kind -eq 'Runtime' -and [IO.Path]::GetRelativePath($entry.Path, $item.FullName) -match '^caddy(\\|$)') { $kind = 'ProxyData' }
      [pscustomobject]@{ Path = $item.FullName; Kind = $kind }
    }
  }
}

function Assert-AibjProjectBoundary([string]$ProjectRoot, [string]$PublisherSid) {
  if (-not ([Security.Principal.SecurityIdentifier]::new($PublisherSid)).IsAccountSid()) { throw 'Publisher must be a specific Windows account SID.' }
  [void](Assert-AibjOrdinaryPath $ProjectRoot)
  $acl = Get-Acl -LiteralPath $ProjectRoot
  $trusted = @(Get-AibjTrustedSids $PublisherSid)
  if ($acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -notin $trusted) { throw 'Physical project root has an untrusted owner.' }
  $bad = @($acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]) | Where-Object {
    $_.IdentityReference.Value -notin $trusted -and $_.AccessControlType -eq 'Allow' -and
    ([int]$_.FileSystemRights -band 0x500D0156)
  })
  if ($bad.Count) { throw 'Physical project root grants untrusted write access; administrator parent/root remediation is required first.' }
  Assert-AibjTrustedFile -Path $ProjectRoot -PublisherSid $PublisherSid
}

function Get-AibjHostAudit($Targets) {
  $issues = foreach ($target in $Targets) {
    $acl = Get-Acl -LiteralPath $target.Path
    $broad = @($acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]) | Where-Object {
      $_.IdentityReference.Value -in @('S-1-1-0','S-1-5-11','S-1-5-32-545') -and $_.AccessControlType -eq 'Allow'
    } | ForEach-Object { "$($_.IdentityReference.Value):$($_.FileSystemRights)" })
    if ($broad.Count) { [pscustomobject]@{ Path=$target.Path; Kind=$target.Kind; BroadAccess=$broad } }
  }
  return [pscustomobject]@{ Mode='ReadOnly'; Scanned=@($Targets).Count; BroadAccessCount=@($issues).Count; Findings=@($issues) }
}

function Read-AibjHostPolicy([string]$ProjectRoot, [string]$PublisherSid = ([Security.Principal.WindowsIdentity]::GetCurrent().User.Value)) {
  $file = Join-Path $ProjectRoot '.aibj-host-permissions.json'
  if (-not (Test-Path -LiteralPath $file)) { return $null }
  $policy = Read-AibjTrustedJson -Path $file -PublisherSid $PublisherSid
  if ($policy.SchemaVersion -ne 1 -or $policy.Enabled -isnot [bool] -or $policy.ProjectRoot -ne $ProjectRoot -or
      $policy.PublisherSid -ne $PublisherSid -or $policy.WatcherSid -ne (Get-AibjServiceSid 'AIBJ-Watcher') -or
      $policy.CaddySid -ne (Get-AibjServiceSid 'AIBJ-Caddy')) {
    throw 'Invalid strict host permission policy; refusing to downgrade to an unconfigured host.'
  }
  foreach ($sid in @($policy.PublisherSid,$policy.WatcherSid,$policy.CaddySid)) { [void][Security.Principal.SecurityIdentifier]::new($sid) }
  if (@($policy.PublisherSid,$policy.WatcherSid,$policy.CaddySid | Sort-Object -Unique).Count -ne 3) { throw 'Service identities and publisher must be separate.' }
  return $policy
}

function Write-AibjHostPolicy($Policy) {
  $path = Join-Path $Policy.ProjectRoot '.aibj-host-permissions.json'
  Assert-AibjProjectBoundary $Policy.ProjectRoot $Policy.PublisherSid
  $bytes = [Text.UTF8Encoding]::new($false).GetBytes(($Policy | ConvertTo-Json -Depth 6))
  $stream = [IO.File]::Open($path,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
  try { $stream.Write($bytes,0,$bytes.Length); $stream.Flush($true) } finally { $stream.Dispose() }
  Set-AibjRestrictedPermission -Path $path -PublisherSid $Policy.PublisherSid -WatcherSid $Policy.WatcherSid -CaddySid $Policy.CaddySid -Kind Policy
  [void](Read-AibjHostPolicy $Policy.ProjectRoot $Policy.PublisherSid)
}

function Assert-AibjHostPolicy($Policy) {
  Assert-AibjProjectBoundary $Policy.ProjectRoot $Policy.PublisherSid
  $targets = @(Get-AibjHostTargets $Policy.ProjectRoot $Policy.ExternalRoots | Sort-Object Path -Unique)
  foreach ($target in $targets) {
    if ($target.Kind -eq 'Root') { continue }
    $item = Assert-AibjOrdinaryPath $target.Path
    $actual = Get-Acl -LiteralPath $item.FullName
    $expected = New-AibjRestrictedAcl -Directory $item.PSIsContainer -PublisherSid $Policy.PublisherSid -WatcherSid $Policy.WatcherSid -CaddySid $Policy.CaddySid -Kind $target.Kind
    $owners = @(Get-AibjTrustedSids $Policy.PublisherSid)
    if ($target.Kind -in @('Runtime','Configuration')) { $owners += $Policy.WatcherSid }
    if ($target.Kind -eq 'ProxyData') { $owners += $Policy.CaddySid }
    # New runtime files legitimately inherit the already-verified directory ACEs.
    # Compare every actual allow/deny, mask and propagation flag, not its origin.
    if ((Get-AibjDaclFingerprint $actual -Effective) -ne (Get-AibjDaclFingerprint $expected -Effective) -or
        ($target.Kind -eq 'Policy' -and -not $actual.AreAccessRulesProtected) -or
        $actual.GetOwner([Security.Principal.SecurityIdentifier]).Value -notin $owners) {
      throw "Restricted permission policy is not verified: $($target.Path)"
    }
  }
  return [pscustomobject]@{ Verified=$true; Checked=$targets.Count }
}
