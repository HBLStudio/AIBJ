import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import test from 'node:test'

test('Windows installer preserves Chinese filenames using UTF8 manifest and requires no system install', { skip: process.platform !== 'win32' }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aibj-wps-install-'))
  const source = path.join(root, 'package'), installed = path.join(root, '用户安装目录')
  const name = '使用说明.txt', bytes = Buffer.from('中文原图安装测试')
  await mkdir(source)
  const files = []
  for (const file of await readdir('scripts/windows/wps-helper')) {
    const raw = await readFile(path.join('scripts/windows/wps-helper', file))
    const content = file.endsWith('.ps1') ? Buffer.from('\uFEFF' + raw.toString('utf8').replace(/^\uFEFF/, '')) : raw
    await writeFile(path.join(source, file), content)
  }
  await writeFile(path.join(source, name), bytes)
  for (const file of ['node.exe', 'helper.mjs']) await writeFile(path.join(source, file), 'isolated fixture, never executed')
  for (const file of await readdir(source)) {
    const content = await readFile(path.join(source, file))
    files.push({ path: file, sha256: createHash('sha256').update(content).digest('hex'), size: content.length })
  }
  await writeFile(path.join(source, 'manifest.json'), JSON.stringify({ version: '1.1.0', files }))
  await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
    path.join(source, 'Install-AIBJWpsImageHelper.ps1'), '-InstallDirectory', installed, '-NoLaunch', '-NoShortcut',
    '-NonInteractive', '-ConfirmInstall', '-TestMode', '-TestRegistryFile', path.join(root, 'isolated-registry.json')], { timeout: 60_000 })
  const current = JSON.parse(await readFile(path.join(installed, 'current.json'), 'utf8'))
  assert.deepEqual(await readFile(path.join(installed, current.directory, name)), bytes)
  assert.deepEqual(JSON.parse(await readFile(path.join(installed, 'settings.json'), 'utf8')), { version: 1, trustedOrigins: [], startAtLogin: false })
})
