param(
  [string]$ProjectRoot = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)),
  [string]$ServiceDirectory = 'C:\ProgramData\AIBJ\services',
  [string]$PublisherSid = ([Security.Principal.WindowsIdentity]::GetCurrent().User.Value),
  [ValidateRange(1,10000)][int]$MaxAclEntries = 200
)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'AIBJ-HostReadiness.ps1')
Get-AibjServiceReadiness -ProjectRoot $ProjectRoot -ServiceDirectory $ServiceDirectory -PublisherSid $PublisherSid -MaxAclEntries $MaxAclEntries |
  ConvertTo-Json -Depth 16
