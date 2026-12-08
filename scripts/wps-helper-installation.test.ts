import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { cp, mkdtemp, readFile, readdir, writeFile, mkdir, access, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import test from 'node:test'

const exec = promisify(execFile)
const windows = process.platform === 'win32'
const official = 'https://mongo.u622068.nyat.app:19092'
const scripts = path.resolve('scripts/windows/wps-helper')
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

async function fixture(version = '1.1.0') {
  const sandbox = await mkdtemp(path.join(os.tmpdir(), 'aibj-wps-setup-'))
  const source = path.join(sandbox, 'package')
  const installed = path.join(sandbox, '用户 安装目录')
  const registry = path.join(sandbox, 'isolated-registry.json')
  await mkdir(source)
  await cp(scripts, source, { recursive: true })
  for (const name of await readdir(source)) {
    if (name.endsWith('.ps1')) {
      const raw = await readFile(path.join(source, name), 'utf8')
      await writeFile(path.join(source, name), '\uFEFF' + raw.replace(/^\uFEFF/, ''))
    }
  }
  await writeFile(path.join(source, 'helper.mjs'), '// isolated fixture, never executed')
  await writeFile(path.join(source, 'node.exe'), 'isolated fixture, never executed')
  const files = []
  for (const name of await readdir(source)) {
    const bytes = await readFile(path.join(source, name))
    files.push({ path: name, sha256: sha(bytes), size: bytes.length })
  }
  await writeFile(path.join(source, 'manifest.json'), JSON.stringify({ version, files }))
  return { sandbox, source, installed, registry }
}
type Fixture = Awaited<ReturnType<typeof fixture>>
async function run(script: string, args: string[] = []) {
  return exec('pwsh.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, ...args], { timeout: 180_000 })
}
function install(f: Fixture, args: string[] = []) {
  return run(path.join(f.source, 'Install-AIBJWpsImageHelper.ps1'), [
    '-InstallDirectory', f.installed, '-NoLaunch', '-NoShortcut',
    '-TestMode', '-TestRegistryFile', f.registry, '-NonInteractive', ...args,
  ])
}
const json = async (file: string) => JSON.parse(await readFile(file, 'utf8'))
const settings = (f: Fixture) => path.join(f.installed, 'settings.json')

test('real Windows registry tolerates absent startup value and preserves unrelated entries', { skip: !windows }, async () => {
  const f = await fixture()
  const probe = path.join(f.sandbox, 'registry-probe.ps1')
  const common = path.join(f.source, 'WpsImageHelper.Common.ps1').replaceAll("'", "''")
  await writeFile(probe, `\uFEFF
$ErrorActionPreference = 'Stop'
. '${common}'
$script:HelperRunKey = 'HKCU:\\Software\\AIBJ-Installer-Test-' + [guid]::NewGuid().ToString('N')
$context = @{ TestMode = $false }
try {
  if ($null -ne (Get-HelperStartupValue $context)) { throw 'missing key must be empty' }
  New-Item -Path $script:HelperRunKey | Out-Null
  New-ItemProperty -LiteralPath $script:HelperRunKey -Name 'OtherApp' -Value 'keep' | Out-Null
  if ($null -ne (Get-HelperStartupValue $context)) { throw 'missing value must be empty' }
  Set-HelperStartupValue $context $null
  Set-HelperStartupValue $context 'test-launcher'
  if ((Get-HelperStartupValue $context) -ne 'test-launcher') { throw 'write failed' }
  Set-HelperStartupValue $context $null
  Set-HelperStartupValue $context $null
  if ((Get-ItemPropertyValue -LiteralPath $script:HelperRunKey -Name 'OtherApp') -ne 'keep') { throw 'unrelated value changed' }
  'registry passed'
} finally { if (Test-Path -LiteralPath $script:HelperRunKey) { Remove-Item -LiteralPath $script:HelperRunKey } }
`)
  for (const host of ['powershell.exe', 'pwsh.exe']) {
    const result = await exec(host, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', probe], { timeout: 30_000 })
    assert.match(result.stdout, /registry passed/)
  }
})

test('denied task registration uses the current-user startup entry, launches silently and cleans up', { skip: !windows }, async () => {
  const f = await fixture()
  const probe = path.join(f.sandbox, 'startup-fallback.ps1')
  const root = f.source.replaceAll("'", "''")
  await writeFile(path.join(f.source, 'Tray-AIBJWpsImageHelper.ps1'), `
param([switch]$OpenManagement, [switch]$Background, [switch]$Installed)
if ($OpenManagement) { exit 7 }
[IO.File]::WriteAllText((Join-Path $PSScriptRoot 'startup-probe.txt'), 'started silently')
`)
  await writeFile(probe, `\uFEFF
$ErrorActionPreference = 'Stop'
$root = '${root}'
. (Join-Path $root 'WpsImageHelper.Common.ps1')
Import-Module ScheduledTasks
$script:HelperRunKey = 'HKCU:\\Software\\AIBJ-Installer-Test-' + [guid]::NewGuid().ToString('N')
$script:taskName = 'AIBJ-Installer-Test-' + [guid]::NewGuid().ToString('N')
function Get-HelperScheduledTaskName { return $script:taskName }
function Register-ScheduledTask {
  $failure = [System.Management.Automation.ErrorRecord]::new(
    [UnauthorizedAccessException]::new('Access is denied.'), $script:registrationError,
    [System.Management.Automation.ErrorCategory]::PermissionDenied, $script:taskName)
  throw $failure
}
$context = @{ Root = $root; TestMode = $false }
try {
  New-Item -Path $script:HelperRunKey | Out-Null
  New-ItemProperty -LiteralPath $script:HelperRunKey -Name 'OtherApp' -Value 'keep' | Out-Null
  $script:registrationError = 'UnrelatedRegistrationFailure'
  try { $null = Sync-HelperStartup $context $true; throw 'unexpected fallback' }
  catch { if ($_.FullyQualifiedErrorId -notlike 'UnrelatedRegistrationFailure*') { throw } }
  if (Get-HelperStartupValue $context) { throw 'unrelated error created a startup entry' }

  $script:registrationError = 'HRESULT 0x80070005,Register-ScheduledTask'
  $mode = Sync-HelperStartup $context $true
  if ($mode -ne 'CurrentUser') { throw 'fallback was not selected' }
  $command = Get-HelperStartupValue $context
  if (-not $command.EndsWith(' -Background') -or (Get-HelperScheduledTaskValue $context)) { throw 'unexpected startup state' }
  if ((Sync-HelperStartup $context $true) -ne 'CurrentUser' -or (Get-HelperStartupValue $context) -ne $command) { throw 'fallback update not idempotent' }
  Start-HelperBackground $context $mode
  $marker = Join-Path $root 'startup-probe.txt'
  $deadline = [datetime]::UtcNow.AddSeconds(12)
  while (-not (Test-Path -LiteralPath $marker) -and [datetime]::UtcNow -lt $deadline) { Start-Sleep -Milliseconds 250 }
  if ((Get-Content -LiteralPath $marker -Raw) -ne 'started silently') { throw 'expected silent launch' }
  Sync-HelperStartup $context $false
  if (Get-HelperStartupValue $context) { throw 'fallback startup entry was not removed' }
  if ((Get-ItemPropertyValue -LiteralPath $script:HelperRunKey -Name 'OtherApp') -ne 'keep') { throw 'unrelated value changed' }
  'fallback passed'
} finally {
  if (Test-Path -LiteralPath $script:HelperRunKey) { Remove-Item -LiteralPath $script:HelperRunKey }
  if (Get-ScheduledTask -TaskName $script:taskName -ErrorAction SilentlyContinue) { Unregister-ScheduledTask -TaskName $script:taskName -Confirm:$false }
}
`)
  const result = await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', probe], { timeout: 45_000 })
  assert.match(result.stdout, /fallback passed/)
})

test('cancel creates no installation, settings, registry or menu', { skip: !windows }, async () => {
  const f = await fixture()
  const result = await install(f, ['-StartupChoice', 'Enabled', '-TrustOfficialSite'])
  assert.match(result.stdout, /已取消/)
  await assert.rejects(access(f.installed))
  await assert.rejects(access(f.registry))
})

test('watcher accepts the background switch used by the tray and scheduled startup', { skip: !windows }, async () => {
  const sandbox = await mkdtemp(path.join(os.tmpdir(), 'aibj-wps-watch-'))
  await assert.rejects(
    exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
      path.join(scripts, 'Watch-AIBJWpsImageHelper.ps1'), '-Background', '-InstallRoot', sandbox,
      '-MutexName', 'Local\\AIBJ-WpsImageHelper-Test-' + randomUUID(), '-Port', '18794'], { timeout: 30_000 }),
    (error: { stderr?: string }) => {
      assert.doesNotMatch(error.stderr ?? '', /parameter cannot be found/i)
      assert.match(error.stderr ?? '', /安装标记/)
      return true
    },
  )
})

test('quick install needs no confirmation and trusts the official site on first install', { skip: !windows }, async () => {
  const f = await fixture()
  await install(f, ['-QuickInstall'])
  assert.deepEqual(await json(settings(f)), { version: 1, trustedOrigins: [official], startAtLogin: true })
  assert.ok((await json(f.registry)).AIBJWpsImageHelperTask)
})

test('install path requests a normal helper shutdown without opening the management page', { skip: !windows }, async () => {
  const f = await fixture()
  await mkdir(f.installed)
  const probe = path.join(f.sandbox, 'stop-probe.ps1')
  const common = path.join(f.source, 'WpsImageHelper.Common.ps1').replaceAll("'", "''")
  await writeFile(probe, `\uFEFF
$ErrorActionPreference = 'Stop'
. '${common}'
$global:healthCalls = 0
$global:quitPosted = $false
function Get-HelperHealth {
  $global:healthCalls++
  if ($global:healthCalls -le 2) { return [pscustomobject]@{ app = 'aibj-wps-images'; version = '1.2.2' } }
  return $null
}
function Test-HelperSupervisorRunning { return $false }
function Test-HelperTrayRunning { return $false }
function Invoke-WebRequest {
  param($Uri, $Method, $Headers, $ContentType, $Body, [switch]$UseBasicParsing, $TimeoutSec)
  if ($Method -eq 'Post') {
    if ($Uri -ne 'http://127.0.0.1:8794/quit' -or $Headers['Origin'] -ne 'http://127.0.0.1:8794') { throw 'quit origin invalid' }
    if (($Body | ConvertFrom-Json).nonce -ne ('a' * 64)) { throw 'quit nonce invalid' }
    $global:quitPosted = $true
    return [pscustomobject]@{ StatusCode = 200 }
  }
  return [pscustomobject]@{ Content = '<main data-nonce="' + ('a' * 64) + '">' }
}
Stop-HelperForInstall @{ Root = '${f.installed.replaceAll("'", "''")}'; TestMode = $false }
if (-not $global:quitPosted) { throw 'helper was not asked to quit' }
if (-not (Test-Path -LiteralPath (Join-Path '${f.installed.replaceAll("'", "''")}' 'stop-this-session.json'))) { throw 'stop signal missing' }
'automatic stop passed'
`)
  assert.match((await run(probe)).stdout, /automatic stop passed/)
})

test('installer logs the denied startup step and the rollback error separately', { skip: !windows }, async () => {
  const original = await fixture('1.2.2')
  const upgrade = await fixture('1.2.2')
  await install(original, ['-ConfirmInstall', '-TrustOfficialSite'])
  const previous = await readFile(path.join(original.installed, 'current.json'), 'utf8')
  const commonName = 'WpsImageHelper.Common.ps1'
  const source = path.join(upgrade.source, commonName)
  const modified = Buffer.from(await readFile(source, 'utf8') + `
function Set-HelperScheduledTaskValue($Context, [bool]$Enabled, [string]$PreviousXml = '') {
  $script:taskWrites++
  if ($script:taskWrites -gt 1) { throw 'isolated rollback failure' }
}
function Set-HelperStartupValue($Context, [string]$Value) {
  if (-not $script:startupAttempted) {
    $script:startupAttempted = $true
    throw [UnauthorizedAccessException]::new('Access is denied.')
  }
}
`)
  await writeFile(source, modified)
  const manifestFile = path.join(upgrade.source, 'manifest.json')
  const manifest = await json(manifestFile)
  Object.assign(manifest.files.find((entry: { path: string }) => entry.path === commonName), { sha256: sha(modified), size: modified.length })
  await writeFile(manifestFile, JSON.stringify(manifest))
  const attemptedUpgrade = exec('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(upgrade.source, 'Install-AIBJWpsImageHelper.ps1'),
    '-InstallDirectory', original.installed, '-NoLaunch', '-NoShortcut', '-TestMode', '-TestRegistryFile', original.registry,
    '-NonInteractive', '-ConfirmInstall',
  ], { timeout: 30_000 })
  await assert.rejects(attemptedUpgrade, (error: { stdout?: string }) => {
    assert.match(error.stdout ?? '', /步骤：登记 Windows 登录后的后台启动\r?\n错误：Access is denied\./)
    assert.match(error.stdout ?? '', /0x80070005/)
    assert.match(error.stdout ?? '', /恢复启动设置时的错误：isolated rollback failure/)
    return true
  })
  assert.equal(await readFile(path.join(original.installed, 'current.json'), 'utf8'), previous)
  assert.deepEqual((await json(settings(original))).trustedOrigins, [official])
})

