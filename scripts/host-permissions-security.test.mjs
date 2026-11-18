import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import process from 'node:process'
import path from 'node:path'
import test from 'node:test'

const root = path.resolve(import.meta.dirname, '..')
const windows = process.platform === 'win32'
const q = value => `'${value.replaceAll("'", "''")}'`
const helper = q(path.join(root, 'scripts/windows/AIBJ-HostPermissions.ps1'))
const protect = q(path.join(root, 'scripts/windows/Protect-AIBJHostPermissions.ps1'))
const bootstrap = `
$ErrorActionPreference = 'Stop'
. ${helper}
$publisher = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$watcher = Get-AibjServiceSid 'AIBJ-Watcher'
$caddy = Get-AibjServiceSid 'AIBJ-Caddy'
function Private([string]$Path) {
  $acl = if ((Get-Item -LiteralPath $Path).PSIsContainer) { [Security.AccessControl.DirectorySecurity]::new() } else { [Security.AccessControl.FileSecurity]::new() }
  $acl.SetAccessRuleProtection($true,$false)
  foreach ($sid in @($publisher,'S-1-5-18','S-1-5-32-544')) {
    $flags = if ((Get-Item -LiteralPath $Path).PSIsContainer) { [Security.AccessControl.InheritanceFlags]'ContainerInherit,ObjectInherit' } else { [Security.AccessControl.InheritanceFlags]::None }
    [void]$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new($sid),'FullControl',$flags,'None','Allow'))
  }
  if ((Get-Item -LiteralPath $Path).PSIsContainer) { [IO.FileSystemAclExtensions]::SetAccessControl([IO.DirectoryInfo]::new($Path),$acl) }
  else { [IO.FileSystemAclExtensions]::SetAccessControl([IO.FileInfo]::new($Path),$acl) }
}
function BroadWrite([string]$Path) {
  $acl = Get-Acl -LiteralPath $Path
  [void]$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new('S-1-5-11'),'Modify','Allow'))
  if ((Get-Item -LiteralPath $Path).PSIsContainer) { [IO.FileSystemAclExtensions]::SetAccessControl([IO.DirectoryInfo]::new($Path),$acl) }
  else { [IO.FileSystemAclExtensions]::SetAccessControl([IO.FileInfo]::new($Path),$acl) }
}
`

async function fixture(body) {
  const dir = await mkdtemp(path.join(os.homedir(), 'aibj-host-security-test-'))
  try {
    const script = path.join(dir, 'verify.ps1')
    await writeFile(script, bootstrap + `\n$dir = ${q(dir)}\nPrivate $dir\n` + body)
    return execFileSync('pwsh.exe', ['-NoProfile', '-File', script], { encoding: 'utf8', windowsHide: true, timeout: 90000 }).trim()
  } finally {
    // Each generated absolute directory is directly beneath the user's home.
    assert.equal(path.dirname(dir), os.homedir())
    await rm(dir, { recursive: true, force: true })
  }
}

test('an intermediate junction cannot redirect an ACL operation outside the approved tree', { skip: !windows }, async () => {
  const result = JSON.parse(await fixture(`
$outside = New-Item -ItemType Directory -Path (Join-Path $dir 'outside')
$inside = New-Item -ItemType Directory -Path (Join-Path $dir 'inside')
Set-Content -LiteralPath (Join-Path $outside.FullName 'file.txt') -Value 'unchanged'
New-Item -ItemType Junction -Path (Join-Path $inside.FullName 'jump') -Target $outside.FullName | Out-Null
$before = (Get-Acl -LiteralPath (Join-Path $outside.FullName 'file.txt')).Sddl
$rejected = $false
try { Set-AibjRestrictedPermission -Path (Join-Path $inside.FullName 'jump/file.txt') -PublisherSid $publisher -WatcherSid $watcher -CaddySid $caddy } catch { $rejected = $true }
@{ rejected = $rejected; unchanged = ((Get-Acl -LiteralPath (Join-Path $outside.FullName 'file.txt')).Sddl -eq $before) } | ConvertTo-Json
`))
  assert.equal(result.rejected, true)
  assert.equal(result.unchanged, true)
})

