import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import test from 'node:test'

const root = path.resolve(import.meta.dirname, '..')
const windows = process.platform === 'win32'
const q = value => `'${value.replaceAll("'", "''")}'`
const inventory = path.join(root, 'scripts/windows/AIBJ-HostReadiness.ps1')
const entrypoint = path.join(root, 'scripts/windows/Test-AIBJServiceReadiness.ps1')
const secret = 'READINESS-SECRET-MUST-NOT-APPEAR'

async function fixture(change = '', action = '$report=Get-AibjServiceReadiness -ProjectRoot $project -ServiceDirectory $services -MaxAclEntries 80; $report|ConvertTo-Json -Depth 14') {
  const dir = await mkdtemp(path.join(os.homedir(), 'aibj-host-readiness-test-'))
  try {
    const script = path.join(dir, 'verify.ps1')
    await writeFile(script, `
$ErrorActionPreference='Stop'
. ${q(inventory)}
$dir=${q(dir)}
$project=Join-Path $dir 'project'
$services=Join-Path $dir 'services'
foreach($relative in @('project/scripts/windows','project/deploy/caddy','project/data/postgres','services','shell','node','database/bin','logs/watcher','logs/caddy','caddy','project/releases/active/.runtime','project/releases/active/node_modules','project/releases/active/dist')){
  New-Item -ItemType Directory -Path (Join-Path $dir $relative) -Force|Out-Null
}
foreach($relative in @('shell/pwsh.exe','shell/runtime.dll','node/node.exe','node/runtime.dll','database/bin/pg_ctl.exe','database/bin/postgres.exe','caddy/caddy.exe','services/AIBJ-Watcher.exe','services/AIBJ-Caddy.exe','project/releases/active/.runtime/node.exe')){
  Set-Content -LiteralPath (Join-Path $dir $relative) -Value 'fixture; never execute'
}
Set-Content -LiteralPath (Join-Path $project '.env') -Value ${q(secret)}
Set-Content -LiteralPath (Join-Path $project 'scripts/windows/Watch-AIBJActiveRelease.ps1') -Value @'
param([string]$ProjectRoot=(Split-Path -Parent (Split-Path -Parent $PSScriptRoot)),
  [string]$NodeExe='node.exe',[string]$DatabaseStartScript='',[string]$StatePath='',
  [string]$LogDirectory='',[string]$CaddyConfigPath='',[string]$MutexName='Global\\AIBJ-Publish')
if(-not $DatabaseStartScript){$DatabaseStartScript=Join-Path $ProjectRoot 'scripts/start-local-db.ps1'}
if(-not $StatePath){$StatePath=Join-Path $ProjectRoot 'deploy/state.json'}
if(-not $LogDirectory){$LogDirectory=Join-Path $ProjectRoot 'logs'}
if(-not $CaddyConfigPath){$CaddyConfigPath=Join-Path $ProjectRoot 'deploy/caddy/Caddyfile'}
Push-Location $ProjectRoot
try { & $DatabaseStartScript } finally { Pop-Location }
'@
Set-Content -LiteralPath (Join-Path $project 'scripts/windows/AIBJ-RecoverSupport.ps1') -Value '$values=@{BUSINESS_DATA_DIR=(Join-Path $ProjectRoot ''data'')}'
$pg=Join-Path $dir 'database/bin/pg_ctl.exe'
$cluster=Join-Path $project 'data/postgres'
Set-Content -LiteralPath (Join-Path $project 'scripts/start-local-db.ps1') -Value (
  '$clusterPath = (Join-Path (Get-Location) ''data/postgres'')'+[Environment]::NewLine+
  '$clusterLog = Join-Path $clusterPath ''server.log'''+[Environment]::NewLine+
  '$pgCtl = '''+$pg+'''')
Set-Content -LiteralPath (Join-Path $project 'data/postgres/postmaster.pid') -Value @('12345',$cluster,'1','55432')
@{releaseDir=(Join-Path $project 'releases/active');workerReadyFile=(Join-Path $project 'releases/active/worker.ready');workerStopFile=(Join-Path $project 'releases/active/worker.stop')}|ConvertTo-Json|Set-Content (Join-Path $project 'deploy/state.json')
@{schemaVersion=1;nodePath='.runtime/node.exe'}|ConvertTo-Json|Set-Content (Join-Path $project 'releases/active/.runtime/manifest.json')
Set-Content -LiteralPath (Join-Path $project 'deploy/caddy/Caddyfile') -Value ':18080 { respond "fixture" }'
function Save-ServiceXml([string]$Name,[string]$Executable,[string]$Arguments){
  $escapedExe=[Security.SecurityElement]::Escape($Executable)
  $escapedArgs=[Security.SecurityElement]::Escape($Arguments)
  $log=Join-Path $dir ('logs/'+$(if($Name -eq 'AIBJ-Caddy'){'caddy'}else{'watcher'}))
  $xml="<service><id>$Name</id><executable>$escapedExe</executable><arguments>$escapedArgs</arguments><workingdirectory>$project</workingdirectory><logpath>$log</logpath><serviceaccount><username>LocalSystem</username><password>${secret}</password></serviceaccount><env name='DATABASE_URL' value='postgres://user:${secret}@localhost/test'/></service>"
  [IO.File]::WriteAllText((Join-Path $services "$Name.xml"),$xml)
}
$watchArgs='-File "'+(Join-Path $project 'scripts/windows/Watch-AIBJActiveRelease.ps1')+'" -NodeExe "'+(Join-Path $dir 'node/node.exe')+'" -Token ${secret}'
Save-ServiceXml 'AIBJ-Watcher' (Join-Path $dir 'shell/pwsh.exe') $watchArgs
Save-ServiceXml 'AIBJ-Caddy' (Join-Path $dir 'caddy/caddy.exe') ('run --config "'+(Join-Path $project 'deploy/caddy/Caddyfile')+'" --adapter caddyfile')
$global:readinessServiceDirectory=$services
function Get-CimInstance {
  param($ClassName,$Filter)
  if($ClassName -ne 'Win32_Service'){throw 'Unexpected process discovery'}
  if($Filter -notmatch "Name='(AIBJ-Caddy|AIBJ-Watcher)'"){throw 'Unexpected service discovery'}
  $name=$Matches[1]
  [pscustomobject]@{Name=$name;State='Running';StartName='LocalSystem';PathName=('"'+(Join-Path $global:readinessServiceDirectory "$name.exe")+'" --password ${secret}')}
}
$global:readinessForbiddenCalls=0
function Start-Process { $global:readinessForbiddenCalls++;throw 'Forbidden process start' }
function Start-Service { $global:readinessForbiddenCalls++;throw 'Forbidden service start' }
function Stop-Service { $global:readinessForbiddenCalls++;throw 'Forbidden service stop' }
function Invoke-CimMethod { $global:readinessForbiddenCalls++;throw 'Forbidden service change' }
function Set-Acl { $global:readinessForbiddenCalls++;throw 'Forbidden ACL change' }
function Invoke-WebRequest { $global:readinessForbiddenCalls++;throw 'Default inventory must not use network' }
${change}
${action}
if($global:readinessForbiddenCalls){throw 'Inventory attempted a forbidden side effect'}
`)
    const output = execFileSync('pwsh.exe', ['-NoProfile', '-NonInteractive', '-File', script], {
      encoding: 'utf8', windowsHide: true, timeout: 90000,
    })
    assert.ok(!output.includes(secret), 'report must omit credentials, full arguments and .env contents')
    return JSON.parse(output)
  } finally {
    assert.equal(path.dirname(dir), os.homedir())
    await rm(dir, { recursive: true, force: true })
  }
}

