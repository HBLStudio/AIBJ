param(
  [string]$ProjectRoot = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)),
  [string]$CaddyExe = 'C:\ProgramData\AIBJ\caddy\caddy.exe',
  [string]$NodeExe = 'node.exe',
  [string]$PowerShellExe = 'pwsh.exe',
  [string]$CaddyConfigPath = '',
  [string]$WinSwExe = 'C:\ProgramData\AIBJ\winsw\winsw.exe',
  [string]$OutputDirectory = 'C:\ProgramData\AIBJ\services',
  [string]$LogDirectory = 'C:\ProgramData\AIBJ\logs\service',
  [string]$SiteAddress = ':8780',
  [string]$ServiceAccountUser = '',
  [string]$ServiceAccountPassword = '',
  [ValidateRange(90, 3600)]
  [int]$DrainTimeoutSeconds = 90,
  [switch]$Force
)

$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSVersion.Major -lt 7) { throw 'Prepare-AIBJWinSWServices.ps1 requires PowerShell 7 (pwsh.exe)' }

$ProjectRoot = (Resolve-Path $ProjectRoot).Path
if (-not $CaddyConfigPath) { $CaddyConfigPath = Join-Path $ProjectRoot 'deploy\caddy\Caddyfile' }
$CaddyConfigPath = [IO.Path]::GetFullPath($CaddyConfigPath)
$CaddyExe = [IO.Path]::GetFullPath($CaddyExe)
$WinSwExe = [IO.Path]::GetFullPath($WinSwExe)
$OutputDirectory = [IO.Path]::GetFullPath($OutputDirectory)
$LogDirectory = [IO.Path]::GetFullPath($LogDirectory)
$releaseRoot = [IO.Path]::GetFullPath((Join-Path $ProjectRoot 'releases')).TrimEnd('\') + '\'
$outputDirectoryWithSeparator = $OutputDirectory.TrimEnd('\') + '\'
$logDirectoryWithSeparator = $LogDirectory.TrimEnd('\') + '\'
if ($outputDirectoryWithSeparator.StartsWith($releaseRoot, [StringComparison]::OrdinalIgnoreCase)) {
  throw "WinSW service bundle must be outside the versioned releases directory: $releaseRoot"
}
if ($logDirectoryWithSeparator.StartsWith($releaseRoot, [StringComparison]::OrdinalIgnoreCase)) {
  throw "WinSW service logs must be outside the versioned releases directory: $releaseRoot"
}
$watcher = Join-Path $ProjectRoot 'scripts\windows\Watch-AIBJActiveRelease.ps1'
$officialPwsh = 'C:\Program Files\PowerShell\7\pwsh.exe'
if ((-not $PSBoundParameters.ContainsKey('PowerShellExe') -or $PowerShellExe -eq 'pwsh.exe') -and (Test-Path -LiteralPath $officialPwsh)) {
  $PowerShellExe = $officialPwsh
}
$pwshCommand = Get-Command $PowerShellExe -ErrorAction Stop
$pwsh = [IO.Path]::GetFullPath($pwshCommand.Source)
if ([string]::IsNullOrWhiteSpace($ServiceAccountUser) -xor [string]::IsNullOrWhiteSpace($ServiceAccountPassword)) {
  throw 'Service account XML requires both -ServiceAccountUser and -ServiceAccountPassword. Do not invent a password; omit both to keep LocalSystem.'
}
if ($pwsh -match '\\(?:\.cache|\.codex|AppData\\Local\\OpenAI|Program Files\\WindowsApps)\\') {
  throw "PowerShell executable resolves to an unstable or transient runtime: $pwsh. Pass -PowerShellExe with the deployment machine's stable PowerShell 7 installation path."
}
$nodeCommand = Get-Command $NodeExe -ErrorAction Stop
$NodeExe = [IO.Path]::GetFullPath($nodeCommand.Source)
if ($NodeExe -match '\\(?:\.cache|\.codex|AppData\\Local\\OpenAI|Program Files\\WindowsApps)\\') {
  throw "Node executable resolves to an unstable or transient runtime: $NodeExe. Pass -NodeExe with the deployment machine's stable Node.js installation path."
}

foreach ($path in @($CaddyExe, $WinSwExe, $CaddyConfigPath, $watcher, $pwsh)) {
  if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "Required service path was not found: $path" }
}

function Escape-Xml([string]$Value) {
  return [Security.SecurityElement]::Escape($Value)
}

function Quote-CommandArgument([string]$Value) {
  return '"' + $Value + '"'
}

function Write-AtomicText([string]$Path, [string]$Content) {
  $temporaryPath = "$Path.$PID.tmp"
  try {
    $encoding = [Text.UTF8Encoding]::new($false)
    $stream = [IO.File]::Open($temporaryPath, [IO.FileMode]::Create, [IO.FileAccess]::Write, [IO.FileShare]::None)
    try {
      $bytes = $encoding.GetBytes($Content)
      $stream.Write($bytes, 0, $bytes.Length)
      $stream.Flush($true)
    } finally {
      $stream.Dispose()
    }
    Move-Item -Force -LiteralPath $temporaryPath -Destination $Path
  } finally {
    if (Test-Path -LiteralPath $temporaryPath) { Remove-Item -Force -LiteralPath $temporaryPath }
  }
}

function Copy-Wrapper([string]$Destination) {
  if (Test-Path -LiteralPath $Destination) {
    $sourceHash = (Get-FileHash -LiteralPath $WinSwExe -Algorithm SHA256).Hash
    $destinationHash = (Get-FileHash -LiteralPath $Destination -Algorithm SHA256).Hash
    if ($sourceHash -ne $destinationHash -and -not $Force) {
      throw "Existing WinSW wrapper differs: $Destination. Use -Force only after confirming the service is stopped."
    }
    if ($sourceHash -ne $destinationHash) { Copy-Item -Force -LiteralPath $WinSwExe -Destination $Destination }
    return
  }
  Copy-Item -LiteralPath $WinSwExe -Destination $Destination
}

New-Item -ItemType Directory -Force -Path $OutputDirectory | Out-Null
New-Item -ItemType Directory -Force -Path $LogDirectory | Out-Null

$caddyWrapper = Join-Path $OutputDirectory 'AIBJ-Caddy.exe'
$watcherWrapper = Join-Path $OutputDirectory 'AIBJ-Watcher.exe'
$caddyConfig = Join-Path $OutputDirectory 'AIBJ-Caddy.xml'
$watcherConfig = Join-Path $OutputDirectory 'AIBJ-Watcher.xml'
if (-not $Force -and ((Test-Path -LiteralPath $caddyConfig) -or (Test-Path -LiteralPath $watcherConfig))) {
  throw "WinSW service config already exists in $OutputDirectory. Use -Force only after confirming both services are stopped."
}

Copy-Wrapper $caddyWrapper
Copy-Wrapper $watcherWrapper

$caddyArguments = 'run --config ' + (Quote-CommandArgument $CaddyConfigPath) + ' --adapter caddyfile'
$watcherArguments = '-NoProfile -ExecutionPolicy Bypass -File ' + (Quote-CommandArgument $watcher) +
  ' -CaddyExe ' + (Quote-CommandArgument $CaddyExe) +
  ' -NodeExe ' + (Quote-CommandArgument $NodeExe) +
  ' -CaddyConfigPath ' + (Quote-CommandArgument $CaddyConfigPath) +
  ' -LogDirectory ' + (Quote-CommandArgument $LogDirectory) +
  ' -SiteAddress ' + (Quote-CommandArgument $SiteAddress) +
  ' -DrainTimeoutSeconds ' + $DrainTimeoutSeconds
$stopTimeout = [Math]::Max(120, $DrainTimeoutSeconds + 30)
$serviceAccountXml = ''
if ($ServiceAccountUser -and $ServiceAccountPassword) {
  $nl = [Environment]::NewLine
  $serviceAccountXml = '  <serviceaccount>' + $nl +
    '    <username>' + (Escape-Xml $ServiceAccountUser) + '</username>' + $nl +
    '    <password>' + (Escape-Xml $ServiceAccountPassword) + '</password>' + $nl +
    '    <allowservicelogon>true</allowservicelogon>' + $nl +
    '  </serviceaccount>'
}

$caddyXml = @"
<service>
  <id>AIBJ-Caddy</id>
  <name>AIBJ Caddy</name>
  <description>AIBJ reverse proxy and release switcher.</description>
  <executable>$(Escape-Xml $CaddyExe)</executable>
  <arguments>$(Escape-Xml $caddyArguments)</arguments>
  <workingdirectory>$(Escape-Xml $ProjectRoot)</workingdirectory>
  <startmode>Automatic</startmode>
  <delayedAutoStart>true</delayedAutoStart>
  <stoptimeout>$($stopTimeout)sec</stoptimeout>
  <onfailure action="restart" delay="10 sec" />
  <resetfailure>1 hour</resetfailure>
  <logpath>$(Escape-Xml (Join-Path $LogDirectory 'caddy'))</logpath>
  <log mode="roll" />
  <hidewindow>true</hidewindow>
__SERVICE_ACCOUNT_XML__
</service>
"@

$watcherXml = @"
<service>
  <id>AIBJ-Watcher</id>
  <name>AIBJ Watcher</name>
  <description>AIBJ guarded active-release recovery watcher.</description>
  <executable>$(Escape-Xml $pwsh)</executable>
  <arguments>$(Escape-Xml $watcherArguments)</arguments>
  <workingdirectory>$(Escape-Xml $ProjectRoot)</workingdirectory>
  <startmode>Automatic</startmode>
  <delayedAutoStart>true</delayedAutoStart>
  <depend>AIBJ-Caddy</depend>
  <stoptimeout>$($stopTimeout)sec</stoptimeout>
  <onfailure action="restart" delay="10 sec" />
  <resetfailure>1 hour</resetfailure>
  <logpath>$(Escape-Xml (Join-Path $LogDirectory 'watcher'))</logpath>
  <log mode="roll" />
  <hidewindow>true</hidewindow>
__SERVICE_ACCOUNT_XML__
</service>
"@
$caddyXml = $caddyXml.Replace('__SERVICE_ACCOUNT_XML__', $serviceAccountXml)
$watcherXml = $watcherXml.Replace('__SERVICE_ACCOUNT_XML__', $serviceAccountXml)

try {
  [xml]$caddyXml | Out-Null
  [xml]$watcherXml | Out-Null
  Write-AtomicText $caddyConfig $caddyXml
  Write-AtomicText $watcherConfig $watcherXml
} catch {
  throw "Generated WinSW XML is invalid: $($_.Exception.Message)"
}

Write-Host "Prepared WinSW service bundle: $OutputDirectory"
Write-Host "Caddy:   $caddyWrapper install"
Write-Host "Watcher: $watcherWrapper install"
Write-Host "PowerShell: $pwsh"
if ($ServiceAccountUser) {
  Write-Host "Service account: $ServiceAccountUser"
} else {
  Write-Host 'Service account: LocalSystem (pass -ServiceAccountUser and -ServiceAccountPassword together to write a dedicated account into XML).'
}
Write-Host 'No service was installed or started. Configure the approved service account before running these commands.'