test('confirmed install requires startup and upgrades legacy disabled settings without restoring revoked trust', { skip: !windows }, async () => {
  const f = await fixture()
  await install(f, ['-ConfirmInstall', '-StartupChoice', 'Enabled', '-TrustOfficialSite'])
  assert.deepEqual(await json(settings(f)), { version: 1, trustedOrigins: [official], startAtLogin: true })
  const startup = await json(f.registry)
  assert.equal(startup.AIBJWpsImageHelper, undefined, 'legacy logon launcher is removed')
  assert.match(startup.AIBJWpsImageHelperTask, /Launch-AIBJWpsImageHelper\.vbs/)
  assert.match(await readFile(path.join(f.installed, 'Launch-AIBJWpsImageHelper.vbs'), 'utf8'), /Tray-AIBJWpsImageHelper\.ps1/)
  assert.ok((await readdir(f.installed)).includes('Tray-AIBJWpsImageHelper.ps1'))
  assert.ok((await readdir(f.installed)).includes('Watch-AIBJWpsImageHelper.ps1'))
  await assert.rejects(run(path.join(f.installed, 'Set-AIBJWpsImageHelperStartup.ps1'), [
    '-Disabled', '-InstallRoot', f.installed, '-TestMode', '-TestRegistryFile', f.registry,
  ]), /必备项/)
  assert.equal((await json(settings(f))).startAtLogin, true)
  assert.ok((await json(f.registry)).AIBJWpsImageHelperTask)
  await writeFile(f.registry, '{}')
  await writeFile(settings(f), JSON.stringify({ version: 1, trustedOrigins: ['http://localhost:5174'], startAtLogin: false, futureSetting: 'keep' }))
  await install(f, ['-ConfirmInstall', '-TrustOfficialSite'])
  const upgraded = await json(settings(f))
  assert.equal(upgraded.startAtLogin, true)
  assert.deepEqual(upgraded.trustedOrigins, ['http://localhost:5174'])
  assert.equal(upgraded.futureSetting, 'keep')
  assert.ok((await json(f.registry)).AIBJWpsImageHelperTask)
  assert.equal((await json(path.join(f.installed, 'current.json'))).version, '1.1.0')
})

