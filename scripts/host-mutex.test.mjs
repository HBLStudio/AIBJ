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
const helper = q(path.join(root, 'scripts/windows/AIBJ-HostMaintenance.ps1'))

async function fixture(body) {
  const dir = await mkdtemp(path.join(os.homedir(), 'aibj-host-mutex-test-'))
  try {
    const script = path.join(dir, 'verify.ps1')
    await writeFile(script, `
$ErrorActionPreference='Stop'
. ${helper}
$project = ${q(dir)}
${body}
`)
    return JSON.parse(execFileSync('pwsh.exe', ['-NoProfile', '-NonInteractive', '-File', script], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 90000,
    }).trim())
  } finally {
    assert.equal(path.dirname(dir), os.homedir())
    await rm(dir, { recursive: true, force: true })
  }
}

test('host mutex grants explicit publisher and watcher rights', { skip: !windows }, async () => {
  const result = await fixture(`
$name = 'Local\\AIBJ-MutexTest-' + [guid]::NewGuid().ToString('N')
$mutex = Enter-AibjHostMutex $name $project
try {
  $security = [Threading.ThreadingAclExtensions]::GetAccessControl($mutex)
  $rules = @($security.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]))
  $publisherSid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  $hash = [Security.Cryptography.SHA1]::HashData([Text.Encoding]::Unicode.GetBytes('AIBJ-WATCHER'))
  $parts = for ($index = 0; $index -lt 5; $index++) { [BitConverter]::ToUInt32($hash, 4 * $index) }
  $watcherSid = 'S-1-5-80-' + ($parts -join '-')
  $required = [int][Security.AccessControl.MutexRights]'Modify,Synchronize'
  function Get-Mask([string]$Sid) {
    $allow = 0
    $deny = 0
    foreach ($rule in $rules | Where-Object { $_.IdentityReference.Value -eq $Sid }) {
      if ($rule.AccessControlType -eq 'Allow') { $allow = $allow -bor [int]$rule.MutexRights }
      else { $deny = $deny -bor [int]$rule.MutexRights }
    }
    return [pscustomobject]@{ Allow = $allow; Deny = $deny }
  }
  $publisher = Get-Mask $publisherSid
  $watcher = Get-Mask $watcherSid
  @{
    publisher = (($publisher.Allow -band $required) -eq $required -and $publisher.Deny -eq 0)
    watcher = (($watcher.Allow -band $required) -eq $required -and $watcher.Deny -eq 0)
    broadAllow = @($rules | Where-Object {
      $_.AccessControlType -eq 'Allow' -and
      $_.IdentityReference.Value -in @('S-1-1-0', 'S-1-5-11', 'S-1-5-32-545')
    }).Count
  } | ConvertTo-Json -Compress
} finally {
  $mutex.ReleaseMutex()
  $mutex.Dispose()
}
`)
  assert.equal(result.publisher, true)
  assert.equal(result.watcher, true)
  assert.equal(result.broadAllow, 0)
})

test('host mutex rejects an existing default DACL', { skip: !windows }, async () => {
  const result = await fixture(`
$name = 'Local\\AIBJ-MutexTest-' + [guid]::NewGuid().ToString('N')
$existing = [Threading.Mutex]::new($true, $name)
try {
  $rejected = $false
  try {
    $candidate = Enter-AibjHostMutex $name $project
    if ($candidate) {
      try { $candidate.ReleaseMutex() } catch { }
      $candidate.Dispose()
    }
  } catch {
    $rejected = $true
  }
  @{ rejected = $rejected } | ConvertTo-Json -Compress
} finally {
  $existing.ReleaseMutex()
  $existing.Dispose()
}
`)
  assert.equal(result.rejected, true)
})
