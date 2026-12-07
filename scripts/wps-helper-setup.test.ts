import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, writeFile, access, mkdir, readdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import path from 'node:path'
import os from 'node:os'
import { promisify } from 'node:util'
import test from 'node:test'
import JSZip from 'jszip'
import { buildWpsHelperSetup } from './build-wps-helper-setup.mjs'
import { packageWpsImageHelper } from './package-wps-image-helper.mjs'

const exec = promisify(execFile)
const windows = process.platform === 'win32'
async function build(files: Record<string, string>) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'aibj-native-setup-'))
  const zip = new JSZip()
  for (const [name, content] of Object.entries(files)) zip.file(name, content)
  const archive = path.join(directory, 'payload.zip')
  const exe = path.join(directory, '图片助手 安装.exe')
  await writeFile(archive, await zip.generateAsync({ type: 'nodebuffer' }))
  const bytes = await buildWpsHelperSetup(process.cwd(), archive, exe)
  return { directory, exe, bytes }
}

test('single-file installer is an unelevated GUI executable and verifies embedded package without installing', { skip: !windows }, async () => {
  const manifest = JSON.stringify({ version: '1.2.2', files: [] })
  const setup = await build({ 'manifest.json': manifest, '中文 使用说明.txt': '原图助手' })
  const pe = setup.bytes.readUInt32LE(0x3c)
  assert.equal(setup.bytes.readUInt16LE(pe + 24 + 68), 2, 'Windows GUI subsystem required')
  assert.ok(setup.bytes.includes(Buffer.from('asInvoker')))
  const output = path.join(setup.directory, 'manifest-check.json')
  await exec(setup.exe, ['--verify-package', output], { timeout: 30_000, windowsHide: true })
  assert.deepEqual(JSON.parse(await readFile(output, 'utf8')), JSON.parse(manifest))
})

test('GUI bootstrap starts its bundled backend without a console and waits for completion', { skip: !windows }, async () => {
  const setup = await build({ 'Install-AIBJWpsImageHelper.ps1': `\uFEFF
Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class ConsoleProbe { [DllImport("kernel32.dll")] public static extern IntPtr GetConsoleWindow(); }'
if ([ConsoleProbe]::GetConsoleWindow() -ne [IntPtr]::Zero) { exit 7 }
if ([Threading.Thread]::CurrentThread.ApartmentState -ne 'STA') { exit 8 }
[IO.File]::WriteAllText($env:AIBJ_SETUP_TEST_OUTPUT, 'hidden backend completed')
` })
  const output = path.join(setup.directory, 'backend-result.txt')
  await exec(setup.exe, [], { timeout: 30_000, windowsHide: true, env: { ...process.env, AIBJ_SETUP_TEST_OUTPUT: output } })
  assert.equal(await readFile(output, 'utf8'), 'hidden backend completed')
})

test('GUI bootstrap exposes copyable failure details and leaves no diagnostic file after a handled failure', { skip: !windows }, async () => {
  const setup = await build({ 'Install-AIBJWpsImageHelper.ps1': `\uFEFF
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Write-Output '步骤：准备安装。错误：隔离验证。'
Write-Output 'AIBJ_SETUP_HANDLED'
exit 9
` })
  const temporary = path.join(setup.directory, 'temp')
  await mkdir(temporary)
  const probe = path.join(setup.directory, 'probe.ps1')
  await writeFile(probe, `\uFEFF
param([string]$SetupPath)
$ErrorActionPreference = 'Stop'
$assembly = [Reflection.Assembly]::LoadFile($SetupPath)
$factory = $assembly.GetType('HelperSetup').GetMethod('NewFailureDialog', [Reflection.BindingFlags]'NonPublic, Static')
$diagnostics = '步骤：准备安装。错误：隔离验证。'
$window = $factory.Invoke($null, @('安装未完成', '请重试。', $diagnostics))
try {
  $details = $window.Controls | Where-Object { $_.AccessibleName -eq '失败详情' }
  if ($details.Text -ne $diagnostics -or -not $details.ReadOnly) { throw 'diagnostics are missing or corrupted' }
  if (-not ($window.Controls | Where-Object { $_.Text -eq '复制详情' -and $_.Enabled })) { throw 'copy button is missing' }
} finally { $window.Dispose() }
`)
  await exec('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', probe, setup.exe], { timeout: 25_000, windowsHide: true })
  await assert.rejects(exec(setup.exe, [], { timeout: 25_000, windowsHide: true, env: { ...process.env, TEMP: temporary, TMP: temporary } }), { code: 9 })
  assert.deepEqual(await readdir(temporary), [])
})

test('embedded archive cannot escape its temporary directory', { skip: !windows }, async () => {
  const setup = await build({ '../aibj-setup-escape.txt': 'must not write', 'manifest.json': '{}' })
  const output = path.join(setup.directory, 'unexpected.json')
  await assert.rejects(exec(setup.exe, ['--verify-package', output], { timeout: 30_000, windowsHide: true }))
  await assert.rejects(access(output))
})

test('real distributed package verifies all files and installs then uninstalls in isolation on Windows PowerShell', { skip: !windows }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'aibj-real-setup-'))
  const built = await packageWpsImageHelper(path.join(directory, 'download'))
  const verified = path.join(directory, 'verified.json')
  await exec(built.exePath, ['--verify-package', verified], { timeout: 30_000, windowsHide: true })
  const manifest = JSON.parse(await readFile(verified, 'utf8'))
  const zip = await JSZip.loadAsync(await readFile(built.zipPath))
  const source = path.join(directory, 'source')
  for (const entry of manifest.files) {
    assert.doesNotMatch(entry.path, /\.cmd$/i)
    const bytes = await zip.file(entry.path)!.async('nodebuffer')
    assert.equal(createHash('sha256').update(bytes).digest('hex'), entry.sha256)
    assert.equal(bytes.length, entry.size)
    const destination = path.resolve(source, entry.path)
    assert.ok(destination.startsWith(source + path.sep))
    await mkdir(path.dirname(destination), { recursive: true })
    await writeFile(destination, bytes)
  }
  await writeFile(path.join(source, 'manifest.json'), JSON.stringify(manifest))
  const installed = path.join(directory, '用户 助手')
  const registry = path.join(directory, 'isolated-registry.json')
  const flags = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File']
  await exec('powershell.exe', [...flags, path.join(source, 'Install-AIBJWpsImageHelper.ps1'),
    '-InstallDirectory', installed, '-NoLaunch', '-NoShortcut', '-NonInteractive', '-ConfirmInstall', '-TrustOfficialSite',
    '-TestMode', '-TestRegistryFile', registry], { timeout: 60_000, windowsHide: true })
  const saved = JSON.parse(await readFile(path.join(installed, 'settings.json'), 'utf8'))
  assert.equal(saved.startAtLogin, true)
  assert.match(JSON.parse(await readFile(registry, 'utf8')).AIBJWpsImageHelperTask, /Launch-AIBJWpsImageHelper\.vbs/)
  assert.deepEqual(saved.trustedOrigins, built.origins.filter((origin: string) => origin.startsWith('https:')))
  await access(path.join(installed, 'Uninstall-AIBJWpsImageHelper.vbs'))
  await exec('powershell.exe', [...flags, path.join(installed, 'Uninstall-AIBJWpsImageHelper.ps1'), '-InstallRoot', installed,
    '-NonInteractive', '-ConfirmUninstall', '-TestMode', '-TestRegistryFile', registry], { timeout: 60_000, windowsHide: true })
  await assert.rejects(access(installed))
  assert.deepEqual(JSON.parse(await readFile(registry, 'utf8')), {})
})
