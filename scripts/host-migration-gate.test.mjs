import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import test from 'node:test'

const root = path.resolve(import.meta.dirname, '..')
const windows = process.platform === 'win32'
const q = value => `'${value.replaceAll("'", "''")}'`
const helper = path.join(root, 'scripts/windows/AIBJ-HostPermissions.ps1')
const migration = path.join(root, 'scripts/windows/Switch-AIBJServiceIdentity.ps1')

async function fixture(body) {
  const dir = await mkdtemp(path.join(os.homedir(), 'aibj-host-migration-test-'))
  try {
    // Simulate only the OS administrator check; SCM calls below cannot reach
    // Windows services. All path, backup, XML and file ACL checks remain real.
    const adminCheck = 'if (-not ([Security.Principal.WindowsPrincipal]::new($identity)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {'
    const source = await readFile(migration, 'utf8')
    assert.equal(source.split(adminCheck).length, 2, 'isolation must replace the administrator check exactly once')
    const isolated = path.join(dir, 'Switch-Isolated.ps1')
    await writeFile(isolated, source
      .replace(adminCheck, 'if ($false) {')
      .replace(". (Join-Path $PSScriptRoot 'AIBJ-HostPermissions.ps1')", `. ${q(helper)}`))
    const script = path.join(dir, 'verify.ps1')
    await writeFile(script, `
$ErrorActionPreference='Stop'
. ${q(helper)}
$dir=${q(dir)}
$publisher=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$watcher=Get-AibjServiceSid 'AIBJ-Watcher'
$caddy=Get-AibjServiceSid 'AIBJ-Caddy'
$privateAcl=[Security.AccessControl.DirectorySecurity]::new()
$privateAcl.SetAccessRuleProtection($true,$false)
foreach($sid in @($publisher,'S-1-5-18','S-1-5-32-544')){
  [void]$privateAcl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
    [Security.Principal.SecurityIdentifier]::new($sid),'FullControl','ContainerInherit,ObjectInherit','None','Allow'))
}
[IO.FileSystemAclExtensions]::SetAccessControl([IO.DirectoryInfo]::new($dir),$privateAcl)
$project=New-Item -ItemType Directory -Path (Join-Path $dir 'project')
$services=New-Item -ItemType Directory -Path (Join-Path $dir 'services')
$global:fixtureServiceDirectory=$services.FullName
foreach($relative in @('data','scripts/windows','deploy/caddy')){
  New-Item -ItemType Directory -Path (Join-Path $project.FullName $relative) -Force|Out-Null
}
foreach($relative in @('.env','scripts/windows/Watch-AIBJActiveRelease.ps1','scripts/windows/Recover-AIBJActiveRelease.ps1','deploy/caddy/Caddyfile')){
  Set-Content -LiteralPath (Join-Path $project.FullName $relative) -Value 'isolated fixture'
}
@{enteredBy='Enter-AIBJMaintenance.ps1'}|ConvertTo-Json|Set-Content (Join-Path $project.FullName 'deploy/maintenance.json')
@{apiPid=0;workerPid=0}|ConvertTo-Json|Set-Content (Join-Path $project.FullName 'deploy/state.json')
$global:fixtureAccounts=@{'AIBJ-Caddy'='LocalSystem';'AIBJ-Watcher'='LocalSystem'}
$global:fixtureChanges=0
$before=@{}
foreach($name in $global:fixtureAccounts.Keys){
  Set-Content -LiteralPath (Join-Path $services.FullName "$name.exe") -Value 'not executable'
  $exe=[Security.SecurityElement]::Escape((Join-Path $services.FullName "$name.exe"))
  $xml="<service><id>$name</id><executable>$exe</executable><serviceaccount><username>LocalSystem</username></serviceaccount></service>"
  $xmlPath=Join-Path $services.FullName "$name.xml"
  [IO.File]::WriteAllText($xmlPath,$xml)
  $before[$name]=[IO.File]::ReadAllText($xmlPath)
}
$policy=@{SchemaVersion=1;Enabled=$true;ProjectRoot=$project.FullName;PublisherSid=$publisher;WatcherSid=$watcher;CaddySid=$caddy;ExternalRoots=@(@{Path=$services.FullName;Kind='Public'})}
foreach($target in @(Get-AibjHostTargets $project.FullName $policy.ExternalRoots)){
  Set-AibjRestrictedPermission $target.Path $publisher $watcher $caddy $target.Kind
}
Write-AibjHostPolicy $policy
$fileVerification=Assert-AibjHostPolicy $policy
function Get-Service { [pscustomobject]@{Status='Stopped'} }
function Get-CimInstance {
  param($ClassName,$Filter)
  $name=if($Filter -match "Name='([^']+)'"){$Matches[1]}else{throw 'Unexpected service query'}
  if(-not $global:fixtureAccounts.ContainsKey($name)){throw 'Unapproved service query'}
  [pscustomobject]@{Name=$name;State='Stopped';StartName=$global:fixtureAccounts[$name];PathName=(Join-Path $global:fixtureServiceDirectory "$name.exe")}
}
function Invoke-CimMethod {
  param($InputObject,$MethodName,$Arguments)
  if($MethodName -ne 'Change' -or -not $global:fixtureAccounts.ContainsKey($InputObject.Name)){throw 'Unapproved service mutation'}
  $global:fixtureChanges++
  $global:fixtureAccounts[$InputObject.Name]=$Arguments.StartName
  [pscustomobject]@{ReturnValue=0}
}
$backup=Join-Path $dir 'identity-backup'
$arguments=@{ProjectRoot=$project.FullName;ServiceDirectory=$services.FullName;BackupDirectory=$backup;MutexName=('Local\\AIBJ-MigrationTest-'+[guid]::NewGuid().ToString('N'))}
$isolated=${q(isolated)}
${body}
`)
    return JSON.parse(execFileSync('pwsh.exe', ['-NoProfile', '-NonInteractive', '-File', script], {
      encoding: 'utf8', windowsHide: true, timeout: 90000,
    }).trim())
  } finally {
    assert.equal(path.dirname(dir), os.homedir())
    await rm(dir, { recursive: true, force: true })
  }
}

