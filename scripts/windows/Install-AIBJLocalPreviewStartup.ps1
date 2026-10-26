$ErrorActionPreference = 'Stop'
$RepoRoot = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$launcher = Join-Path $RepoRoot 'scripts\start-web-on-login.ps1'
$nodeDirectory = Split-Path -Parent (Get-Command node.exe -ErrorAction Stop).Source
if (-not (Test-Path -LiteralPath $launcher -PathType Leaf)) {
  throw "Local preview launcher not found: $launcher"
}
if (-not (Test-Path -LiteralPath (Join-Path $nodeDirectory 'npm.cmd') -PathType Leaf)) {
  throw "npm.cmd not found beside node.exe: $nodeDirectory"
}
$startupDirectory = [Environment]::GetFolderPath('Startup')
if (-not $startupDirectory) { throw 'The current user Startup directory is unavailable.' }
New-Item -ItemType Directory -Force -Path $startupDirectory | Out-Null
$shortcutPath = Join-Path $startupDirectory 'AIBJ Local Preview.lnk'
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($shortcutPath)
$shortcut.TargetPath = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$shortcut.Arguments = '-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "{0}" -NodeDirectory "{1}"' -f $launcher, $nodeDirectory
$shortcut.WorkingDirectory = $RepoRoot
$shortcut.WindowStyle = 7
$shortcut.Description = 'Start AIBJ local Web 5174 and debug API 8793 when this Windows user signs in.'
$shortcut.Save()
Write-Output "Installed local preview startup: $shortcutPath"
Write-Output "On Windows sign-in: $launcher"