test('first install requires startup, site trust remains optional, and startup cannot be disabled later', { skip: !windows }, async () => {
  const f = await fixture()
  await install(f, ['-ConfirmInstall', '-StartupChoice', 'Disabled'])
  assert.deepEqual(await json(settings(f)), { version: 1, trustedOrigins: [], startAtLogin: true })
  assert.ok((await json(f.registry)).AIBJWpsImageHelperTask)
  await run(path.join(f.installed, 'Set-AIBJWpsImageHelperStartup.ps1'), [
    '-Enabled', '-InstallRoot', f.installed, '-TestMode', '-TestRegistryFile', f.registry,
  ])
  assert.equal((await json(settings(f))).startAtLogin, true)
  assert.deepEqual((await json(settings(f))).trustedOrigins, [])
  await assert.rejects(run(path.join(f.installed, 'Set-AIBJWpsImageHelperStartup.ps1'), [
    '-Disabled', '-InstallRoot', f.installed, '-TestMode', '-TestRegistryFile', f.registry,
  ]), /必备项/)
  assert.ok((await json(f.registry)).AIBJWpsImageHelperTask)
})

test('shared settings lock blocks startup changes and preserves future settings fields', { skip: !windows }, async () => {
  const f = await fixture()
  await install(f, ['-ConfirmInstall', '-TrustOfficialSite'])
  await writeFile(settings(f), JSON.stringify({ version: 1, trustedOrigins: [official], startAtLogin: false, futureSetting: 'keep' }))
  await writeFile(f.registry, '{}')
  await writeFile(settings(f) + '.lock', 'another process')
  await assert.rejects(install(f, ['-ConfirmInstall']), { code: 1, stdout: /设置正由其他操作/ })
  assert.equal((await json(settings(f))).startAtLogin, false)
  assert.deepEqual(await json(f.registry), {})
  const { unlink } = await import('node:fs/promises')
  await unlink(settings(f) + '.lock')
  await install(f, ['-ConfirmInstall'])
  assert.equal((await json(settings(f))).startAtLogin, true)
  assert.equal((await json(settings(f))).futureSetting, 'keep')
  assert.deepEqual((await json(settings(f))).trustedOrigins, [official])
  assert.ok((await json(f.registry)).AIBJWpsImageHelperTask)
  await assert.rejects(access(settings(f) + '.lock'))
})

