if (-not (Get-Command Get-AibjPhysicalRoot -ErrorAction SilentlyContinue)) {
  . (Join-Path $PSScriptRoot 'AIBJ-HostPermissions.ps1')
}

function Invoke-AibjCandidatePermissions {
  param([string]$ProjectRoot, [string]$ReleaseDirectory)
  $physicalRoot = Get-AibjPhysicalRoot $ProjectRoot
  $policy = Read-AibjHostPolicy $physicalRoot
  if (-not $policy -or -not $policy.Enabled) { return [pscustomobject]@{ Enabled=$false; ControlDirectory=$null } }
  Assert-AibjProjectBoundary $physicalRoot $policy.PublisherSid
  # Only candidates may be changed. Existing runtime snapshots are read-only inputs.
  if (Test-AibjPathWithin $ReleaseDirectory $ProjectRoot) {
    $relativeRelease = [IO.Path]::GetRelativePath([IO.Path]::GetFullPath($ProjectRoot),[IO.Path]::GetFullPath($ReleaseDirectory))
    $release = Assert-AibjOrdinaryPath (Join-Path $physicalRoot $relativeRelease)
  } else {
    $release = Assert-AibjOrdinaryPath $ReleaseDirectory
  }
  $releases = Assert-AibjOrdinaryPath (Join-Path $physicalRoot 'releases')
  if (-not $release.PSIsContainer -or -not $release.Parent.FullName.Equals($releases.FullName,[StringComparison]::OrdinalIgnoreCase)) {
    throw 'Candidate must be an immediate directory beneath the physical releases root.'
  }
  $statePath = Join-Path $physicalRoot 'deploy/state.json'
  if (Test-Path -LiteralPath $statePath) {
    [void](Assert-AibjOrdinaryPath $statePath)
    $state = Get-Content -Raw -LiteralPath $statePath | ConvertFrom-Json
    if ($state.releaseDir -and (Get-AibjPhysicalPath $state.releaseDir) -eq $release.FullName) { throw 'Refusing to change the active release permissions.' }
  }
  $items = @(Get-AibjPermissionTree $release.FullName -RejectLinks)
  Assert-AibjDaclWritable @($items.FullName)
  $control = Join-Path $release.FullName '.control'
  if (Test-Path -LiteralPath $control) { [void](Assert-AibjOrdinaryPath $control) }
  else { [void][IO.Directory]::CreateDirectory($control) }
  # Backup before changing any DACL; rollback covers directory inheritance too.
  $items = @(Get-AibjPermissionTree $release.FullName -RejectLinks)
  $backup = @(Get-AibjPermissionBackup @($items.FullName))
  try {
    foreach ($item in $items | Sort-Object { $_.FullName.Length } -Descending) {
      $relative = [IO.Path]::GetRelativePath($release.FullName,$item.FullName)
      $kind = if ($relative -match '^web(\\|$)') { 'Public' } elseif ($relative -match '^\.control(\\|$)') { 'Runtime' } else { 'Source' }
      Set-AibjRestrictedPermission -Path $item.FullName -PublisherSid $policy.PublisherSid -WatcherSid $policy.WatcherSid -CaddySid $policy.CaddySid -Kind $kind
    }
  } catch {
    $original = $_
    try { Restore-AibjPermissions -Backup $backup -AllowedRoots @($release.FullName) }
    catch { throw "Candidate permissions failed: $($original.Exception.Message); rollback incomplete: $($_.Exception.Message)" }
    throw $original
  }
  return [pscustomobject]@{ Enabled=$true; ControlDirectory=$control }
}