test('restore rejects an out of scope entry before changing any earlier entry', { skip: !windows }, async () => {
  const result = JSON.parse(await fixture(`
$inside = New-Item -ItemType Directory -Path (Join-Path $dir 'inside')
$first = Join-Path $inside.FullName 'first.txt'; $outside = Join-Path $dir 'outside.txt'
Set-Content $first 'first'; Set-Content $outside 'outside'
$saved = @(Get-AibjPermissionBackup @($first,$outside))
Set-AibjRestrictedPermission -Path $first -PublisherSid $publisher -WatcherSid $watcher -CaddySid $caddy
$before = (Get-Acl -LiteralPath $first).Sddl
$rejected = $false
try { Restore-AibjPermissions -Backup $saved -AllowedRoots @($inside.FullName) } catch { $rejected = $true }
@{ rejected = $rejected; unchanged = ((Get-Acl -LiteralPath $first).Sddl -eq $before) } | ConvertTo-Json
`))
  assert.equal(result.rejected, true)
  assert.equal(result.unchanged, true)
})

test('restore validates every descriptor before changing any ACL', { skip: !windows }, async () => {
  const result = JSON.parse(await fixture(`
$first = Join-Path $dir 'first.txt'; $last = Join-Path $dir 'last.txt'
Set-Content $first 'first'; Set-Content $last 'last'
BroadWrite $first
$saved = @(Get-AibjPermissionBackup @($first,$last))
Set-AibjRestrictedPermission -Path $first -PublisherSid $publisher -WatcherSid $watcher -CaddySid $caddy
$before = (Get-Acl -LiteralPath $first).Sddl
$saved[1].Sddl = 'invalid'
$rejected = $false
try { Restore-AibjPermissions -Backup $saved -AllowedRoots @($dir) } catch { $rejected = $true }
@{ rejected = $rejected; unchanged = ((Get-Acl -LiteralPath $first).Sddl -eq $before) } | ConvertTo-Json
`))
  assert.equal(result.rejected, true)
  assert.equal(result.unchanged, true)
})

test('new release descendants do not inherit executable write permission', { skip: !windows }, async () => {
  const result = JSON.parse(await fixture(`
$releases = New-Item -ItemType Directory -Path (Join-Path $dir 'releases')
Set-AibjRestrictedPermission -Path $releases.FullName -PublisherSid $publisher -WatcherSid $watcher -CaddySid $caddy -Kind ReleaseRoot
$version = New-Item -ItemType Directory -Path (Join-Path $releases.FullName 'next')
$file = Join-Path $version.FullName 'program.js'; Set-Content $file 'isolated fixture'
$writes = @((Get-Acl $file).GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]) | Where-Object { $_.IdentityReference.Value -eq $watcher -and ([int]$_.FileSystemRights -band 2) })
@{ writable = ($writes.Count -gt 0) } | ConvertTo-Json
`))
  assert.equal(result.writable, false)
})

test('the audit reports the physical root broad write rather than only its children', { skip: !windows }, async () => {
  const result = JSON.parse(await fixture(`
$project = New-Item -ItemType Directory -Path (Join-Path $dir 'project')
Private $project.FullName; BroadWrite $project.FullName
$absent = Join-Path $dir 'absent'
& ${protect} -ProjectRoot $project.FullName -ServiceDirectory $absent -CaddyDirectory $absent -WinSwDirectory $absent -LogDirectory $absent -ProxyDataDirectory $absent
`))
  assert.ok(result.Findings.some(item => item.Kind === 'Root' && item.BroadAccess.length > 0))
})

test('a private restore refuses a writable source and leaves the secret protected', { skip: !windows }, async () => {
  const output = await fixture(`
$project = New-Item -ItemType Directory -Path (Join-Path $dir 'project')
$file = Join-Path $project.FullName '.env'; Set-Content $file 'isolated fixture'
$saved = @(Get-AibjPermissionBackup @($file))
$backup = Join-Path $dir 'backup.json'
@{ SchemaVersion=1; ProjectRoot=$project.FullName; Entries=$saved } | ConvertTo-Json -Depth 6 | Set-Content $backup
BroadWrite $backup
Set-AibjRestrictedPermission -Path $file -PublisherSid $publisher -WatcherSid $watcher -CaddySid $caddy -Kind Secret
try { & ${protect} -Restore -SecretsOnly -ProjectRoot $project.FullName -BackupPath $backup } catch { Write-Output ('REJECTED: '+$_.Exception.Message) }
`)
  assert.match(output, /REJECTED:.*(private|trusted|writ|backup)/i)
})

