$ErrorActionPreference = 'Stop'

$clusterPath = (Join-Path (Get-Location) 'data\postgres')
$clusterLog = Join-Path $clusterPath 'server.log'
$port = 55432
$pgBin = 'C:\Program Files\PostgreSQL\17\bin'
$initdb = Join-Path $pgBin 'initdb.exe'
$pgCtl = Join-Path $pgBin 'pg_ctl.exe'
$passwordFile = Join-Path $env:TEMP ('aibj-initdb-' + [guid]::NewGuid().ToString('N') + '.txt')

if (Test-Path '.env') {
  throw 'The project already has .env; refusing to replace database credentials.'
}

try {
  if (-not (Test-Path (Join-Path $clusterPath 'PG_VERSION'))) {
    New-Item -ItemType Directory -Path $clusterPath -Force | Out-Null
    $bytes = [byte[]]::new(32)
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    $rng.GetBytes($bytes)
    $rng.Dispose()
    $adminPassword = [Convert]::ToBase64String($bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_')
    Set-Content -LiteralPath $passwordFile -Value $adminPassword -Encoding ascii -NoNewline

    & $initdb -D $clusterPath -U postgres --pwfile=$passwordFile --auth-host=scram-sha-256 --auth-local=scram-sha-256 --no-locale --encoding=UTF8
    if ($LASTEXITCODE -ne 0) { throw 'initdb failed.' }
    Add-Content -LiteralPath (Join-Path $clusterPath 'postgresql.conf') -Value "`nport = $port`nlisten_addresses = '127.0.0.1'"
  } else {
    throw 'The local cluster exists but .env is missing; refusing to guess or replace its password.'
  }

  & $pgCtl start -D $clusterPath -l $clusterLog -o "-p $port -h 127.0.0.1" -w
  if ($LASTEXITCODE -ne 0) { throw 'pg_ctl start failed.' }

  $env:AIBJ_BOOTSTRAP_PASSWORD = $adminPassword
  $env:AIBJ_BOOTSTRAP_PORT = [string]$port
  npm.cmd exec -- tsx scripts/initialize-local-db.ts
  if ($LASTEXITCODE -ne 0) { throw 'Database role/database initialization failed.' }
}
finally {
  Remove-Item -LiteralPath $passwordFile -Force -ErrorAction SilentlyContinue
  Remove-Item Env:AIBJ_BOOTSTRAP_PASSWORD -ErrorAction SilentlyContinue
  Remove-Item Env:AIBJ_BOOTSTRAP_PORT -ErrorAction SilentlyContinue
}