const row = (result, key) => result.Paths.find(item => item.Key === key)

test('read-only inventory derives actual runtime and database locations without claiming target execution', { skip: !windows }, async () => {
  const result = await fixture()
  assert.equal(result.Mode, 'ReadOnly')
  assert.equal(result.Ready, false)
  assert.equal(result.Services.length, 2)
  assert.ok(result.Services.every(item => item.InstalledWrapperMatches === true))
  assert.match(row(result, 'watcher.executable').PhysicalPath, /shell\\pwsh\.exe$/)
  assert.match(row(result, 'watcher.dependencies').PhysicalPath, /shell$/)
  assert.match(row(result, 'watcher.node').PhysicalPath, /node\\node\.exe$/)
  assert.match(row(result, 'release.node').PhysicalPath, /active\\\.runtime\\node\.exe$/)
  assert.match(row(result, 'database.program').PhysicalPath, /database\\bin\\pg_ctl\.exe$/)
  assert.match(row(result, 'database.data').PhysicalPath, /data\\postgres$/)
  assert.equal(result.Database.ProcessFilePort, 55432)
  assert.equal(row(result, 'database.data').RequiredRights, 'Modify')
  assert.equal(row(result, 'watcher.dependencies').RequiredRights, 'ReadAndExecute')
  assert.ok(result.Paths.every(item => item.TargetIdentityAccess === 'unknown'))
})

