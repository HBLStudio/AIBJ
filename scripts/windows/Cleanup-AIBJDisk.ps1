param(
  [Parameter(Mandatory = $true)]
  [string]$ProjectRoot,
  [ValidateRange(2, 30)]
  [int]$KeepReleases = 3,
  [ValidateRange(1, 90)]
  [int]$LogRetentionDays = 7,
  [string[]]$ProtectedReleaseDirs = @(),
  [string[]]$LogDirectories = @()
)

$ErrorActionPreference = 'Continue'
. (Join-Path $PSScriptRoot 'AIBJ-ProcessIdentity.ps1')
$releaseNamePattern = '^\d{8}-\d{6,9}(?:-[0-9a-f]{8})?$'
$logNamePattern = '^(?:rollback-|recovery-)?(?:api|worker)-\d{8}-\d{6,9}(?:-[0-9a-f]{8})?\.(?:out|err)\.log$'

function Get-InUseReleaseIds([string]$ReleaseRootFull) {
  $ids = @{}
  $prefix = $ReleaseRootFull.Replace('\', '/')
  $processes = @(Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue)
  foreach ($process in $processes) {
    $command = Get-AibjProcessCommandLine ([int]$process.ProcessId)
    if (-not $command) { continue }
    $command = $command.Replace('\', '/')
    if (-not $command.Contains($prefix, [StringComparison]::OrdinalIgnoreCase)) { continue }
    if ($command -match '/releases/(\d{8}-\d{6,9}(?:-[0-9a-f]{8})?)(?:/|\\|"|\s|$)') {
      $ids[$Matches[1]] = $true
    }
  }
  return $ids
}

try {
  $ProjectRoot = [IO.Path]::GetFullPath($ProjectRoot)
  $releaseRoot = Join-Path $ProjectRoot 'releases'
  $releaseRootFull = [IO.Path]::GetFullPath($releaseRoot).TrimEnd('\') + '\'
  $protected = @{}
  foreach ($path in $ProtectedReleaseDirs) {
    if (-not $path) { continue }
    try { $protected[[IO.Path]::GetFullPath($path).TrimEnd('\')] = $true } catch { }
  }
  $inUseIds = Get-InUseReleaseIds $releaseRootFull
  $releaseDirs = @()
  if (Test-Path -LiteralPath $releaseRoot) {
    $releaseDirs = @(Get-ChildItem -Path $releaseRoot -Directory -ErrorAction SilentlyContinue | Where-Object {
      $_.Name -match $releaseNamePattern
    } | Sort-Object Name -Descending)
  }
  $keep = @($releaseDirs | Select-Object -First $KeepReleases)
  $keptIds = @{}
  foreach ($directory in $keep) { $keptIds[$directory.Name] = $true }
  foreach ($directory in $releaseDirs) {
    $directoryFull = [IO.Path]::GetFullPath($directory.FullName).TrimEnd('\')
    if (($directory.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
      Write-Warning "Skipping reparse-point release directory: $($directory.FullName)"
      continue
    }
    if (($keep | Where-Object { $_.FullName -eq $directory.FullName }) -or $protected.ContainsKey($directoryFull)) { continue }
    if ($inUseIds.ContainsKey($directory.Name)) {
      Write-Warning "Skipping stale release still referenced by a Node process: $($directory.FullName)"
      continue
    }
    try {
      Remove-Item -LiteralPath $directory.FullName -Recurse -Force -ErrorAction Stop
      Write-Host "Removed stale release: $($directory.FullName)"
    } catch {
      Write-Warning "Unable to remove stale release $($directory.FullName): $($_.Exception.Message)"
    }
  }

  $cutoff = (Get-Date).AddDays(-1 * $LogRetentionDays)
  $dirs = @()
  if ($LogDirectories -and $LogDirectories.Count -gt 0) { $dirs = @($LogDirectories) }
  else { $dirs = @(Join-Path $ProjectRoot 'logs') }
  foreach ($logDir in $dirs) {
    if (-not $logDir) { continue }
    $resolved = $null
    try { $resolved = [IO.Path]::GetFullPath($logDir) } catch { continue }
    if ($resolved.StartsWith($releaseRootFull, [StringComparison]::OrdinalIgnoreCase)) {
      Write-Warning "Skipping log directory inside releases: $resolved"
      continue
    }
    if (-not (Test-Path -LiteralPath $resolved)) { continue }
    $files = @(Get-ChildItem -LiteralPath $resolved -File -ErrorAction SilentlyContinue)
    foreach ($file in $files) {
      if ($file.Name -notmatch $logNamePattern) { continue }
      $releaseId = $null
      if ($file.Name -match '(\d{8}-\d{6,9}(?:-[0-9a-f]{8})?)') { $releaseId = $Matches[1] }
      $keepForRelease = $false
      if ($releaseId) {
        if ($keptIds.ContainsKey($releaseId) -or $inUseIds.ContainsKey($releaseId)) { $keepForRelease = $true }
        else {
          foreach ($protectedPath in $protected.Keys) {
            if ((Split-Path -Leaf $protectedPath) -eq $releaseId) { $keepForRelease = $true; break }
          }
        }
      }
      if ($keepForRelease) { continue }
      if ($file.LastWriteTime -ge $cutoff) { continue }
      try {
        Remove-Item -LiteralPath $file.FullName -Force -ErrorAction Stop
        Write-Host "Removed stale log: $($file.FullName)"
      } catch {
        Write-Warning "Unable to remove stale log $($file.FullName): $($_.Exception.Message)"
      }
    }
  }
} catch {
  Write-Warning "AIBJ disk cleanup failed: $($_.Exception.Message)"
}