test('full Apply rejects a live API after the maintenance marker was written', { skip: !windows }, async () => {
  const output = await fixture(`
$project = New-Item -ItemType Directory -Path (Join-Path $dir 'project')
Private $project.FullName
New-Item -ItemType Directory -Path (Join-Path $project.FullName 'deploy') | Out-Null
@{ enteredBy='Enter-AIBJMaintenance.ps1' } | ConvertTo-Json | Set-Content (Join-Path $project.FullName 'deploy/maintenance.json')
@{ apiPid=$PID;workerPid=0 } | ConvertTo-Json | Set-Content (Join-Path $project.FullName 'deploy/state.json')
function Get-Service { [pscustomobject]@{Status='Stopped'} }
$absent=Join-Path $dir 'absent'
try {
  & ${protect} -Apply -ProjectRoot $project.FullName -BackupPath (Join-Path $dir 'backup.json') -MutexName ('Local\\AIBJ-HostTest-'+[guid]::NewGuid().ToString('N')) -ServiceDirectory $absent -CaddyDirectory $absent -WinSwDirectory $absent -LogDirectory $absent -ProxyDataDirectory $absent
} catch { Write-Output ('REJECTED: '+$_.Exception.Message) }
`)
  assert.match(output, /REJECTED:.*(process|API|drain)/i)
})

test('full Restore rejects a running service before restoring ACLs', { skip: !windows }, async () => {
  const output = await fixture(`
$project = New-Item -ItemType Directory -Path (Join-Path $dir 'project'); Private $project.FullName
$file=Join-Path $project.FullName 'package.json'; Set-Content $file '{}'
$saved=@(Get-AibjPermissionBackup @($file))
$backup=Join-Path $dir 'backup.json'
@{SchemaVersion=1;ProjectRoot=$project.FullName;Entries=$saved} | ConvertTo-Json -Depth 6 | Set-Content $backup
Private $backup
function Get-Service { [pscustomobject]@{Status='Running'} }
try { & ${protect} -Restore -ProjectRoot $project.FullName -BackupPath $backup -MutexName ('Local\\AIBJ-HostTest-'+[guid]::NewGuid().ToString('N')) } catch { Write-Output ('REJECTED: '+$_.Exception.Message) }
`)
  assert.match(output, /REJECTED:.*(maintenance|stopped|running)/i)
})

test('strict candidate protects code and web while permitting atomic control writes', { skip: !windows }, async () => {
  const result = JSON.parse(await fixture(`
$project=New-Item -ItemType Directory -Path (Join-Path $dir 'project'); Private $project.FullName
New-Item -ItemType Directory -Path (Join-Path $project.FullName 'deploy') | Out-Null
$release=New-Item -ItemType Directory -Path (Join-Path $project.FullName 'releases/.candidate')
New-Item -ItemType Directory -Path (Join-Path $release.FullName 'dist'),(Join-Path $release.FullName 'web') | Out-Null
Set-Content (Join-Path $release.FullName 'dist/app.js') 'fixture'
Set-Content (Join-Path $release.FullName 'web/index.html') 'fixture'
$policy=Join-Path $project.FullName '.aibj-host-permissions.json'
@{SchemaVersion=1;Enabled=$true;ProjectRoot=$project.FullName;PublisherSid=$publisher;WatcherSid=$watcher;CaddySid=$caddy;ExternalRoots=@()} | ConvertTo-Json | Set-Content $policy
Private $policy
$answer=Invoke-AibjCandidatePermissions -ProjectRoot $project.FullName -ReleaseDirectory $release.FullName
$codeRules=@((Get-Acl (Join-Path $release.FullName 'dist/app.js')).GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]))
$webRules=@((Get-Acl (Join-Path $release.FullName 'web/index.html')).GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]))
$controlRules=@((Get-Acl $answer.ControlDirectory).GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]))
$temporary=Join-Path $answer.ControlDirectory 'worker.ready.123.tmp'; Set-Content $temporary '123'; Move-Item $temporary (Join-Path $answer.ControlDirectory 'worker.ready')
@{enabled=$answer.Enabled; codeWritable=@($codeRules|Where-Object{$_.IdentityReference.Value -eq $watcher -and ([int]$_.FileSystemRights -band 2)}).Count; webReadable=@($webRules|Where-Object{$_.IdentityReference.Value -eq $caddy -and ([int]$_.FileSystemRights -band 1)}).Count; controlWritable=@($controlRules|Where-Object{$_.IdentityReference.Value -eq $watcher -and ([int]$_.FileSystemRights -band 2)}).Count; atomic=(Test-Path (Join-Path $answer.ControlDirectory 'worker.ready'))} | ConvertTo-Json
`))
  assert.equal(result.enabled, true)
  assert.equal(result.codeWritable, 0)
  assert.equal(result.webReadable, 1)
  assert.equal(result.controlWritable, 1)
  assert.equal(result.atomic, true)
})