test('bare Node and unresolved environment values never resolve through the current user PATH', { skip: !windows }, async () => {
  const result = await fixture(`
Save-ServiceXml 'AIBJ-Watcher' '%TARGET_PROFILE%\\pwsh.exe' ('-File "'+(Join-Path $project 'scripts/windows/Watch-AIBJActiveRelease.ps1')+'" -NodeExe node.exe')
`)
  assert.equal(row(result, 'watcher.executable').Status, 'unknown')
  assert.equal(row(result, 'watcher.node').PhysicalPath, null)
  assert.equal(result.Ready, false)
})

test('duplicate path arguments and an unsafe database expression remain unknown without evaluation', { skip: !windows }, async () => {
  const result = await fixture(`
Save-ServiceXml 'AIBJ-Watcher' (Join-Path $dir 'shell/pwsh.exe') ($watchArgs+' -NodeExe C:\\other\\node.exe')
Set-Content -LiteralPath (Join-Path $project 'scripts/start-local-db.ps1') -Value '$pgCtl = (Start-Process malicious); $clusterPath = $env:SECRET_DATA'
`)
  assert.equal(row(result, 'watcher.node').Status, 'unknown')
  assert.equal(row(result, 'database.program').Status, 'unknown')
  assert.equal(row(result, 'database.data').Status, 'unknown')
})

test('default Caddy storage is unknown and never replaced by a guessed caddy-data folder', { skip: !windows }, async () => {
  const result = await fixture()
  assert.equal(result.Caddy.Storage.Status, 'unknown')
  assert.equal(row(result, 'caddy.storage').PhysicalPath, null)
  assert.equal(result.Caddy.ActiveControl.Status, 'unknown')
  assert.equal(result.Caddy.TargetIdentityReload, 'unknown')
  assert.equal(result.Ready, false)
})

test('managed service wrapper inventory includes the actual Caddy child executable', { skip: !windows }, async () => {
  const result = await fixture(`
$caddyArgs='"' + (Join-Path $project 'scripts/service-log-wrapper.mjs') + '" --log-dir "' +
  (Join-Path $dir 'logs/caddy') + '" --fallback-dir "' + (Join-Path $dir 'logs/caddy-fallback') +
  '" --out managed.out.log --err managed.err.log --command "' +
  (Join-Path $dir 'caddy/caddy.exe') + '" -- run --config "' +
  (Join-Path $project 'deploy/caddy/Caddyfile') + '" --adapter caddyfile'
Save-ServiceXml 'AIBJ-Caddy' (Join-Path $dir 'node/node.exe') $caddyArgs
`)
  assert.match(row(result, 'caddy.childExecutable').PhysicalPath, /caddy\\caddy\.exe$/)
  assert.match(row(result, 'caddy.managedLogs').PhysicalPath, /logs\\caddy$/)
  assert.match(row(result, 'caddy.managedFallbackLogs').PhysicalPath, /logs\\caddy-fallback$/)
  assert.equal(result.Caddy.ConfigurationStatus, 'observed')
})