test('failed update keeps current version, settings and startup byte for byte', { skip: !windows }, async () => {
  const f = await fixture()
  await install(f, ['-ConfirmInstall', '-StartupChoice', 'Enabled', '-TrustOfficialSite'])
  const before = await Promise.all([settings(f), f.registry, path.join(f.installed, 'current.json')].map(p => readFile(p, 'utf8')))
  await writeFile(path.join(f.source, 'helper.mjs'), 'tampered')
  await assert.rejects(install(f, ['-ConfirmInstall']))
  assert.deepEqual(await Promise.all([settings(f), f.registry, path.join(f.installed, 'current.json')].map(p => readFile(p, 'utf8'))), before)
})

test('startup registration failure rolls back the attempted migration', { skip: !windows }, async () => {
  const previous = await fixture()
  await install(previous, ['-ConfirmInstall'])
  await writeFile(settings(previous), JSON.stringify({ version: 1, trustedOrigins: [], startAtLogin: false }))
  await writeFile(previous.registry, JSON.stringify({ AIBJWpsImageHelper: 'unrelated program' }))
  const currentFile = path.join(previous.installed, 'current.json')
  const savedFiles = [settings(previous), previous.registry, currentFile]
  const before = await Promise.all(savedFiles.map(file => readFile(file, 'utf8')))
  const update = await fixture('1.2.2')
  await assert.rejects(install({ ...previous, source: update.source }, ['-ConfirmInstall', '-TrustOfficialSite']), { code: 1, stdout: /不属于图片助手/ })
  assert.deepEqual(await Promise.all(savedFiles.map(file => readFile(file, 'utf8'))), before)
  assert.equal((await readdir(path.join(previous.installed, 'versions'))).length, 1)

  await writeFile(update.registry, JSON.stringify({ AIBJWpsImageHelper: 'unrelated program' }))
  await assert.rejects(install(update, ['-ConfirmInstall']), { code: 1, stdout: /不属于图片助手/ })
  await assert.rejects(access(settings(update)))
  await assert.rejects(access(path.join(update.installed, 'versions')))
  await writeFile(update.registry, '{}')
  await install(update, ['-ConfirmInstall'])
  assert.equal((await json(settings(update))).startAtLogin, true)
  assert.ok((await json(update.registry)).AIBJWpsImageHelperTask)
})

