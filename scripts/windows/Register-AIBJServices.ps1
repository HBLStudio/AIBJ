param(
  [string]$ProjectRoot = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)),
  [string]$ServiceAccount = '',
  [string]$CaddyExe = 'caddy.exe',
  [string]$NodeExe = 'node.exe',
  [string]$PowerShellExe = 'pwsh.exe',
  [string]$CaddyConfigPath = '',
  [string]$LogDirectory = 'C:\ProgramData\AIBJ\logs\service',
  [string]$SiteAddress = ':8780',
  [ValidateRange(90, 3600)]
  [int]$DrainTimeoutSeconds = 90
)

$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSVersion.Major -lt 7) { throw 'Register-AIBJServices.ps1 requires PowerShell 7 (pwsh.exe)' }
$ProjectRoot = (Resolve-Path $ProjectRoot).Path
$npm = (Get-Command npm.cmd -ErrorAction Stop).Source
$officialPwsh = 'C:\Program Files\PowerShell\7\pwsh.exe'
if ((-not $PSBoundParameters.ContainsKey('PowerShellExe') -or $PowerShellExe -eq 'pwsh.exe') -and (Test-Path -LiteralPath $officialPwsh)) {
  $PowerShellExe = $officialPwsh
}
$pwshCommand = Get-Command $PowerShellExe -ErrorAction Stop
$pwsh = [IO.Path]::GetFullPath($pwshCommand.Source)
if ($pwsh -match '\\(?:\.cache|\.codex|AppData\\Local\\OpenAI|Program Files\\WindowsApps)\\') {
  throw "PowerShell executable resolves to an unstable or transient runtime: $pwsh. Pass -PowerShellExe with the deployment machine's stable PowerShell 7 installation path."
}
$nodeCommand = Get-Command $NodeExe -ErrorAction Stop
$node = [IO.Path]::GetFullPath($nodeCommand.Source)
if ($node -match '\\(?:\.cache|\.codex|AppData\\Local\\OpenAI|Program Files\\WindowsApps)\\') {
  throw "Node executable resolves to an unstable or transient runtime: $node. Pass -NodeExe with the deployment machine's stable Node.js installation path."
}
$caddy = Get-Command $CaddyExe -ErrorAction SilentlyContinue
$caddyPath = if ($caddy) { $caddy.Source } else { $CaddyExe }
function Quote-CommandArgument([string]$Value) { return '"' + $Value + '"' }
$npmCommand = Quote-CommandArgument $npm
$pwshCommand = Quote-CommandArgument $pwsh
$caddyCommand = Quote-CommandArgument $caddyPath
if (-not $CaddyConfigPath) { $CaddyConfigPath = Join-Path $ProjectRoot 'deploy\caddy\Caddyfile' }
$caddyConfig = [IO.Path]::GetFullPath($CaddyConfigPath)
$logDirectory = [IO.Path]::GetFullPath($LogDirectory)
$watcher = Join-Path $ProjectRoot 'scripts\windows\Watch-AIBJActiveRelease.ps1'
$caddyConfigArgument = Quote-CommandArgument $caddyConfig
$logDirectoryArgument = Quote-CommandArgument $logDirectory
$watcherArgument = Quote-CommandArgument $watcher
$siteAddressCommand = Quote-CommandArgument $SiteAddress
$nodeArgument = Quote-CommandArgument $node

if (-not $caddy) { Write-Warning "Caddy executable was not found on this account's PATH: $CaddyExe. Pass -CaddyExe with the full path before registering the service." }

Write-Host 'Review these production commands before registering services with your service manager:'
Write-Host "Build:  $npmCommand run build      (working directory: $ProjectRoot)"
Write-Host "Caddy:  $caddyCommand run --config $caddyConfigArgument --adapter caddyfile"
Write-Host "Watch:  $pwshCommand -NoProfile -ExecutionPolicy Bypass -File $watcherArgument -CaddyExe $caddyCommand -NodeExe $nodeArgument -CaddyConfigPath $caddyConfigArgument -LogDirectory $logDirectoryArgument -SiteAddress $siteAddressCommand -DrainTimeoutSeconds $DrainTimeoutSeconds"
if ($ServiceAccount) { Write-Host "Explicit custom service account: $ServiceAccount" }
else { Write-Host 'Default separate virtual accounts: NT SERVICE\AIBJ-Caddy and NT SERVICE\AIBJ-Watcher.' }
Write-Host 'Prepare-AIBJWinSWServices.ps1 writes these passwordless accounts by default. Back up and verify host access with Protect-AIBJHostPermissions.ps1 before migration.'
Write-Host "Service log directory: $logDirectory"
Write-Host 'The watcher only invokes guarded active-release recovery; Publish-AIBJ.ps1 remains the only release cutover entrypoint.'
Write-Host 'The API is configured to listen on 127.0.0.1 only. Configure Sakura FRP separately.'
Write-Host 'This script prints service definitions; use the approved Windows service manager to register and restart Caddy and the watcher.'
Write-Host 'Service manager contract: start Caddy before Watcher; configure Watcher to depend on Caddy.'
Write-Host 'Service manager contract: enable failure restart with a short delay and retain stdout/stderr logs.'
Write-Host 'Service manager contract: set graceful stop timeout to at least 90 seconds; never force-kill API/Worker during release drain.'
Write-Host 'Service manager contract: keep Windows WaitToKillServiceTimeout at least 90 seconds; Watcher DrainTimeoutSeconds must be at least 90 seconds.'
Write-Host 'Service manager contract: do not register API or Worker as independent long-running services; release scripts own their PIDs.'