test('managed service wrapper inventory includes the actual Watcher child executable', { skip: !windows }, async () => {
  const result = await fixture(`
$watcherArgs='"' + (Join-Path $project 'scripts/service-log-wrapper.mjs') + '" --log-dir "' +
  (Join-Path $dir 'logs/watcher') + '" --fallback-dir "' + (Join-Path $dir 'logs/watcher-fallback') +
  '" --out managed.out.log --err managed.err.log --command "' +
  (Join-Path $dir 'shell/pwsh.exe') + '" -- -NoProfile -File "' +
  (Join-Path $project 'scripts/windows/Watch-AIBJActiveRelease.ps1') + '" -NodeExe "' +
  (Join-Path $dir 'node/node.exe') + '"'
Save-ServiceXml 'AIBJ-Watcher' (Join-Path $dir 'node/node.exe') $watcherArgs
`)
  assert.match(row(result, 'watcher.childExecutable').PhysicalPath, /shell\\pwsh\.exe$/)
  assert.match(row(result, 'watcher.managedLogs').PhysicalPath, /logs\\watcher$/)
  assert.match(row(result, 'watcher.managedFallbackLogs').PhysicalPath, /logs\\watcher-fallback$/)
  assert.match(row(result, 'watcher.script').PhysicalPath, /Watch-AIBJActiveRelease\.ps1$/)
})

test('explicit Caddy JSON storage and control are inventoried while target reload remains unknown', { skip: !windows }, async () => {
  const result = await fixture(`
$storage=Join-Path $dir 'proxy-storage';New-Item -ItemType Directory -Path $storage|Out-Null
$config=Join-Path $project 'deploy/caddy/config.json'
@{admin=@{listen='127.0.0.1:22019'};storage=@{module='file_system';root=$storage}}|ConvertTo-Json|Set-Content $config
Save-ServiceXml 'AIBJ-Caddy' (Join-Path $dir 'caddy/caddy.exe') ('run --config "'+$config+'"')
`)
  assert.equal(result.Caddy.Storage.Status, 'known')
  assert.match(row(result, 'caddy.storage').PhysicalPath, /proxy-storage$/)
  assert.equal(result.Caddy.ConfiguredControl.Address, '127.0.0.1:22019')
  assert.equal(result.Caddy.TargetIdentityReload, 'unknown')
})

test('explicit Caddyfile storage and control are inventoried without adapting the configuration', { skip: !windows }, async () => {
  const result = await fixture(`
$storage=Join-Path $dir 'proxy-storage';New-Item -ItemType Directory -Path $storage|Out-Null
$storageForCaddy=$storage.Replace('\\','/')
$storageLine='    storage file_system "'+$storageForCaddy+'"'
$config=@(
  '{',
  $storageLine,
  '    admin 127.0.0.1:22019',
  '}',
  ':18080 { respond "fixture" }'
) -join [Environment]::NewLine
Set-Content -LiteralPath (Join-Path $project 'deploy/caddy/Caddyfile') -Value $config
Save-ServiceXml 'AIBJ-Caddy' (Join-Path $dir 'caddy/caddy.exe') ('run --config "'+(Join-Path $project 'deploy/caddy/Caddyfile')+'" --adapter caddyfile')
`)
  assert.equal(result.Caddy.ConfigurationStatus, 'known')
  assert.equal(result.Caddy.Storage.Status, 'known')
  assert.match(row(result, 'caddy.storage').PhysicalPath, /proxy-storage$/)
  assert.equal(result.Caddy.ConfiguredControl.Address, '127.0.0.1:22019')
  assert.equal(result.Caddy.TargetIdentityReload, 'unknown')
})

test('malformed or external-entity service XML cannot leak its body or prevent a partial report', { skip: !windows }, async () => {
  const result = await fixture(`
$bad='<!DOCTYPE service [<!ENTITY leak SYSTEM "file:///'+(Join-Path $project '.env').Replace('\\','/')+'">]><service><id>AIBJ-Caddy</id><executable>&leak;</executable></service>'
[IO.File]::WriteAllText((Join-Path $services 'AIBJ-Caddy.xml'),$bad)
`)
  assert.equal(result.Services.find(item => item.Name === 'AIBJ-Caddy').XmlStatus, 'unknown')
  assert.equal(result.Services.find(item => item.Name === 'AIBJ-Watcher').XmlStatus, 'known')
  assert.equal(result.Ready, false)
})

