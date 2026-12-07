param(
  [int]$Days = 30,
  [switch]$Apply,
  [switch]$IncludeRecentTmp
)

$ErrorActionPreference = 'Stop'
$expectedRoot = 'C:\Users\28400\Documents\ChatGPT\AIBJ'
if (-not (Test-Path -LiteralPath $expectedRoot -PathType Container)) { throw "项目目录不存在：$expectedRoot" }
$projectRoot = (Resolve-Path -LiteralPath $expectedRoot).Path
if ($projectRoot -ne $expectedRoot) { throw "项目目录解析结果不符：$projectRoot" }
if ($Days -lt 1) { throw 'Days 必须大于等于 1' }

$cutoff = (Get-Date).AddDays(-$Days)
$wholeTargets = @(
  (Join-Path $projectRoot 'test-results'),
  (Join-Path $projectRoot 'playwright-report')
)
$trimTargets = @(
  (Join-Path $projectRoot 'logs\archive')
)
$tmpRoot = Join-Path $projectRoot '.tmp'
$tmpKeepNames = @('worktree-before-stash-restore-20261207-153026')
$tmpKeepExtensions = @('.sql', '.ts', '.mjs', '.cjs', '.png', '.html')

function Measure-Path([string]$Path) {
  $files = Get-ChildItem -LiteralPath $Path -Recurse -File -Force -ErrorAction SilentlyContinue
  $total = ($files | Measure-Object Length -Sum).Sum
  $bytes = if ($null -eq $total) { [long]0 } else { [long]$total }
  [pscustomobject]@{ Bytes = $bytes; Files = @($files).Count }
}

function Remove-Tree([string]$Path) {
  Get-ChildItem -LiteralPath $Path -Recurse -File -Force -ErrorAction SilentlyContinue |
    ForEach-Object { $_.IsReadOnly = $false }
  [System.IO.Directory]::Delete($Path, $true)
}

$plannedBytes = [long]0
$plannedFiles = 0
$plannedCount = 0

Write-Host ("[clean] 项目：{0}" -f $projectRoot)
Write-Host ("[clean] 保留最近 {0} 天；模式：{1}" -f $Days, $(if ($Apply) { '执行删除' } else { '仅统计，不删除' }))

foreach ($path in $wholeTargets) {
  if (-not (Test-Path -LiteralPath $path)) { continue }
  $size = Measure-Path $path
  $plannedBytes += $size.Bytes
  $plannedFiles += $size.Files
  $plannedCount += 1
  Write-Host ("[clean] {0}  {1} MB  {2} 个文件" -f $path, [math]::Round($size.Bytes / 1MB), $size.Files)
  if ($Apply) {
    try { Remove-Tree $path }
    catch { Write-Warning ("[clean] 跳过 {0}：{1}" -f $path, $_.Exception.Message); $plannedBytes -= $size.Bytes; $plannedFiles -= $size.Files; $plannedCount -= 1 }
  }
}

foreach ($path in $trimTargets) {
  if (-not (Test-Path -LiteralPath $path)) { continue }
  foreach ($item in Get-ChildItem -LiteralPath $path -Force -ErrorAction SilentlyContinue) {
    if ($item.LastWriteTime -ge $cutoff) { continue }
    $size = Measure-Path $item.FullName
    $plannedBytes += $size.Bytes
    $plannedFiles += $size.Files
    $plannedCount += 1
    Write-Host ("[clean] {0}  {1} MB  {2} 个文件" -f $item.FullName, [math]::Round($size.Bytes / 1MB), $size.Files)
    if ($Apply) {
      try {
        if ($item.PSIsContainer) { Remove-Tree $item.FullName }
        else { $item.IsReadOnly = $false; [System.IO.File]::Delete($item.FullName) }
      } catch { Write-Warning ("[clean] 跳过 {0}：{1}" -f $item.FullName, $_.Exception.Message); $plannedBytes -= $size.Bytes; $plannedFiles -= $size.Files; $plannedCount -= 1 }
    }
  }
}

if ($IncludeRecentTmp -and (Test-Path -LiteralPath $tmpRoot)) {
  Write-Host ("[clean] 清理 {0} 中除保留项外的历史残留" -f $tmpRoot)
  foreach ($item in Get-ChildItem -LiteralPath $tmpRoot -Force -ErrorAction SilentlyContinue) {
    if ($tmpKeepNames -contains $item.Name) { Write-Host ("[clean] 保留 {0}" -f $item.Name); continue }
    if (-not $item.PSIsContainer -and $item.LastWriteTime -ge $cutoff -and $tmpKeepExtensions -contains $item.Extension) {
      Write-Host ("[clean] 保留近 {0} 天排查证据 {1}" -f $Days, $item.Name)
      continue
    }
    $size = Measure-Path $item.FullName
    $plannedBytes += $size.Bytes
    $plannedFiles += $size.Files
    $plannedCount += 1
    Write-Host ("[clean] {0}  {1} MB  {2} 个文件" -f $item.FullName, [math]::Round($size.Bytes / 1MB), $size.Files)
    if ($Apply) {
      try {
        if ($item.PSIsContainer) { Remove-Tree $item.FullName }
        else { $item.IsReadOnly = $false; [System.IO.File]::Delete($item.FullName) }
      } catch { Write-Warning ("[clean] 跳过 {0}：{1}" -f $item.FullName, $_.Exception.Message); $plannedBytes -= $size.Bytes; $plannedFiles -= $size.Files; $plannedCount -= 1 }
    }
  }
}

Write-Host ("[clean] 合计 {0} 项，{1} MB，{2} 个文件。{3}" -f $plannedCount, [math]::Round($plannedBytes / 1MB), $plannedFiles, $(if ($Apply) { '已清理。' } else { '确认后加 -Apply 执行。' }))