test('an unconfigured host skips candidate ACL changes', { skip: !windows }, async () => {
  const result = JSON.parse(await fixture(`
$project=New-Item -ItemType Directory -Path (Join-Path $dir 'project')
$release=New-Item -ItemType Directory -Path (Join-Path $project.FullName 'releases/candidate')
$before=(Get-Acl $release.FullName).Sddl
$answer=Invoke-AibjCandidatePermissions -ProjectRoot $project.FullName -ReleaseDirectory $release.FullName
@{enabled=$answer.Enabled;unchanged=((Get-Acl $release.FullName).Sddl -eq $before);controlCreated=(Test-Path (Join-Path $release.FullName '.control'))} | ConvertTo-Json
`))
  assert.equal(result.enabled, false)
  assert.equal(result.unchanged, true)
  assert.equal(result.controlCreated, false)
})

test('migration verification rejects an unsampled script and deny entries', { skip: !windows }, async () => {
  const result = JSON.parse(await fixture(`
$project=New-Item -ItemType Directory -Path (Join-Path $dir 'project'); Private $project.FullName
$scripts=New-Item -ItemType Directory -Path (Join-Path $project.FullName 'scripts')
$file=Join-Path $scripts.FullName 'unsampled.ps1'; Set-Content $file '# fixture'
Set-AibjRestrictedPermission -Path $scripts.FullName -PublisherSid $publisher -WatcherSid $watcher -CaddySid $caddy
Set-AibjRestrictedPermission -Path $file -PublisherSid $publisher -WatcherSid $watcher -CaddySid $caddy
$policy=@{ProjectRoot=$project.FullName;PublisherSid=$publisher;WatcherSid=$watcher;CaddySid=$caddy;ExternalRoots=@()}
$passed=Assert-AibjHostPolicy -Policy $policy
BroadWrite $file
$broadRejected=$false;try {Assert-AibjHostPolicy -Policy $policy|Out-Null}catch{$broadRejected=$true}
Set-AibjRestrictedPermission -Path $file -PublisherSid $publisher -WatcherSid $watcher -CaddySid $caddy
$acl=Get-Acl $file
[void]$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new($watcher),'Read','Deny'))
[IO.FileSystemAclExtensions]::SetAccessControl([IO.FileInfo]::new($file),$acl)
$denyRejected=$false;try {Assert-AibjHostPolicy -Policy $policy|Out-Null}catch{$denyRejected=$true}
@{verified=$passed.Verified;broadRejected=$broadRejected;denyRejected=$denyRejected}|ConvertTo-Json
`))
  assert.equal(result.verified, true)
  assert.equal(result.broadRejected, true)
  assert.equal(result.denyRejected, true)
})