test('management callback accepts installed version directory and resolves stable install root', { skip: !windows }, async () => {
  const f = await fixture()
  await install(f, ['-ConfirmInstall'])
  const current = await json(path.join(f.installed, 'current.json'))
  const payload = path.join(f.installed, current.directory)
  await run(path.join(f.installed, 'Set-AIBJWpsImageHelperStartup.ps1'), ['-Enabled', '-InstallRoot', payload])
  assert.equal((await json(settings(f))).startAtLogin, true)
  assert.ok((await json(f.registry)).AIBJWpsImageHelperTask.includes(f.installed))
})

test('installer marks startup as required, leaves only site trust optional, and requires confirmation or Cancel', { skip: !windows }, async () => {
  const f = await fixture()
  const probe = path.join(f.sandbox, 'dialog-probe.ps1')
  const source = path.join(scripts, 'WpsImageHelper.InstallDialog.ps1').replaceAll("'", "''")
  await writeFile(probe, `
. '${source}'
$form = New-HelperInstallDialog $false
try {
  if (-not $form.Controls['StartupRequired'].Text.Contains('必备') -or $form.Controls['StartupRequired'] -is [Windows.Forms.CheckBox]) { throw 'startup must be a required setting, not a choice' }
  if (-not $form.Controls['TrustOfficialSite'].Checked -or -not $form.Controls['TrustOfficialSite'].Enabled) { throw 'initial site trust should remain optional and selected by default' }
  if ($form.Controls | Where-Object { $_.Name -eq 'StartAtLogin' }) { throw 'startup toggle must not be exposed' }
  if ($form.CancelButton.DialogResult -ne 'Cancel' -or $form.AcceptButton.DialogResult -ne 'OK') { throw 'explicit confirmation or cancel missing' }
  if ($form.Controls | Where-Object { $_.Text -match 'localhost|127.0.0.1' }) { throw 'dev trust should never be preselected' }
  'dialog passed'
} finally { $form.Dispose() }
`)
  assert.match((await run(probe)).stdout, /dialog passed/)
})

test('graphical update preserves displayed choices and running-helper prompt supports retry or cancel', { skip: !windows }, async () => {
  const f = await fixture()
  const probe = path.join(f.sandbox, 'graphical-probe.ps1')
  const common = path.join(f.source, 'WpsImageHelper.Common.ps1').replaceAll("'", "''")
  const dialog = path.join(f.source, 'WpsImageHelper.InstallDialog.ps1').replaceAll("'", "''")
  const screenshots = path.resolve('output/wps-helper-setup-dialog-review').replaceAll("'", "''")
  await writeFile(probe, `\uFEFF
. '${common}'
. '${dialog}'
$script:HelperOfficialOrigin = '${official}'
$output = '${screenshots}'
New-Item -ItemType Directory -Path $output -Force | Out-Null
$first = New-HelperInstallDialog $false
$update = New-HelperInstallDialog $true @{ startAtLogin = $false; trustedOrigins = @() }
$running = New-HelperRunningDialog
$diagnostics = "步骤：登记 Windows 登录后的后台启动" + [Environment]::NewLine + "错误：Windows 拒绝访问（0x80070005）"
$failure = New-HelperSetupFailureDialog '安装' 'Windows 拒绝访问' $diagnostics
Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class SetupRender { [DllImport("user32.dll", EntryPoint="GetWindowLongW")] public static extern int GetStyle(IntPtr h, int index); [DllImport("user32.dll", EntryPoint="SetWindowLongW")] public static extern int SetStyle(IntPtr h, int index, int value); }'
try {
  if (-not $update.Controls['StartupRequired'].Text.Contains('必备') -or $update.Controls['StartupRequired'] -is [Windows.Forms.CheckBox]) { throw 'update must show required startup, not a saved toggle' }
  if ($update.Controls['TrustOfficialSite'].Checked) { throw 'update must show saved site trust state' }
  if ($update.Controls['TrustOfficialSite'].Enabled) { throw 'update must preserve site trust' }
  if ($running.AcceptButton.DialogResult -ne 'Retry' -or $running.CancelButton.DialogResult -ne 'Cancel') { throw 'retry/cancel missing' }
  $details = $failure.Controls['FailureDetails']
  if (-not $details.ReadOnly -or $details.Text -ne $diagnostics -or $failure.Controls['CopyFailureDetails'].Text -ne '复制详情') { throw 'inline diagnostics and copy button are required' }
  foreach ($entry in @(@{ name='首次安装'; form=$first }, @{ name='保留设置更新'; form=$update }, @{ name='运行中引导'; form=$running }, @{ name='安装失败详情'; form=$failure })) {
    $form = $entry.form
    # Render outside the desktop, with no activation, taskbar button or visible pixels.
    $form.StartPosition = 'Manual'
    $form.Location = New-Object Drawing.Point(-32000, -32000)
    $form.ShowInTaskbar = $false
    $form.Opacity = 0
    $handle = $form.Handle
    [SetupRender]::SetStyle($handle, -20, ([SetupRender]::GetStyle($handle, -20) -bor 0x08000000)) | Out-Null
    $form.Show()
    [Windows.Forms.Application]::DoEvents()
    $bitmap = New-Object Drawing.Bitmap($form.Width, $form.Height)
    try { $form.DrawToBitmap($bitmap, (New-Object Drawing.Rectangle(0, 0, $form.Width, $form.Height))); $bitmap.Save((Join-Path $output ($entry.name + '.png'))) } finally { $bitmap.Dispose(); $form.Hide() }
  }
} finally { $first.Dispose(); $update.Dispose(); $running.Dispose(); $failure.Dispose() }
$global:checks = 0
$global:dialogs = 0
function Stop-HelperForInstall { $global:checks++; if ($global:checks -eq 1) { throw 'running' } }
function Assert-HelperStopped {}
function New-HelperRunningDialog {
  $global:dialogs++
  $fake = New-Object PSObject
  $fake | Add-Member ScriptMethod ShowDialog { return [Windows.Forms.DialogResult]::Retry }
  $fake | Add-Member ScriptMethod Dispose {}
  return $fake
}
if (-not (Wait-HelperStopped @{}) -or $global:checks -ne 2 -or $global:dialogs -ne 1) { throw 'retry failed' }
function Stop-HelperForInstall { throw 'running' }
function New-HelperRunningDialog {
  $fake = New-Object PSObject
  $fake | Add-Member ScriptMethod ShowDialog { return [Windows.Forms.DialogResult]::Cancel }
  $fake | Add-Member ScriptMethod Dispose {}
  return $fake
}
if (Wait-HelperStopped @{}) { throw 'cancel failed' }
try { Wait-HelperStopped @{} -NonInteractive; throw 'must reject running helper' } catch { if ($_.Exception.Message -ne 'running') { throw } }
'graphical dialogs passed'
`)
  assert.match((await exec('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', probe], { timeout: 30_000 })).stdout, /graphical dialogs passed/)
})

