import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import process from 'node:process'
import path from 'node:path'
import test from 'node:test'

const root = path.resolve(import.meta.dirname, '..')
const windows = process.platform === 'win32'
const quote = value => `'${value.replaceAll("'", "''")}'`
const stablePwsh = ['C:\\Program Files\\PowerShell\\7\\pwsh.exe', 'C:\\ProgramData\\AIBJ\\pwsh\\pwsh.exe'].find(existsSync)

test('host permissions restrict secrets, retain the publisher, and restore the exact saved ACL', { skip: !windows }, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aibj-host-acl-'))
  try {
    const fixture = path.join(dir, 'secret.txt')
    await writeFile(fixture, 'isolated fixture; no production data')
    const script = `
$ErrorActionPreference = 'Stop'
. ${quote(path.join(root, 'scripts/windows/AIBJ-HostPermissions.ps1'))}
$file = ${quote(fixture)}
$publisher = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$before = (Get-Acl -LiteralPath $file).Sddl
$saved = Get-AibjPermissionBackup @($file)
Set-AibjRestrictedPermission -Path $file -PublisherSid $publisher -WatcherSid 'S-1-5-80-100-200-300-400-500' -CaddySid 'S-1-5-80-101-201-301-401-501' -Kind Secret
$acl = Get-Acl -LiteralPath $file
$rules = @($acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]) | ForEach-Object { @{ sid = $_.IdentityReference.Value; rights = [int]$_.FileSystemRights } })
Restore-AibjPermissions -Backup $saved -AllowedRoots @($file)
@{ protected = $acl.AreAccessRulesProtected; rules = $rules; restored = ((Get-Acl -LiteralPath $file).Sddl -eq $before); publisher = $publisher } | ConvertTo-Json -Depth 4
`
    const ps = path.join(dir, 'verify.ps1')
    await writeFile(ps, script)
    const result = JSON.parse(execFileSync('pwsh.exe', ['-NoProfile', '-File', ps], { encoding: 'utf8', windowsHide: true }))
    assert.equal(result.protected, true)
    assert.equal(result.restored, true)
    assert.ok(result.rules.some(rule => rule.sid === result.publisher && (rule.rights & 0x40000) !== 0))
    assert.ok(result.rules.some(rule => rule.sid === 'S-1-5-80-100-200-300-400-500' && (rule.rights & 1) !== 0))
    assert.ok(!result.rules.some(rule => ['S-1-1-0', 'S-1-5-11', 'S-1-5-32-545', 'S-1-5-80-101-201-301-401-501'].includes(rule.sid)))
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('runtime and source permission policies separate writable data from executable code', { skip: !windows }, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aibj-host-policy-'))
  try {
    const ps = path.join(dir, 'verify.ps1')
    await writeFile(ps, `
$ErrorActionPreference = 'Stop'
. ${quote(path.join(root, 'scripts/windows/AIBJ-HostPermissions.ps1'))}
$publisher = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$result = @{}
foreach ($kind in @('Source','Runtime','Public','ProxyData')) {
  $acl = New-AibjRestrictedAcl -Directory $false -PublisherSid $publisher -WatcherSid 'S-1-5-80-100-200-300-400-500' -CaddySid 'S-1-5-80-101-201-301-401-501' -Kind $kind
  $result[$kind] = @($acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]) | ForEach-Object { @{ sid = $_.IdentityReference.Value; rights = [int]$_.FileSystemRights } })
}
$result | ConvertTo-Json -Depth 5
`)
    const result = JSON.parse(execFileSync('pwsh.exe', ['-NoProfile', '-File', ps], { encoding: 'utf8', windowsHide: true }))
    const watcher = rules => rules.find(rule => rule.sid === 'S-1-5-80-100-200-300-400-500')
    const caddy = rules => rules.find(rule => rule.sid === 'S-1-5-80-101-201-301-401-501')
    assert.equal(watcher(result.Source).rights & 2, 0)
    assert.ok((watcher(result.Runtime).rights & 2) !== 0)
    assert.ok(!caddy(result.Source))
    assert.equal(caddy(result.Public).rights & 2, 0)
    assert.ok((caddy(result.ProxyData).rights & 2) !== 0)
    assert.ok(!watcher(result.ProxyData))
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('service preparation defaults to separate passwordless low-privilege identities', async () => {
  const source = await readFile(path.join(root, 'scripts/windows/Prepare-AIBJWinSWServices.ps1'), 'utf8')
  assert.match(source, /NT SERVICE\\AIBJ-Caddy/)
  assert.match(source, /NT SERVICE\\AIBJ-Watcher/)
  assert.match(source, /UseLocalSystem/)
  assert.doesNotMatch(source, /omit both to keep LocalSystem/)
})

test('directory inheritance is backed up before changes and restored from serialized data', { skip: !windows }, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aibj-host-tree-'))
  try {
    const tree = path.join(dir, 'tree')
    await mkdir(path.join(tree, 'child'), { recursive: true })
    await writeFile(path.join(tree, 'child', 'file.txt'), 'isolated data')
    const ps = path.join(dir, 'verify.ps1')
    await writeFile(ps, `
$ErrorActionPreference = 'Stop'
. ${quote(path.join(root, 'scripts/windows/AIBJ-HostPermissions.ps1'))}
$items = @(Get-AibjPermissionTree ${quote(tree)})
$publisher = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
Assert-AibjDaclWritable @($items.FullName)
$saved = @(Get-AibjPermissionBackup @($items.FullName)) | ConvertTo-Json | ConvertFrom-Json
foreach ($item in $items | Sort-Object { $_.FullName.Length } -Descending) {
  Set-AibjRestrictedPermission -Path $item.FullName -PublisherSid $publisher -WatcherSid 'S-1-5-80-100-200-300-400-500' -CaddySid 'S-1-5-80-101-201-301-401-501' -Kind Source
}
Restore-AibjPermissions -Backup $saved -AllowedRoots @(${quote(tree)})
$after = @(Get-AibjPermissionBackup @($items.FullName))
@{ count = $after.Count; restored = (($saved | ConvertTo-Json -Compress) -eq ($after | ConvertTo-Json -Compress)) } | ConvertTo-Json
`)
    const result = JSON.parse(execFileSync('pwsh.exe', ['-NoProfile', '-File', ps], { encoding: 'utf8', windowsHide: true }))
    assert.equal(result.count, 3)
    assert.equal(result.restored, true)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('real bundle generation writes separate virtual accounts and no passwords by default', { skip: !windows || (!stablePwsh && 'No stable PowerShell 7 executable is available') }, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'aibj-host-services-'))
  try {
    await mkdir(path.join(dir, 'scripts/windows'), { recursive: true })
    await mkdir(path.join(dir, 'deploy/caddy'), { recursive: true })
    await writeFile(path.join(dir, 'scripts/windows/Watch-AIBJActiveRelease.ps1'), '# isolated fixture')
    await writeFile(path.join(dir, 'scripts/service-log-wrapper.mjs'), '# isolated fixture')
    await writeFile(path.join(dir, 'deploy/caddy/Caddyfile'), ':18780 {}')
    await writeFile(path.join(dir, 'caddy.exe'), 'not executed')
    await writeFile(path.join(dir, 'winsw.exe'), 'not executed')
    execFileSync('pwsh.exe', ['-NoProfile', '-File', path.join(root, 'scripts/windows/Prepare-AIBJWinSWServices.ps1'),
      '-ProjectRoot', dir, '-CaddyExe', path.join(dir, 'caddy.exe'), '-WinSwExe', path.join(dir, 'winsw.exe'),
      '-PowerShellExe', stablePwsh, '-NodeExe', process.execPath, '-OutputDirectory', path.join(dir, 'services'), '-LogDirectory', path.join(dir, 'logs')],
    { encoding: 'utf8', windowsHide: true })
    const caddy = await readFile(path.join(dir, 'services/AIBJ-Caddy.xml'), 'utf8')
    const watcher = await readFile(path.join(dir, 'services/AIBJ-Watcher.xml'), 'utf8')
    assert.match(caddy, /<username>NT SERVICE\\AIBJ-Caddy<\/username>/)
    assert.match(watcher, /<username>NT SERVICE\\AIBJ-Watcher<\/username>/)
    assert.doesNotMatch(caddy + watcher, /<password>|<allowservicelogon>/)
    assert.match(watcher, /<depend>AIBJ-Caddy<\/depend>/)
  } finally { await rm(dir, { recursive: true, force: true }) }
})
