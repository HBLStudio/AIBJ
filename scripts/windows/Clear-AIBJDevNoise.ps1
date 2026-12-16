param(
  [ValidateRange(1, 3650)]
  [int]$Days = 30,
  [switch]$Apply,
  [switch]$Daily
)

$ErrorActionPreference = 'Stop'
$root = Get-Item -LiteralPath (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) -Force
if ($root.Attributes -band [IO.FileAttributes]::ReparsePoint) {
  $root = $root.ResolveLinkTarget($true)
}
$prefix = $root.FullName.TrimEnd('\') + '\'
$cutoff = [DateTime]::UtcNow.AddDays(-$Days)
$plannedBytes = [long]0
$plannedFiles = 0

function Get-LocalFolder([string]$Relative) {
  $folder = $root
  foreach ($part in $Relative.Split('\')) {
    if (!$part -or $part -in '.', '..' -or $part -match '[:/]') { throw 'Invalid test output path' }
    $path = Join-Path $folder.FullName $part
    if (-not (Test-Path -LiteralPath $path -PathType Container)) { return }
    $folder = Get-Item -LiteralPath $path -Force
    if ($folder.Attributes -band [IO.FileAttributes]::ReparsePoint) { return }
  }
  if (!$folder.FullName.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) { throw 'Test output escaped project' }
  return $folder
}

function Get-ExpiredOutput([string]$Relative) {
  $target = Get-LocalFolder $Relative
  if (!$target -or $target.LastWriteTimeUtc -ge $cutoff) { return }
  $pending = [Collections.Generic.Stack[IO.DirectoryInfo]]::new()
  $pending.Push($target)
  $bytes = [long]0
  $files = 0
  while ($pending.Count) {
    foreach ($item in $pending.Pop().EnumerateFileSystemInfos()) {
      if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $item.LastWriteTimeUtc -ge $cutoff) { return }
      if ($item -is [IO.DirectoryInfo]) { $pending.Push($item) }
      else { $files++; $bytes += $item.Length }
    }
  }
  return [pscustomobject]@{ Path = $target.FullName; Files = $files; Bytes = $bytes }
}

$temp = Get-LocalFolder '.tmp'
if ($Daily) {
  if (!$Apply -or $Days -lt 30) { throw 'Daily cleanup requires -Apply and at least 30 days of retention' }
  if (!$temp) { return }
  $stamp = Join-Path $temp.FullName 'last-dev-cleanup'
  if (Test-Path -LiteralPath $stamp) {
    $last = Get-Item -LiteralPath $stamp -Force
    if ($last.Attributes -band [IO.FileAttributes]::ReparsePoint -or !$last.PSIsContainer) { return }
    if ($last.LastWriteTimeUtc -gt [DateTime]::UtcNow.AddDays(-1)) { Write-Output '[clean] already checked'; return }
  }
}
$targets = @('test-results', 'playwright-report')
if ($temp) {
  foreach ($folder in $temp.EnumerateDirectories('pcm-speed-*')) {
    if ($folder.Name -notmatch '^pcm-speed-[a-zA-Z0-9]{6}$') { continue }
    foreach ($part in 'node_modules', 'releases\control', 'releases\candidate') {
      $targets += ".tmp\$($folder.Name)\$part"
    }
  }
  $drill = Get-LocalFolder '.tmp\drill-temp'
  if ($drill) {
    foreach ($folder in $drill.EnumerateDirectories()) {
      if ($folder.Name -match '^(aibj-(native-setup|real-setup|wps-(install|setup|test|watch))-[a-z0-9]{6}|node-compile-cache|tsx-\d+)$') {
        $targets += ".tmp\drill-temp\$($folder.Name)"
      }
    }
  }
}

foreach ($relative in $targets) {
  $item = Get-ExpiredOutput $relative
  if (!$item) { continue }
  if ($Apply) {
    $check = Get-ExpiredOutput $relative
    if (!$check -or $check.Path -ne $item.Path -or $check.Files -ne $item.Files -or $check.Bytes -ne $item.Bytes) { continue }
    Remove-Item -LiteralPath $check.Path -Force -Recurse -ErrorAction Stop
  }
  $plannedFiles += $item.Files
  $plannedBytes += $item.Bytes
  Write-Output "[clean] $relative ($($item.Files) files)"
}
$mode = if ($Apply) { 'removed' } else { 'preview' }
if ($Daily) {
  $marker = [IO.Directory]::CreateDirectory($stamp)
  if (!($marker.Attributes -band [IO.FileAttributes]::ReparsePoint)) { $marker.LastWriteTimeUtc = [DateTime]::UtcNow }
}
Write-Output ("[clean] {0}: {1} files, {2:N2} MiB" -f $mode, $plannedFiles, ($plannedBytes / 1MB))
