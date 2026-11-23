# Exercise the actual helper with a new isolated Local name. This script never
# opens, waits on, or modifies the production Global mutex or starts services.
param([string]$ProjectRoot = (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)))

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'AIBJ-HostMaintenance.ps1')
$diagnosticName = 'Local\AIBJ-MutexDiagnostic-' + [guid]::NewGuid().ToString('N')
$temporaryParent = [Environment]::GetFolderPath('UserProfile')
$temporaryRoot = Join-Path $temporaryParent ('aibj-mutex-diagnostic-' + [guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($temporaryRoot)
$firstHandle = $null
$secondHandle = $null
$limitedHandle = $null
$result = [ordered]@{
  isolated = $true
  created = $false
  reopenWithDeclaredRights = $false
  reopenWithProductionHelper = $false
  error = ''
}
try {
  $firstHandle = New-AibjHostMutex -Name $diagnosticName -ProjectRoot $temporaryRoot
  $result.created = $true
  try {
    $limitedHandle = [Threading.MutexAcl]::OpenExisting($diagnosticName, [Security.AccessControl.MutexRights]'Modify,Synchronize,ReadPermissions')
    $result.reopenWithDeclaredRights = $true
  } catch { $result.error = $_.Exception.Message }
  try {
    $secondHandle = New-AibjHostMutex -Name $diagnosticName -ProjectRoot $temporaryRoot
    $result.reopenWithProductionHelper = $true
  } catch { $result.error = $_.Exception.Message }
} finally {
  if ($limitedHandle) { $limitedHandle.Dispose() }
  if ($secondHandle) { $secondHandle.Dispose() }
  if ($firstHandle) { $firstHandle.Dispose() }
  if ([IO.Directory]::GetParent([IO.Path]::GetFullPath($temporaryRoot)).FullName -ne $temporaryParent.TrimEnd('\')) { throw 'Unexpected diagnostic directory.' }
  Remove-Item -LiteralPath $temporaryRoot -Recurse -Force
}
$result | ConvertTo-Json
if (-not $result.created -or -not $result.reopenWithDeclaredRights -or -not $result.reopenWithProductionHelper) { exit 1 }