test('private full Apply and Restore round trip inheritance and strict enablement', { skip: !windows }, async () => {
  const result = JSON.parse((await fixture(`
$project=New-Item -ItemType Directory -Path (Join-Path $dir 'project'); Private $project.FullName
New-Item -ItemType Directory -Path (Join-Path $project.FullName 'deploy') | Out-Null
@{enteredBy='Enter-AIBJMaintenance.ps1'}|ConvertTo-Json|Set-Content (Join-Path $project.FullName 'deploy/maintenance.json')
@{apiPid=0;workerPid=0}|ConvertTo-Json|Set-Content (Join-Path $project.FullName 'deploy/state.json')
$secret=Join-Path $project.FullName '.env';Set-Content $secret 'fixture';BroadWrite $secret
$before=(Get-Acl $secret).Sddl
$backup=Join-Path $dir 'backup.json';$absent=Join-Path $dir 'absent'
$mutex='Local\\AIBJ-HostTest-'+[guid]::NewGuid().ToString('N')
function Get-Service { [pscustomobject]@{Status='Stopped'} }
& ${protect} -Apply -ProjectRoot $project.FullName -BackupPath $backup -MutexName $mutex -ServiceDirectory $absent -CaddyDirectory $absent -WinSwDirectory $absent -LogDirectory $absent -ProxyDataDirectory $absent 6>$null
$enabled=(Read-AibjHostPolicy $project.FullName).Enabled
& ${protect} -Restore -ProjectRoot $project.FullName -BackupPath $backup -MutexName $mutex -ServiceDirectory $absent -CaddyDirectory $absent -WinSwDirectory $absent -LogDirectory $absent -ProxyDataDirectory $absent 6>$null
@{enabled=$enabled;restored=((Get-Acl $secret).Sddl -eq $before);policyRemoved=(-not(Test-Path (Join-Path $project.FullName '.aibj-host-permissions.json')));backupRetained=(Test-Path $backup)}|ConvertTo-Json
`)).trim())
  assert.equal(result.enabled, true)
  assert.equal(result.restored, true)
  assert.equal(result.policyRemoved, true)
  assert.equal(result.backupRetained, true)
})

test('logical project alias is accepted but links below its candidate are rejected', { skip: !windows }, async () => {
  const result = JSON.parse(await fixture(`
$project=New-Item -ItemType Directory -Path (Join-Path $dir 'project');Private $project.FullName
$release=New-Item -ItemType Directory -Path (Join-Path $project.FullName 'releases/.candidate')
$alias=Join-Path $dir 'alias';New-Item -ItemType Junction -Path $alias -Target $project.FullName|Out-Null
$policy=@{SchemaVersion=1;Enabled=$true;ProjectRoot=$project.FullName;PublisherSid=$publisher;WatcherSid=$watcher;CaddySid=$caddy;ExternalRoots=@()}
Write-AibjHostPolicy $policy
$success=Invoke-AibjCandidatePermissions -ProjectRoot $alias -ReleaseDirectory (Join-Path $alias 'releases/.candidate')
$outside=New-Item -ItemType Directory -Path (Join-Path $dir 'outside')
New-Item -ItemType Junction -Path (Join-Path $release.FullName 'jump') -Target $outside.FullName|Out-Null
$rejected=$false;try{Invoke-AibjCandidatePermissions -ProjectRoot $alias -ReleaseDirectory (Join-Path $alias 'releases/.candidate')|Out-Null}catch{$rejected=$true}
@{enabled=$success.Enabled;rejected=$rejected}|ConvertTo-Json
`))
  assert.equal(result.enabled, true)
  assert.equal(result.rejected, true)
})

test('an unsafe or corrupt strict marker never downgrades to skipping protection', { skip: !windows }, async () => {
  const result = JSON.parse(await fixture(`
$project=New-Item -ItemType Directory -Path (Join-Path $dir 'project');Private $project.FullName
$release=New-Item -ItemType Directory -Path (Join-Path $project.FullName 'releases/.candidate')
$policy=Join-Path $project.FullName '.aibj-host-permissions.json';Set-Content $policy '{invalid';Private $policy
$corrupt=$false;try{Invoke-AibjCandidatePermissions $project.FullName $release.FullName|Out-Null}catch{$corrupt=$true}
@{SchemaVersion=1;Enabled=$true;ProjectRoot=$project.FullName;PublisherSid=$publisher;WatcherSid=$watcher;CaddySid=$caddy;ExternalRoots=@()}|ConvertTo-Json|Set-Content $policy
BroadWrite $policy
$unsafe=$false;try{Invoke-AibjCandidatePermissions $project.FullName $release.FullName|Out-Null}catch{$unsafe=$true}
@{corrupt=$corrupt;unsafe=$unsafe}|ConvertTo-Json
`))
  assert.equal(result.corrupt, true)
  assert.equal(result.unsafe, true)
})