test('the WinSW display name does not shadow the XML root element name', { skip: !windows }, async () => {
  const result = await fixture(`
$xmlPath=Join-Path $services 'AIBJ-Caddy.xml'
$text=[IO.File]::ReadAllText($xmlPath).Replace('<service>','<service><name>报价系统网页代理</name>')
[IO.File]::WriteAllText($xmlPath,$text)
`)
  assert.equal(result.Services.find(item => item.Name === 'AIBJ-Caddy').XmlStatus, 'known')
  assert.match(row(result, 'caddy.executable').PhysicalPath, /caddy\\caddy\.exe$/)
})

test('duplicate service executable or argument elements reject the configuration as a whole', { skip: !windows }, async () => {
  const result = await fixture(`
$xmlPath=Join-Path $services 'AIBJ-Caddy.xml'
$text=[IO.File]::ReadAllText($xmlPath).Replace('</service>','<executable>C:\\other\\caddy.exe</executable><arguments>run</arguments></service>')
[IO.File]::WriteAllText($xmlPath,$text)
`)
  assert.equal(result.Services.find(item => item.Name === 'AIBJ-Caddy').XmlStatus, 'unknown')
  assert.notEqual(result.Checks.find(item => item.Code === 'services.configuration').Status, 'pass')
})

test('the real sized sealed manifest locates Node without emitting unrelated manifest data', { skip: !windows }, async () => {
  const result = await fixture(`
@{schemaVersion=1;nodePath='.runtime/node.exe';environment=@{password='${secret}'};files=@('x'*1100000)} |
  ConvertTo-Json -Depth 4 | Set-Content (Join-Path $project 'releases/active/.runtime/manifest.json')
`)
  assert.match(row(result, 'release.node').PhysicalPath, /active\\\.runtime\\node\.exe$/)
  assert.equal(result.Release.Integrity, 'unknown')
})

test('database working location follows the watcher project push rather than the XML working directory', { skip: !windows }, async () => {
  const result = await fixture(`
$xmlPath=Join-Path $services 'AIBJ-Watcher.xml'
$text=[IO.File]::ReadAllText($xmlPath).Replace('<workingdirectory>'+ $project+'</workingdirectory>','<workingdirectory>'+$dir+'</workingdirectory>')
$text=$text.Replace('-NodeExe','-ProjectRoot &quot;'+$project+'&quot; -NodeExe')
[IO.File]::WriteAllText($xmlPath,$text)
`)
  assert.match(row(result, 'database.data').PhysicalPath, /project\\data\\postgres$/)
  assert.equal(result.Database.ProcessFilePort, 55432)
})

test('dynamic overrides cannot be replaced with an earlier static default', { skip: !windows }, async () => {
  const result = await fixture(`
Add-Content -LiteralPath (Join-Path $project 'scripts/windows/Watch-AIBJActiveRelease.ps1') -Value '$DatabaseStartScript = Get-Content variable-location'
`)
  assert.equal(row(result, 'database.script').PhysicalPath, null)
  assert.equal(row(result, 'database.data').PhysicalPath, null)
})

test('explicit service paths do not override a later unsupported script reassignment', { skip: !windows }, async () => {
  const result = await fixture(`
Add-Content -LiteralPath (Join-Path $project 'scripts/windows/Watch-AIBJActiveRelease.ps1') -Value '$NodeExe = ''C:\\actual-other\\node.exe'''
`)
  assert.equal(row(result, 'watcher.node').PhysicalPath, null)
  assert.equal(row(result, 'watcher.node').Status, 'unknown')
})

test('unexecuted database branches and function definitions cannot supply actual paths', { skip: !windows }, async () => {
  const result = await fixture(`
$dead='if ($false) { $pgCtl = '''+$pg+''' }; function NeverCalled { $clusterPath = '''+$cluster+''' }'
Set-Content -LiteralPath (Join-Path $project 'scripts/start-local-db.ps1') -Value $dead
`)
  assert.equal(row(result, 'database.program').PhysicalPath, null)
  assert.equal(row(result, 'database.data').PhysicalPath, null)
})

