param([string]$NpmExe = 'npm.cmd')
$ErrorActionPreference = 'Stop'
foreach ($drill in @('drill:deployment:powershell', 'drill:recovery')) {
  & $NpmExe run $drill
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
exit 0