test('maintenance rejects stop-pending services and malformed process state', { skip: !windows }, async () => {
  const result = JSON.parse(await fixture(`
$project=New-Item -ItemType Directory -Path (Join-Path $dir 'project')
New-Item -ItemType Directory -Path (Join-Path $project.FullName 'deploy')|Out-Null
@{enteredBy='Enter-AIBJMaintenance.ps1'}|ConvertTo-Json|Set-Content (Join-Path $project.FullName 'deploy/maintenance.json')
@{apiPid=0;workerPid=0}|ConvertTo-Json|Set-Content (Join-Path $project.FullName 'deploy/state.json')
function Get-Service{[pscustomobject]@{Status='StopPending'}}
$pending=$false;try{Assert-AibjHostMaintenance $project.FullName}catch{$pending=$true}
function Get-Service{[pscustomobject]@{Status='Stopped'}}
@{apiPid=0}|ConvertTo-Json|Set-Content (Join-Path $project.FullName 'deploy/state.json')
$malformed=$false;try{Assert-AibjHostMaintenance $project.FullName}catch{$malformed=$true}
@{pending=$pending;malformed=$malformed}|ConvertTo-Json
`))
  assert.equal(result.pending, true)
  assert.equal(result.malformed, true)
})

test('a shared maintenance mutex excludes concurrent permission work', { skip: !windows }, async () => {
  const result = JSON.parse(await fixture(`
$name='Local\\AIBJ-HostTest-'+[guid]::NewGuid().ToString('N')
$mutex=Enter-AibjHostMutex $name
try{
  $job=Start-ThreadJob -ArgumentList $name,${helper} -ScriptBlock {
    param($name,$helper); . $helper
    try{$other=Enter-AibjHostMutex $name;$other.ReleaseMutex();$other.Dispose();$false}catch{$true}
  }
  $blocked=Receive-Job -Job $job -Wait -AutoRemoveJob
}finally{$mutex.ReleaseMutex();$mutex.Dispose()}
@{blocked=$blocked}|ConvertTo-Json
`))
  assert.equal(result.blocked, true)
})

test('candidate failure restores every original ACL before rejecting startup', { skip: !windows }, async () => {
  const result = JSON.parse(await fixture(`
$project=New-Item -ItemType Directory -Path (Join-Path $dir 'project');Private $project.FullName
$release=New-Item -ItemType Directory -Path (Join-Path $project.FullName 'releases/.candidate')
New-Item -ItemType Directory -Path (Join-Path $release.FullName 'web')|Out-Null
$file=Join-Path $release.FullName 'web/index.html';Set-Content $file 'fixture'
Write-AibjHostPolicy @{SchemaVersion=1;Enabled=$true;ProjectRoot=$project.FullName;PublisherSid=$publisher;WatcherSid=$watcher;CaddySid=$caddy;ExternalRoots=@()}
$before=(Get-Acl $file).Sddl
$original=(Get-Command Set-AibjRestrictedPermission).ScriptBlock
function Set-AibjRestrictedPermission {
  param($Path,$PublisherSid,$WatcherSid,$CaddySid,$Kind)
  if($Path -eq $release.FullName){throw 'injected final directory ACL failure'}
  & $original -Path $Path -PublisherSid $PublisherSid -WatcherSid $WatcherSid -CaddySid $CaddySid -Kind $Kind
}
$rejected=$false;try{Invoke-AibjCandidatePermissions $project.FullName $release.FullName|Out-Null}catch{$rejected=$true}
@{rejected=$rejected;restored=((Get-Acl $file).Sddl -eq $before)}|ConvertTo-Json
`))
  assert.equal(result.rejected, true)
  assert.equal(result.restored, true)
})