test('an empty-default branch inside an uncalled watcher function is not a runtime default', { skip: !windows }, async () => {
  const result = await fixture(`
$scriptPath=Join-Path $project 'scripts/windows/Watch-AIBJActiveRelease.ps1'
$text=[IO.File]::ReadAllText($scriptPath).Replace("if(-not "+'$DatabaseStartScript'+"){"+'$DatabaseStartScript'+"=Join-Path "+'$ProjectRoot'+" 'scripts/start-local-db.ps1'}",
  "function NeverCalled { if(-not "+'$DatabaseStartScript'+"){"+'$DatabaseStartScript'+"=Join-Path "+'$ProjectRoot'+" 'scripts/start-local-db.ps1'} }")
[IO.File]::WriteAllText($scriptPath,$text)
`)
  assert.equal(row(result, 'database.script').PhysicalPath, null)
})

test('an explicit true resume option also leaves Caddy storage unknown', { skip: !windows }, async () => {
  const result = await fixture(`
$config=Join-Path $project 'deploy/caddy/config.json'
@{storage=@{module='file_system';root=$project}}|ConvertTo-Json|Set-Content $config
Save-ServiceXml 'AIBJ-Caddy' (Join-Path $dir 'caddy/caddy.exe') ('run --resume=true --config "'+$config+'"')
`)
  assert.equal(result.Caddy.Storage.Status, 'unknown')
  assert.equal(row(result, 'caddy.storage').PhysicalPath, null)
})

test('role ACL observations belong to the matching service identity', { skip: !windows }, async () => {
  const result = await fixture()
  assert.equal(row(result, 'caddy.dependencies').TargetSid, result.Services.find(item => item.Name === 'AIBJ-Caddy').TargetSid)
  assert.equal(row(result, 'watcher.dependencies').TargetSid, result.Services.find(item => item.Name === 'AIBJ-Watcher').TargetSid)
})

test('a Caddy resume flag prevents treating its on-disk configuration as the storage source', { skip: !windows }, async () => {
  const result = await fixture(`
$config=Join-Path $project 'deploy/caddy/config.json'
@{storage=@{module='file_system';root=$project}}|ConvertTo-Json|Set-Content $config
Save-ServiceXml 'AIBJ-Caddy' (Join-Path $dir 'caddy/caddy.exe') ('run --resume --config "'+$config+'"')
`)
  assert.equal(result.Caddy.Storage.Status, 'unknown')
  assert.equal(row(result, 'caddy.storage').PhysicalPath, null)
})

test('a dynamic business data location is unknown instead of a guessed project data directory', { skip: !windows }, async () => {
  const result = await fixture(`
Set-Content -LiteralPath (Join-Path $project 'scripts/windows/AIBJ-RecoverSupport.ps1') -Value '$values=@{BUSINESS_DATA_DIR=$env:PRIVATE_DATA_LOCATION}'
`)
  assert.equal(row(result, 'release.businessData').PhysicalPath, null)
  assert.equal(row(result, 'release.businessData').Status, 'unknown')
})

test('the scan budget counts skipped links as well as ordinary entries', { skip: !windows }, async () => {
  const result = await fixture(`
$outside=Join-Path $dir 'outside';New-Item -ItemType Directory -Path $outside|Out-Null
1..12 | ForEach-Object {New-Item -ItemType Junction -Path (Join-Path $dir "shell/link-$_") -Target $outside|Out-Null}
$global:linkInspections=0
function Get-Item {
  [CmdletBinding()]param([string]$LiteralPath,[switch]$Force)
  if($LiteralPath -match '\\\\shell\\\\link-'){$global:linkInspections++}
  Microsoft.PowerShell.Management\\Get-Item @PSBoundParameters
}
`, `
$report=Get-AibjServiceReadiness -ProjectRoot $project -ServiceDirectory $services -MaxAclEntries 3
@{report=$report;linkInspections=$global:linkInspections}|ConvertTo-Json -Depth 16
`)
  assert.equal(row(result.report, 'watcher.dependencies').Acl.TruncatedOrLinked, true)
  assert.ok(result.linkInspections <= 3, 'linked entries must consume the finite scan budget')
})

test('missing or mismatched services are explicit blockers rather than implicit installed services', { skip: !windows }, async () => {
  const result = await fixture(`
function Get-CimInstance {
  param($ClassName,$Filter)
  if($Filter -match 'AIBJ-Caddy'){return $null}
  [pscustomobject]@{State='Running';StartName='LocalSystem';PathName='C:\\elsewhere\\wrapper.exe'}
}
`)
  assert.equal(result.Services.find(item => item.Name === 'AIBJ-Caddy').InstalledWrapperMatches, false)
  assert.equal(result.Services.find(item => item.Name === 'AIBJ-Watcher').InstalledWrapperMatches, false)
  assert.ok(result.Checks.some(item => item.Code === 'services.installation' && item.Status === 'fail'))
})

