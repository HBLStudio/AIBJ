param(
  [string]$BundleDirectory = 'C:\ProgramData\AIBJ\services',
  [ValidateRange(5, 120)]
  [int]$CommandTimeoutSeconds = 30,
  [switch]$StartServices
)

$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSVersion.Major -lt 7) { throw 'Install-AIBJWinSWServices.ps1 requires PowerShell 7 (pwsh.exe)' }
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = [Security.Principal.WindowsPrincipal]::new($identity)
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw 'Install-AIBJWinSWServices.ps1 must run from an elevated Administrator PowerShell.'
}

$BundleDirectory = (Resolve-Path $BundleDirectory).Path
$caddyWrapper = Join-Path $BundleDirectory 'AIBJ-Caddy.exe'
$watcherWrapper = Join-Path $BundleDirectory 'AIBJ-Watcher.exe'
$caddyConfig = Join-Path $BundleDirectory 'AIBJ-Caddy.xml'
$watcherConfig = Join-Path $BundleDirectory 'AIBJ-Watcher.xml'
foreach ($path in @($caddyWrapper, $watcherWrapper, $caddyConfig, $watcherConfig)) {
  if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "WinSW bundle file was not found: $path" }
}

try {
  $caddyXml = [xml](Get-Content -Raw $caddyConfig)
  $watcherXml = [xml](Get-Content -Raw $watcherConfig)
} catch {
  throw "WinSW bundle XML is invalid: $($_.Exception.Message)"
}
if ($caddyXml.service.id -ne 'AIBJ-Caddy') { throw "Unexpected Caddy service id: $($caddyXml.service.id)" }
if ($watcherXml.service.id -ne 'AIBJ-Watcher') { throw "Unexpected Watcher service id: $($watcherXml.service.id)" }
if ($watcherXml.service.depend -ne 'AIBJ-Caddy') { throw 'Watcher XML must depend on AIBJ-Caddy.' }

foreach ($serviceName in @('AIBJ-Caddy', 'AIBJ-Watcher')) {
  if (Get-Service -Name $serviceName -ErrorAction SilentlyContinue) {
    throw "Service already exists: $serviceName. Uninstall it explicitly before reinstalling."
  }
}

function Invoke-WinSw([string]$Wrapper, [string]$Command) {
  $process = Start-Process -FilePath $Wrapper -ArgumentList $Command -WorkingDirectory $BundleDirectory -WindowStyle Hidden -PassThru
  if (-not $process.WaitForExit($CommandTimeoutSeconds * 1000)) {
    Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue
    throw "WinSW $Command timed out after $CommandTimeoutSeconds seconds: $Wrapper"
  }
  if ($process.ExitCode -ne 0) { throw "WinSW $Command failed with exit code $($process.ExitCode): $Wrapper" }
}

function Stop-InstalledService([string]$Name) {
  $service = Get-Service -Name $Name -ErrorAction SilentlyContinue
  if (-not $service -or $service.Status -eq 'Stopped') { return }
  Stop-Service -Name $Name -ErrorAction SilentlyContinue
  $deadline = (Get-Date).AddSeconds($CommandTimeoutSeconds)
  do {
    Start-Sleep -Milliseconds 250
    $service = Get-Service -Name $Name -ErrorAction SilentlyContinue
    if (-not $service -or $service.Status -eq 'Stopped') { return }
  } while ((Get-Date) -lt $deadline)
  throw "Service did not stop within $CommandTimeoutSeconds seconds: $Name"
}

function Wait-ServiceRegistration([string]$Name, [datetime]$Deadline) {
  do {
    if (Get-Service -Name $Name -ErrorAction SilentlyContinue) { return $true }
    Start-Sleep -Milliseconds 250
  } while ((Get-Date) -lt $Deadline)
  return $false
}

$installationAttempted = $false
try {
  $installationAttempted = $true
  Invoke-WinSw $caddyWrapper 'install'
  Invoke-WinSw $watcherWrapper 'install'
  if (-not (Get-Service -Name 'AIBJ-Caddy' -ErrorAction SilentlyContinue)) { throw 'AIBJ-Caddy was not registered.' }
  if (-not (Get-Service -Name 'AIBJ-Watcher' -ErrorAction SilentlyContinue)) { throw 'AIBJ-Watcher was not registered.' }
  $watcherService = Get-Service -Name 'AIBJ-Watcher'
  if (-not ($watcherService.ServicesDependedOn.Name -contains 'AIBJ-Caddy')) { throw 'AIBJ-Watcher was registered without its AIBJ-Caddy dependency.' }

  if ($StartServices) {
    Start-Service -Name 'AIBJ-Caddy'
    $caddyDeadline = (Get-Date).AddSeconds(30)
    do { $caddyStatus = (Get-Service -Name 'AIBJ-Caddy').Status; if ($caddyStatus -eq 'Running') { break }; Start-Sleep -Milliseconds 250 } while ((Get-Date) -lt $caddyDeadline)
    if ((Get-Service -Name 'AIBJ-Caddy').Status -ne 'Running') { throw 'AIBJ-Caddy did not reach Running state.' }
    Start-Service -Name 'AIBJ-Watcher'
  }
  Write-Host 'Installed AIBJ-Caddy and AIBJ-Watcher WinSW services.'
  if ($StartServices) { Write-Host 'Started AIBJ-Caddy before AIBJ-Watcher.' } else { Write-Host 'Services are installed but stopped. Start Caddy first, then Watcher, after reviewing the service account.' }
} catch {
  $rollbackDeadline = (Get-Date).AddSeconds(5)
  if ($installationAttempted) { [void](Wait-ServiceRegistration 'AIBJ-Watcher' $rollbackDeadline) }
  if ($installationAttempted) { [void](Wait-ServiceRegistration 'AIBJ-Caddy' $rollbackDeadline) }
  if ($installationAttempted) { Stop-InstalledService 'AIBJ-Watcher' }
  if ($installationAttempted) { Stop-InstalledService 'AIBJ-Caddy' }
  if ($installationAttempted -and (Get-Service -Name 'AIBJ-Watcher' -ErrorAction SilentlyContinue)) {
    Invoke-WinSw $watcherWrapper 'uninstall'
  }
  if ($installationAttempted -and (Get-Service -Name 'AIBJ-Caddy' -ErrorAction SilentlyContinue)) {
    Invoke-WinSw $caddyWrapper 'uninstall'
  }
  throw
}