test('setup progress dialog loads Windows Forms in a fresh host', { skip: !windows }, async () => {
  const f = await fixture()
  const probe = path.join(f.sandbox, 'progress-probe.ps1')
  const dialog = path.join(f.source, 'WpsImageHelper.InstallDialog.ps1').replaceAll("'", "''")
  await writeFile(probe, `\uFEFF
. '${dialog}'
$progress = Show-HelperSetupProgress
try {
  if ($null -eq $progress) { throw 'progress dialog was not created' }
  if ($progress -isnot [Windows.Forms.Form]) { throw 'unexpected progress window' }
  if (-not $progress.Visible) { throw 'progress window was not shown' }
  'progress passed'
} finally { if ($null -ne $progress) { $progress.Dispose() } }
`)
  for (const host of ['powershell.exe', 'pwsh.exe']) {
    const result = await exec(host, ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', probe], { timeout: 30_000 })
    assert.match(result.stdout, /progress passed/)
  }
})

test('quick install completes through the progress window without a confirmation dialog', { skip: !windows }, async () => {
  const f = await fixture()
  await exec('powershell.exe', [
    '-NoProfile', '-STA', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', path.join(f.source, 'Install-AIBJWpsImageHelper.ps1'),
    '-InstallDirectory', f.installed, '-NoLaunch', '-NoShortcut',
    '-TestMode', '-TestRegistryFile', f.registry, '-QuickInstall',
  ], { timeout: 180_000 })
  assert.deepEqual(await json(settings(f)), { version: 1, trustedOrigins: [official], startAtLogin: true })
  assert.ok((await json(f.registry)).AIBJWpsImageHelperTask)
})

test('unsafe install roots and escaping manifests are rejected before side effects', { skip: !windows }, async () => {
  const f = await fixture()
  const manifest = await json(path.join(f.source, 'manifest.json'))
  manifest.files.push({ path: '../escape.txt', sha256: sha(Buffer.from('escape')), size: 6 })
  await writeFile(path.join(f.source, 'manifest.json'), JSON.stringify(manifest))
  await assert.rejects(install(f, ['-ConfirmInstall']))
  await assert.rejects(access(f.registry))
  const safe = await fixture()
  await assert.rejects(run(path.join(safe.source, 'Install-AIBJWpsImageHelper.ps1'), [
    '-InstallDirectory', safe.sandbox, '-NoLaunch', '-NoShortcut', '-NonInteractive', '-ConfirmInstall',
    '-TestMode', '-TestRegistryFile', safe.registry,
  ]))
})

test('isolated uninstall removes only owned files and settings, preserves unrelated files and never kills', { skip: !windows }, async () => {
  const f = await fixture()
  await install(f, ['-ConfirmInstall', '-StartupChoice', 'Enabled', '-TrustOfficialSite'])
  await writeFile(path.join(f.installed, '用户自己的文件.txt'), '保留')
  await run(path.join(f.installed, 'Uninstall-AIBJWpsImageHelper.ps1'), [
    '-InstallRoot', f.installed, '-TestMode', '-TestRegistryFile', f.registry, '-NonInteractive', '-ConfirmUninstall',
  ])
  assert.deepEqual(await json(f.registry), {})
  await assert.rejects(access(settings(f)))
  assert.deepEqual(await readdir(f.installed), ['用户自己的文件.txt'])
  for (const file of ['Install-AIBJWpsImageHelper.ps1', 'Uninstall-AIBJWpsImageHelper.ps1', 'Start-AIBJWpsImageHelper.ps1']) {
    assert.doesNotMatch(await readFile(path.join(scripts, file), 'utf8'), /Stop-Process|taskkill|RunAs/i)
  }
})

test('launcher background starts once without opening management and manual launch opens it', { skip: !windows }, async () => {
  const f = await fixture()
  await install(f, ['-ConfirmInstall'])
  const harness = path.join(f.sandbox, 'start-probe.ps1')
  const start = path.join(f.installed, 'Start-AIBJWpsImageHelper.ps1').replaceAll("'", "''")
  await writeFile(harness, `
$ErrorActionPreference = 'Stop'
$global:wpsProbeCalls = @()
$global:wpsProbeChecks = 0
function Invoke-HelperHealthRequest {
  param($Port, $TimeoutMilliseconds)
  $global:wpsProbeChecks++
  if ($global:wpsProbeChecks -eq 1) { return $null }
  return @{ app = 'aibj-wps-images'; version = '1.1.0' }
}
function Start-Process { param($FilePath, $ArgumentList, $WorkingDirectory, $WindowStyle) $global:wpsProbeCalls += @{ file=$FilePath; arguments=$ArgumentList; style=$WindowStyle } }
& '${start}' -Background
if ($global:wpsProbeCalls.Count -ne 1 -or $global:wpsProbeCalls[0].style -ne 'Hidden' -or $global:wpsProbeCalls[0].file -notlike '*node.exe') { throw 'background opened extra window or restarted' }
$global:wpsProbeCalls = @()
& '${start}'
if ($global:wpsProbeCalls.Count -ne 1 -or $global:wpsProbeCalls[0].file -ne 'http://127.0.0.1:8794/') { throw 'manual management did not open' }
'background and manual behavior passed'
`)
  assert.match((await run(harness)).stdout, /behavior passed/)
})

test('tray builds its status menu and icons without changing the isolated install', { skip: !windows }, async () => {
  const f = await fixture()
  await install(f, ['-QuickInstall'])
  const result = await run(path.join(f.installed, 'Tray-AIBJWpsImageHelper.ps1'), [
    '-InstallRoot', f.installed, '-TestMode', '-TestRegistryFile', f.registry, '-SmokeTest',
  ])
  assert.match(result.stdout, /AIBJ_TRAY_OK/)
  assert.equal((await json(settings(f))).startAtLogin, true)
})

test('tray stop-only request is independent from its message loop', { skip: !windows }, async () => {
  const f = await fixture()
  await install(f, ['-QuickInstall'])
  const started = Date.now()
  await run(path.join(f.installed, 'Tray-AIBJWpsImageHelper.ps1'), [
    '-InstallRoot', f.installed, '-TestMode', '-TestRegistryFile', f.registry, '-RequestStopOnly',
  ])
  assert.ok(Date.now() - started < 8_000)
  const tray = await readFile(path.join(scripts, 'Tray-AIBJWpsImageHelper.ps1'), 'utf8')
  assert.match(tray, /GetStringAsync\('http:\/\/127\.0\.0\.1:8794\/health'\)/)
  assert.doesNotMatch(tray, /\.WaitForExit\(/)
})

test('watcher restarts an unexpected helper exit but honors an explicit stop request', { skip: !windows }, async () => {
  const f = await fixture()
  await install(f, ['-ConfirmInstall', '-StartupChoice', 'Enabled'])
  const harness = path.join(f.sandbox, 'watcher-probe.ps1')
  const watcher = path.join(scripts, 'Watch-AIBJWpsImageHelper.ps1').replaceAll("'", "''")
  const installed = f.installed.replaceAll("'", "''")
  await writeFile(harness, `
$ErrorActionPreference = 'Stop'
$global:healthCalls = 0
$global:starts = 0
$global:sleeps = 0
function Invoke-HelperHealthRequest {
  param($Port, $TimeoutMilliseconds)
  $global:healthCalls++
  if ($global:healthCalls -in @(1, 3)) { return $null }
  return @{ app = 'aibj-wps-images'; version = '1.1.0' }
}
function Start-Process { param($FilePath, $ArgumentList, $WindowStyle) if ($FilePath -like '*powershell.exe') { $global:starts++ } }
function Start-Sleep { param($Seconds, $Milliseconds) $global:sleeps++; if ($global:sleeps -eq 4) { [IO.File]::WriteAllText('${installed}\\stop-this-session.json', '{}') } }
& '${watcher}' -InstallRoot '${installed}' -MutexName ('Local\\AIBJ-Watcher-Test-' + [guid]::NewGuid().ToString('N')) -Port 38941
if ($global:starts -ne 2) { throw "expected two launches, got $global:starts" }
if ($global:healthCalls -ne 4) { throw "expected watcher to stop after explicit stop, got $global:healthCalls probes" }
if (-not (Get-Content '${installed}\\logs\\supervisor.log' -Raw).Contains('用户主动退出')) { throw 'stop reason not logged' }
'watcher recovery passed'
`)
  assert.match((await run(harness)).stdout, /watcher recovery passed/)
})

test('Windows logon task uses a per-user principal, delayed restart policy and owned action', { skip: !windows }, async () => {
  const f = await fixture()
  await install(f, ['-ConfirmInstall', '-StartupChoice', 'Enabled'])
  const harness = path.join(f.sandbox, 'scheduled-task-probe.ps1')
  const common = path.join(f.installed, 'WpsImageHelper.Common.ps1').replaceAll("'", "''")
  const installRoot = f.installed.replaceAll("'", "''")
  const taskName = 'AIBJ-ImageHelper-Test-' + randomUUID().replaceAll('-', '')
  await writeFile(harness, `
$ErrorActionPreference = 'Stop'
. '${common}'
function Get-HelperScheduledTaskName { return '${taskName}' }
function Get-HelperStartupValue { return $null }
function Set-HelperStartupValue($Context, $Value) {}
$context = @{ Root = '${installRoot}'; TestMode = $false }
try {
  Sync-HelperStartup $context $true
  $task = Get-ScheduledTask -TaskName '${taskName}' -ErrorAction Stop
  if ($task.Actions[0].Arguments -notmatch 'Launch-AIBJWpsImageHelper.vbs.*-Background -Wait') { throw 'waiting watcher launcher is not scheduled' }
  $launcher = Get-Content '${installRoot}\\Launch-AIBJWpsImageHelper.vbs' -Raw
  if ($launcher -notmatch 'Tray-AIBJWpsImageHelper.ps1' -or $launcher -notmatch 'waitForExit') { throw 'launcher does not return the tray exit status' }
  if ($task.Principal.LogonType -ne 'Interactive') { throw 'task should run only in the signed-in user session' }
  if (-not $task.Settings.Enabled -or -not $task.Triggers[0].Enabled -or -not $task.Triggers[0].UserId) { throw 'per-user logon trigger must be enabled' }
  if ($task.Settings.DisallowStartIfOnBatteries -or $task.Settings.StopIfGoingOnBatteries) { throw 'startup and recovery must run on battery power' }
  if ($task.Settings.RestartCount -ne 999) { throw 'task restart policy missing' }
  $startedFile = Join-Path '${installRoot}' 'started-probe.txt'
  Set-Content -LiteralPath (Join-Path '${installRoot}' 'Tray-AIBJWpsImageHelper.ps1') -Value '[IO.File]::WriteAllText((Join-Path $PSScriptRoot "started-probe.txt"), "started")'
  Start-HelperScheduledTask $context
  $deadline = [DateTime]::UtcNow.AddSeconds(15)
  while (-not (Test-Path -LiteralPath $startedFile) -and [DateTime]::UtcNow -lt $deadline) { Start-Sleep -Milliseconds 100 }
  if (-not (Test-Path -LiteralPath $startedFile)) { throw 'Windows did not run the scoped test task launcher' }
  Sync-HelperStartup $context $false
  if (Get-ScheduledTask -TaskName '${taskName}' -ErrorAction SilentlyContinue) { throw 'task was not removed' }
  'scheduled task passed'
} finally {
  Unregister-ScheduledTask -TaskName '${taskName}' -Confirm:$false -ErrorAction SilentlyContinue
}
`)
  assert.match((await run(harness)).stdout, /scheduled task passed/)
})

test('hidden VBScript launcher waits for and returns the tray exit code when scheduled', { skip: !windows }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'aibj-wps-launcher-'))
  const launcher = path.join(directory, 'Launch-AIBJWpsImageHelper.vbs')
  await writeFile(launcher, await readFile(path.join(scripts, 'Launch-AIBJWpsImageHelper.vbs')))
  await writeFile(path.join(directory, 'Tray-AIBJWpsImageHelper.ps1'), 'exit 17\n')
  try {
    await assert.rejects(exec('wscript.exe', [launcher, '-Background', '-Wait'], { timeout: 15_000, windowsHide: true }), error => {
      assert.equal((error as NodeJS.ErrnoException & { code?: number }).code, 17)
      return true
    })
  } finally { await rm(directory, { recursive: true, force: true }) }
})
