param(
  [string]$OutputPath
)

$ErrorActionPreference = 'Stop'

$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = [Security.Principal.WindowsPrincipal]::new($identity)
$readinessScript = Join-Path $PSScriptRoot 'scripts\windows\Test-AIBJServiceReadiness.ps1'
$readiness = & $readinessScript | ConvertFrom-Json

$result = [ordered]@{
  CollectedAtUtc = [DateTime]::UtcNow.ToString('o')
  ExecutionIdentity = $identity.Name
  ExecutionUserSid = $identity.User.Value
  IsAdministrator = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  Readiness = $readiness
}
$json = $result | ConvertTo-Json -Depth 20

if ([string]::IsNullOrWhiteSpace($OutputPath)) {
  Write-Output $json
  exit 0
}

$fullOutputPath = [IO.Path]::GetFullPath($OutputPath)
$outputDirectory = Split-Path -Parent $fullOutputPath
if (-not [string]::IsNullOrWhiteSpace($outputDirectory)) {
  New-Item -ItemType Directory -Path $outputDirectory -Force | Out-Null
}

$utf8NoBom = [Text.UTF8Encoding]::new($false)
[IO.File]::WriteAllText($fullOutputPath, $json, $utf8NoBom)
Write-Output "Readiness result written to $fullOutputPath"