test('a dependency junction is reported without traversing the linked location', { skip: !windows }, async () => {
  const result = await fixture(`
$outside=Join-Path $dir 'outside';New-Item -ItemType Directory -Path $outside|Out-Null
Set-Content (Join-Path $outside 'must-not-scan.txt') ${q(secret)}
New-Item -ItemType Junction -Path (Join-Path $dir 'shell/linked') -Target $outside|Out-Null
`)
  assert.equal(row(result, 'watcher.dependencies').Acl.TruncatedOrLinked, true)
  assert.notEqual(row(result, 'watcher.dependencies').Acl.Status, 'pass')
})

test('an absent named mutex is never created by its readiness inspection', { skip: !windows }, async () => {
  const result = await fixture('', `
$name='Local\\AIBJ-Readiness-'+[guid]::NewGuid().ToString('N')
$observed=Get-AibjReadinessMutex -Name $name -ProjectRoot $project -PublisherSid ([Security.Principal.WindowsIdentity]::GetCurrent().User.Value) -WatcherSid (Get-AibjServiceSid 'AIBJ-Watcher')
$exists=$true;try{$handle=[Threading.Mutex]::OpenExisting($name);$handle.Dispose()}catch [Threading.WaitHandleCannotBeOpenedException]{$exists=$false}
@{observed=$observed;existsAfter=$exists}|ConvertTo-Json -Depth 8
`)
  assert.equal(result.observed.OpenState, 'absent')
  assert.equal(result.observed.CrossIdentityAccess, 'unknown')
  assert.equal(result.existsAfter, false)
})

test('an existing default mutex exposes missing identity grants without taking its lock', { skip: !windows }, async () => {
  const result = await fixture('', `
$name='Local\\AIBJ-Readiness-'+[guid]::NewGuid().ToString('N')
$mutex=[Threading.Mutex]::new($true,$name)
try{
  $observed=Get-AibjReadinessMutex -Name $name -ProjectRoot $project -PublisherSid ([Security.Principal.WindowsIdentity]::GetCurrent().User.Value) -WatcherSid (Get-AibjServiceSid 'AIBJ-Watcher')
  $mutex.ReleaseMutex()
  $job=Start-ThreadJob -ArgumentList $name -ScriptBlock{param($name);$other=[Threading.Mutex]::OpenExisting($name);try{$ok=$other.WaitOne(0);if($ok){$other.ReleaseMutex()};$ok}finally{$other.Dispose()}}
  $available=Receive-Job -Job $job -Wait -AutoRemoveJob
}finally{$mutex.Dispose()}
@{observed=$observed;lockReleasedExactlyOnce=$available}|ConvertTo-Json -Depth 8
`)
  assert.equal(result.observed.OpenState, 'observed')
  assert.equal(result.observed.WatcherGrant, 'absent')
  assert.equal(result.observed.CrossIdentityAccess, 'unknown')
  assert.equal(result.lockReleasedExactlyOnce, true)
})

test('bounded ACL scans and policy coverage do not silently become complete verification', { skip: !windows }, async () => {
  const result = await fixture('', `
$report=Get-AibjServiceReadiness -ProjectRoot $project -ServiceDirectory $services -MaxAclEntries 1
$report|ConvertTo-Json -Depth 14
`)
  assert.equal(row(result, 'watcher.dependencies').Acl.TruncatedOrLinked, true)
  assert.equal(result.Policy.Status, 'unknown')
  assert.equal(result.Ready, false)
})

test('the standalone entrypoint emits the same read-only report', { skip: !windows }, async () => {
  const result = await fixture('', `& ${q(entrypoint)} -ProjectRoot $project -ServiceDirectory $services -MaxAclEntries 30`)
  assert.equal(result.Mode, 'ReadOnly')
  assert.equal(result.Ready, false)
  assert.equal(result.MaintenanceAcceptance.Status, 'unknown')
})
