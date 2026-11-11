import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import test from 'node:test'

test('Windows installer preserves Chinese filenames using UTF8 manifest and requires no system install', { skip: process.platform !== 'win32' }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aibj-wps-install-'))
  const name = '使用说明.txt', bytes = Buffer.from('中文原图安装测试')
  const source = await readFile('scripts/windows/wps-helper/Install-AIBJWpsImageHelper.ps1', 'utf8')
  await writeFile(path.join(root, 'install.ps1'), '\uFEFF' + source)
  await writeFile(path.join(root, name), bytes)
  await writeFile(path.join(root, 'manifest.json'), JSON.stringify({ version: '1.0.0', files: [{ path: name, sha256: createHash('sha256').update(bytes).digest('hex') }] }))
  await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'install.ps1'), '-InstallDirectory', path.join(root, 'installed'), '-NoLaunch', '-NoShortcut'])
  assert.deepEqual(await readFile(path.join(root, 'installed', name)), bytes)
})
