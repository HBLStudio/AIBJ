import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cp, mkdtemp, readFile, readdir, writeFile, mkdir, access } from 'node:fs/promises'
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

test('cancel creates no installation, settings, registry or menu', { skip: !windows }, async () => {
  const f = await fixture()
  const result = await install(f, ['-StartupChoice', 'Enabled', '-TrustOfficialSite'])
  assert.match(result.stdout, /已取消/)
  await assert.rejects(access(f.installed))
  await assert.rejects(access(f.registry))
})

test('confirmed install saves exact official trust and isolated startup; updates preserve user choices', { skip: !windows }, async () => {
  const f = await fixture()
  await install(f, ['-ConfirmInstall', '-StartupChoice', 'Enabled', '-TrustOfficialSite'])
  assert.deepEqual(await json(settings(f)), { version: 1, trustedOrigins: [official], startAtLogin: true })
  const startup = await json(f.registry)
  assert.match(startup.AIBJWpsImageHelper, /wscript\.exe.*Launch-AIBJWpsImageHelper\.vbs.*-Background/i)
  assert.ok(!startup.AIBJWpsImageHelper.includes('versions'))
  await run(path.join(f.installed, 'Set-AIBJWpsImageHelperStartup.ps1'), [
    '-Disabled', '-InstallRoot', f.installed, '-TestMode', '-TestRegistryFile', f.registry,
  ])
  assert.deepEqual(await json(f.registry), {})
  // Local dev trust explicitly granted elsewhere survives, but is never added by installation.
  await writeFile(settings(f), JSON.stringify({ version: 1, trustedOrigins: [official, 'http://localhost:5174'], startAtLogin: false }))
  const before = await readFile(settings(f), 'utf8')
  await install(f, ['-ConfirmInstall', '-StartupChoice', 'Enabled', '-TrustOfficialSite'])
  assert.equal(await readFile(settings(f), 'utf8'), before)
  assert.deepEqual(await json(f.registry), {})
  assert.equal((await json(path.join(f.installed, 'current.json'))).version, '1.1.0')
})

test('first install can decline both options and explicit startup toggles preserve trust', { skip: !windows }, async () => {
  const f = await fixture()
  await install(f, ['-ConfirmInstall', '-StartupChoice', 'Disabled'])
  assert.deepEqual(await json(settings(f)), { version: 1, trustedOrigins: [], startAtLogin: false })
  await run(path.join(f.installed, 'Set-AIBJWpsImageHelperStartup.ps1'), [
    '-Enabled', '-InstallRoot', f.installed, '-TestMode', '-TestRegistryFile', f.registry,
  ])
  assert.equal((await json(settings(f))).startAtLogin, true)
  assert.deepEqual((await json(settings(f))).trustedOrigins, [])
})

test('shared settings lock blocks startup changes and preserves future settings fields', { skip: !windows }, async () => {
  const f = await fixture()
  await install(f, ['-ConfirmInstall', '-TrustOfficialSite'])
  await writeFile(settings(f), JSON.stringify({ version: 1, trustedOrigins: [official], startAtLogin: false, futureSetting: 'keep' }))
  await writeFile(settings(f) + '.lock', 'another process')
  const args = ['-Enabled', '-InstallRoot', f.installed, '-TestMode', '-TestRegistryFile', f.registry]
  await assert.rejects(run(path.join(f.installed, 'Set-AIBJWpsImageHelperStartup.ps1'), args))
  assert.equal((await json(settings(f))).startAtLogin, false)
  assert.deepEqual(await json(f.registry), {})
  const { unlink } = await import('node:fs/promises')
  await unlink(settings(f) + '.lock')
  await run(path.join(f.installed, 'Set-AIBJWpsImageHelperStartup.ps1'), args)
  assert.equal((await json(settings(f))).futureSetting, 'keep')
  assert.deepEqual((await json(settings(f))).trustedOrigins, [official])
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

test('management callback accepts installed version directory and resolves stable install root', { skip: !windows }, async () => {
  const f = await fixture()
  await install(f, ['-ConfirmInstall'])
  const current = await json(path.join(f.installed, 'current.json'))
  const payload = path.join(f.installed, current.directory)
  await run(path.join(f.installed, 'Set-AIBJWpsImageHelperStartup.ps1'), ['-Enabled', '-InstallRoot', payload])
  assert.equal((await json(settings(f))).startAtLogin, true)
  assert.ok((await json(f.registry)).AIBJWpsImageHelper.includes(f.installed))
})

test('first install recommends both visible independent choices and requires explicit install or Cancel', { skip: !windows }, async () => {
  const f = await fixture()
  const probe = path.join(f.sandbox, 'dialog-probe.ps1')
  const source = path.join(scripts, 'WpsImageHelper.InstallDialog.ps1').replaceAll("'", "''")
  await writeFile(probe, `
. '${source}'
$form = New-HelperInstallDialog $false
try {
  foreach ($name in @('StartAtLogin', 'TrustOfficialSite')) {
    if (-not $form.Controls[$name].Checked -or -not $form.Controls[$name].Enabled) { throw 'recommended choices must be visible and independently changeable' }
  }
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
  const dialog = path.join(f.source, 'WpsImageHelper.InstallDialog.ps1').replaceAll("'", "''")
  const screenshots = path.resolve('outputs/wps-helper-setup').replaceAll("'", "''")
  await writeFile(probe, `\uFEFF
. '${dialog}'
$script:HelperOfficialOrigin = '${official}'
$output = '${screenshots}'
New-Item -ItemType Directory -Path $output -Force | Out-Null
$first = New-HelperInstallDialog $false
$update = New-HelperInstallDialog $true @{ startAtLogin = $false; trustedOrigins = @() }
$running = New-HelperRunningDialog
Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class SetupRender { [DllImport("user32.dll", EntryPoint="GetWindowLongW")] public static extern int GetStyle(IntPtr h, int index); [DllImport("user32.dll", EntryPoint="SetWindowLongW")] public static extern int SetStyle(IntPtr h, int index, int value); }'
try {
  if ($update.Controls['StartAtLogin'].Checked -or $update.Controls['TrustOfficialSite'].Checked) { throw 'update must show saved declined choices' }
  if ($update.Controls['StartAtLogin'].Enabled -or $update.Controls['TrustOfficialSite'].Enabled) { throw 'update must preserve choices' }
  if ($running.AcceptButton.DialogResult -ne 'Retry' -or $running.CancelButton.DialogResult -ne 'Cancel') { throw 'retry/cancel missing' }
  foreach ($entry in @(@{ name='首次安装'; form=$first }, @{ name='保留设置更新'; form=$update }, @{ name='运行中引导'; form=$running })) {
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
} finally { $first.Dispose(); $update.Dispose(); $running.Dispose() }
$global:checks = 0
$global:dialogs = 0
function Assert-HelperStopped { $global:checks++; if ($global:checks -eq 1) { throw 'running' } }
function New-HelperRunningDialog {
  $global:dialogs++
  $fake = New-Object PSObject
  $fake | Add-Member ScriptMethod ShowDialog { return [Windows.Forms.DialogResult]::Retry }
  $fake | Add-Member ScriptMethod Dispose {}
  return $fake
}
if (-not (Wait-HelperStopped @{}) -or $global:checks -ne 2 -or $global:dialogs -ne 1) { throw 'retry failed' }
function Assert-HelperStopped { throw 'running' }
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
function Invoke-RestMethod {
  $global:wpsProbeChecks++
  if ($global:wpsProbeChecks -eq 1) { throw 'offline' }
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
