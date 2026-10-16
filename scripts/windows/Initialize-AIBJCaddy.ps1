param(
  [string]$ProjectRoot = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)),
  [string]$SiteAddress = ':8780',
  [string]$CaddyExe = 'caddy.exe',
  [string]$CaddyConfigPath = '',
  [switch]$Force
)

$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSVersion.Major -lt 7) { throw 'Initialize-AIBJCaddy.ps1 requires PowerShell 7 (pwsh.exe)' }
$ProjectRoot = (Resolve-Path $ProjectRoot).Path
if (-not $CaddyConfigPath) { $CaddyConfigPath = Join-Path $ProjectRoot 'deploy\caddy\Caddyfile' }
$templatePath = Join-Path $ProjectRoot 'deploy\caddy\Caddyfile.bootstrap.template'
if (-not (Test-Path $templatePath)) { throw "Caddy bootstrap template was not found: $templatePath" }
if ((Test-Path $CaddyConfigPath) -and -not $Force) {
  throw "Caddy config already exists: $CaddyConfigPath. Use -Force only after confirming it is not an active release config."
}

$configDirectory = Split-Path -Parent $CaddyConfigPath
New-Item -ItemType Directory -Force -Path $configDirectory | Out-Null
$candidatePath = "$CaddyConfigPath.bootstrap.tmp"
try {
  $encoding = [Text.ASCIIEncoding]::new()
  $stream = [IO.File]::Open($candidatePath, [IO.FileMode]::Create, [IO.FileAccess]::Write, [IO.FileShare]::None)
  try {
    $bytes = $encoding.GetBytes((Get-Content -Raw $templatePath).Replace('{{SITE_ADDRESS}}', $SiteAddress))
    $stream.Write($bytes, 0, $bytes.Length)
    $stream.Flush($true)
  } finally {
    $stream.Dispose()
  }
  & $CaddyExe validate --config $candidatePath --adapter caddyfile
  if ($LASTEXITCODE -ne 0) { throw "Caddy bootstrap config validation failed ($LASTEXITCODE)" }
  Move-Item -Force $candidatePath $CaddyConfigPath
} finally {
  if (Test-Path $candidatePath) { Remove-Item -Force $candidatePath }
}

Write-Host "Created bootstrap Caddy config: $CaddyConfigPath"
Write-Host 'Start Caddy under the approved service manager before the first Publish-AIBJ.ps1 run.'
