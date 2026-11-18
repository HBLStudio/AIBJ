function Get-AibjReadinessAcl($Item, $Context, [string]$TargetSid, [switch]$Tree) {
  $summary = [ordered]@{
    Status = 'unknown'; Scanned = 0; Discovered = 1; TruncatedOrLinked = $false; ReadErrors = 0
    BroadWriteEntries = 0; ExactGrantMissingEntries = 0; RootRules = @()
    Evidence = '仅记录静态权限规则；未模拟目标令牌、未执行程序或写入探测。'
  }
  $queue = [Collections.Generic.Queue[IO.FileSystemInfo]]::new()
  $queue.Enqueue($Item)
  while ($queue.Count) {
    if ($summary.Scanned -ge $Context.MaxAclEntries) { $summary.TruncatedOrLinked = $true; break }
    $entry = $queue.Dequeue()
    if ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) { $summary.TruncatedOrLinked = $true; continue }
    try {
      [void](Assert-AibjOrdinaryPath $entry.FullName)
      $acl = Get-Acl -LiteralPath $entry.FullName -ErrorAction Stop
      $rules = @($acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]))
      if ($summary.Scanned -eq 0) {
        $summary.RootRules = @($rules | ForEach-Object {
          [pscustomobject]@{ Sid=$_.IdentityReference.Value; Rights="$($_.FileSystemRights)"; Type="$($_.AccessControlType)"
            Inherited=$_.IsInherited; Inheritance="$($_.InheritanceFlags)"; Propagation="$($_.PropagationFlags)" }
        })
      }
      $summary.BroadWriteEntries += @($rules | Where-Object {
        $_.IdentityReference.Value -in @('S-1-1-0','S-1-5-11','S-1-5-32-545') -and
        $_.AccessControlType -eq 'Allow' -and -not ($_.PropagationFlags -band 2) -and ([long]$_.FileSystemRights -band 0x500D0156)
      }).Count
      if (-not @($rules | Where-Object { $_.IdentityReference.Value -eq $TargetSid -and $_.AccessControlType -eq 'Allow' }).Count) {
        $summary.ExactGrantMissingEntries++
      }
      $summary.Scanned++
      if ($Tree -and $entry.PSIsContainer) {
        # Enumerate lazily; never walk junctions and never allocate an unbounded tree.
        foreach ($childPath in [IO.Directory]::EnumerateFileSystemEntries($entry.FullName)) {
          if ($summary.Discovered -ge $Context.MaxAclEntries) { $summary.TruncatedOrLinked = $true; break }
          $summary.Discovered++
          $child = Get-Item -Force -LiteralPath $childPath -ErrorAction Stop
          if ($child.Attributes -band [IO.FileAttributes]::ReparsePoint) { $summary.TruncatedOrLinked = $true; continue }
          $queue.Enqueue($child)
        }
      }
    } catch { $summary.ReadErrors++ }
  }
  $summary.Status = if ($summary.ReadErrors -or $summary.TruncatedOrLinked) { 'unknown' } else { 'observed' }
  return [pscustomobject]$summary
}

function Get-AibjReadinessPolicyCoverage([string]$Path, $Context) {
  if (-not $Path -or -not $Context.Policy) { return [pscustomobject]@{ Status='unknown'; Kind=$null } }
  if (Test-AibjPathWithin $Path $Context.PhysicalRoot) {
    return [pscustomobject]@{ Status='declared'; Kind=(Get-AibjPermissionKind ([IO.Path]::GetRelativePath($Context.PhysicalRoot, $Path))) }
  }
  $matches = @($Context.Policy.ExternalRoots | Where-Object {
    $_.Path -is [string] -and [IO.Path]::IsPathFullyQualified($_.Path) -and (Test-AibjPathWithin $Path $_.Path)
  })
  if ($matches.Count -ne 1) { return [pscustomobject]@{ Status='uncovered'; Kind=$null } }
  return [pscustomobject]@{ Status='declared'; Kind=$matches[0].Kind }
}

function Add-AibjReadinessPath {
  param($Context, [string]$Key, [string]$Value, [string]$Role, [string]$Rights, [string]$Source, [switch]$Tree)
  $path = ConvertTo-AibjReadinessPath $Value $Context
  $targetSid = if ($Role -eq '网页代理服务') { $Context.CaddySid } else { $Context.WatcherSid }
  $row = [ordered]@{
    Key=$Key; Role=$Role; RequiredRights=$Rights; Source=$Source; PhysicalPath=$path
    TargetSid=$targetSid; Status='unknown'; TargetIdentityAccess='unknown'; Acl=$null; Policy=$null
    PublisherRequiredRights=$Rights; PublisherAccess='unknown'
  }
  if ($path) {
    try {
      if (-not (Test-Path -LiteralPath $path)) { $row.Status='missing' }
      else {
        $item = Assert-AibjOrdinaryPath $path
        $row.Status='known'
        $row.Acl = Get-AibjReadinessAcl $item $Context $targetSid -Tree:$Tree
      }
    } catch { $row.Status='unknown' }
  }
  $row.Policy = Get-AibjReadinessPolicyCoverage $path $Context
  $valueObject = [pscustomobject]$row
  $Context.Paths.Add($valueObject)
  return $valueObject
}

function Read-AibjReadinessPolicy($Context) {
  $file = Join-Path $Context.PhysicalRoot '.aibj-host-permissions.json'
  if (-not (Test-Path -LiteralPath $file)) {
    return [pscustomobject]@{ Status='unknown'; Enabled=$false; Reason='未配置严格主机策略。'; VerifiedTargetAccess=$false }
  }
  try {
    # Validate publisher binding and writable ancestors using the existing trusted reader.
    $policy = Read-AibjHostPolicy $Context.PhysicalRoot $Context.PublisherSid
    foreach ($entry in $policy.ExternalRoots) {
      if ($entry.Kind -notin @('Public','Runtime','ProxyData') -or -not (ConvertTo-AibjReadinessPath $entry.Path $Context)) {
        throw 'Invalid external policy location.'
      }
    }
    $Context.Policy = $policy
    return [pscustomobject]@{ Status='known'; Enabled=$policy.Enabled; Reason='策略来源与结构已核对；覆盖关系不是目标身份实测。'; VerifiedTargetAccess=$false }
  } catch {
    return [pscustomobject]@{ Status='fail'; Enabled=$false; Reason='严格策略无法通过可信来源、身份或结构检查。'; VerifiedTargetAccess=$false }
  }
}