test('Apply cannot change identities or XML when only managed file ACLs are verified', { skip: !windows }, async () => {
  const result = await fixture(`
$errorMessage=''
try { & $isolated @arguments -Apply 6>$null } catch { $errorMessage=$_.Exception.Message }
@{
  fileVerified=$fileVerification.Verified
  changes=$global:fixtureChanges
  xmlUnchanged=@($global:fixtureAccounts.Keys|Where-Object{[IO.File]::ReadAllText((Join-Path $services.FullName "$_.xml")) -ne $before[$_]}).Count -eq 0
  backupCreated=(Test-Path -LiteralPath $backup)
  errorMessage=$errorMessage
}|ConvertTo-Json
`)
  assert.equal(result.fileVerified, true)
  assert.deepEqual({
    changes: result.changes, xmlUnchanged: result.xmlUnchanged, backupCreated: result.backupCreated,
  }, {
    changes: 0, xmlUnchanged: true, backupCreated: false,
  }, 'ACL-only preparation must not change identities, XML or create a migration backup')
  assert.match(result.errorMessage, /Apply is disabled/)
})

test('read-only audit separates verified file ACLs from blocked migration preparation', { skip: !windows }, async () => {
  const result = await fixture(`
& $isolated @arguments
`)
  assert.equal(result.HostPermissions.Verified, true)
  assert.ok(result.MigrationPreparation, 'file ACL success must include a separate migration preparation result')
  assert.equal(result.MigrationPreparation.Status, 'Blocked')
  assert.deepEqual(result.MigrationPreparation.UnverifiedPreparation, [
    'Shared cross-identity publish mutex policy',
    'Actual executable and dependency directories',
    'Actual Caddy storage configuration',
  ])
  assert.equal(result.MigrationPreparation.MaintenanceAcceptance, 'Pending')
})

test('Apply rejects before host discovery and cannot be enabled by missing paths', { skip: !windows }, () => {
  const source = `
$ErrorActionPreference='Stop'
try {
  & ${q(migration)} -Apply -ProjectRoot 'Z:\\AIBJ-absent-project' -ServiceDirectory 'Z:\\AIBJ-absent-services'
  throw 'Apply unexpectedly returned'
} catch { @{message=$_.Exception.Message}|ConvertTo-Json }
`
  const result = JSON.parse(execFileSync('pwsh.exe', ['-NoProfile', '-NonInteractive', '-Command', source], {
    encoding: 'utf8', windowsHide: true, timeout: 15000,
  }))
  assert.match(result.message, /Apply is disabled/)
  assert.match(result.message, /mutex|runtime|storage/i)
})

test('the gate preserves trusted original-identity restore with exact XML bytes', { skip: !windows }, async () => {
  const result = await fixture(`
New-AibjPrivateDirectory $backup
$originals=foreach($name in $global:fixtureAccounts.Keys){
  $bytes=[Text.Encoding]::UTF8.GetBytes($before[$name])
  @{Name=$name;CurrentAccount='LocalSystem';XmlBytes=[Convert]::ToBase64String($bytes);XmlSha256=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes))}
}
Write-AibjPrivateJson (Join-Path $backup 'service-identities.json') @{SchemaVersion=2;ProjectRoot=$project.FullName;ServiceDirectory=$services.FullName;Services=@($originals)}
foreach($name in @($global:fixtureAccounts.Keys)){
  $global:fixtureAccounts[$name]="NT SERVICE\\$name"
  [IO.File]::WriteAllText((Join-Path $services.FullName "$name.xml"),$before[$name].Replace('LocalSystem',"NT SERVICE\\$name"))
}
& $isolated @arguments -Restore 6>$null
@{changes=$global:fixtureChanges;originalAccounts=@($global:fixtureAccounts.Values|Where-Object{$_ -ne 'LocalSystem'}).Count -eq 0;exactXml=@($global:fixtureAccounts.Keys|Where-Object{[IO.File]::ReadAllText((Join-Path $services.FullName "$_.xml")) -ne $before[$_]}).Count -eq 0}|ConvertTo-Json
`)
  assert.equal(result.changes, 2)
  assert.equal(result.originalAccounts, true)
  assert.equal(result.exactXml, true)
})