test('active releases cannot be reclassified as candidates', { skip: !windows }, async () => {
  const result = JSON.parse(await fixture(`
$project=New-Item -ItemType Directory -Path (Join-Path $dir 'project');Private $project.FullName
$release=New-Item -ItemType Directory -Path (Join-Path $project.FullName 'releases/active')
New-Item -ItemType Directory -Path (Join-Path $project.FullName 'deploy')|Out-Null
@{releaseDir=$release.FullName}|ConvertTo-Json|Set-Content (Join-Path $project.FullName 'deploy/state.json')
Write-AibjHostPolicy @{SchemaVersion=1;Enabled=$true;ProjectRoot=$project.FullName;PublisherSid=$publisher;WatcherSid=$watcher;CaddySid=$caddy;ExternalRoots=@()}
$before=(Get-Acl $release.FullName).Sddl
$rejected=$false;try{Invoke-AibjCandidatePermissions $project.FullName $release.FullName|Out-Null}catch{$rejected=$true}
@{rejected=$rejected;unchanged=((Get-Acl $release.FullName).Sddl -eq $before);control=(-not(Test-Path (Join-Path $release.FullName '.control')))}|ConvertTo-Json
`))
  assert.equal(result.rejected, true)
  assert.equal(result.unchanged, true)
  assert.equal(result.control, true)
})

test('workspace source links are scoped while runtime and external targets are refused', { skip: !windows }, async () => {
  const result = JSON.parse(await fixture(`
$WarningPreference='SilentlyContinue'
$project=New-Item -ItemType Directory -Path (Join-Path $dir 'project');Private $project.FullName
New-Item -ItemType Directory -Path (Join-Path $project.FullName 'api'),(Join-Path $project.FullName 'node_modules'),(Join-Path $project.FullName 'data')|Out-Null
New-Item -ItemType Junction -Path (Join-Path $project.FullName 'node_modules/package') -Target (Join-Path $project.FullName 'api')|Out-Null
$sourceAllowed=@(Get-AibjHostTargets $project.FullName).Count -ge 4
New-Item -ItemType Junction -Path (Join-Path $project.FullName 'node_modules/runtime') -Target (Join-Path $project.FullName 'data')|Out-Null
$runtimeRejected=$false;try{Get-AibjHostTargets $project.FullName|Out-Null}catch{$runtimeRejected=$true}
@{sourceAllowed=$sourceAllowed;runtimeRejected=$runtimeRejected}|ConvertTo-Json
`))
  assert.equal(result.sourceAllowed, true)
  assert.equal(result.runtimeRejected, true)
})

test('service SID generation works before service installation', { skip: !windows }, async () => {
  assert.equal(await fixture("Get-AibjServiceSid 'TrustedInstaller'"),
    'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464')
})

test('inherit-only broad permissions cannot seed new policy files or private backups', { skip: !windows }, async () => {
  const result = JSON.parse(await fixture(`
$project=New-Item -ItemType Directory -Path (Join-Path $dir 'project');Private $project.FullName
$acl=Get-Acl $project.FullName
[void]$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new('S-1-5-11'),'Modify','ContainerInherit,ObjectInherit','InheritOnly','Allow'))
[IO.FileSystemAclExtensions]::SetAccessControl([IO.DirectoryInfo]::new($project.FullName),$acl)
$rootRejected=$false;try{Assert-AibjProjectBoundary $project.FullName $publisher}catch{$rootRejected=$true}
$backup=Join-Path $project.FullName 'backup.json'
$backupRejected=$false;try{Write-AibjPrivateJson $backup @{fixture='private'}}catch{$backupRejected=$true}
@{rootRejected=$rootRejected;backupRejected=$backupRejected;notWritten=(-not(Test-Path $backup))}|ConvertTo-Json
`))
  assert.equal(result.rootRejected, true)
  assert.equal(result.backupRejected, true)
  assert.equal(result.notWritten, true)
})

test('new runtime files with equivalent inherited rights remain verifiable', { skip: !windows }, async () => {
  const result = JSON.parse(await fixture(`
$project=New-Item -ItemType Directory -Path (Join-Path $dir 'project');Private $project.FullName
$data=New-Item -ItemType Directory -Path (Join-Path $project.FullName 'data')
Set-AibjRestrictedPermission $data.FullName $publisher $watcher $caddy Runtime
$file=Join-Path $data.FullName 'new-runtime-file.txt';Set-Content $file 'fixture'
$verified=Assert-AibjHostPolicy @{ProjectRoot=$project.FullName;PublisherSid=$publisher;WatcherSid=$watcher;CaddySid=$caddy;ExternalRoots=@()}
@{verified=$verified.Verified;inherited=(-not(Get-Acl $file).AreAccessRulesProtected)}|ConvertTo-Json
`))
  assert.equal(result.verified, true)
  assert.equal(result.inherited, true)
})
