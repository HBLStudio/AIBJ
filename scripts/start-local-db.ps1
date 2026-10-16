$ErrorActionPreference = 'Stop'

$clusterPath = (Join-Path (Get-Location) 'data\postgres')
$clusterLog = Join-Path $clusterPath 'server.log'
$pgCtl = 'C:\Program Files\PostgreSQL\17\bin\pg_ctl.exe'

if (-not (Test-Path (Join-Path $clusterPath 'PG_VERSION'))) {
  throw 'Local PostgreSQL cluster is not initialized. Run scripts/initialize-local-db.ps1 once.'
}

& $pgCtl status -D $clusterPath 2>$null
if ($LASTEXITCODE -eq 0) { exit 0 }

& $pgCtl start -D $clusterPath -l $clusterLog -o '-p 55432 -h 127.0.0.1' -w
if ($LASTEXITCODE -ne 0) { throw 'Local PostgreSQL start failed.' }
