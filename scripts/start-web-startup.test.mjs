import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import process from 'node:process'
import path from 'node:path'
import test from 'node:test'

test('login startup retries a failed launcher and writes readable logs', {
  skip: process.platform !== 'win32',
  timeout: 30000,
}, async () => {
  const prefix = path.join(os.tmpdir(), 'aibj-startup-test-')
  const root = await mkdtemp(prefix)
  try {
    const scripts = path.join(root, 'scripts')
    await mkdir(scripts)
    await writeFile(path.join(root, 'npm.cmd'), '')
    await copyFile(path.join(import.meta.dirname, 'start-web-on-login.ps1'), path.join(scripts, 'start-web-on-login.ps1'))
    await writeFile(path.join(scripts, 'start-web.ps1'), [
      "$attemptFile = Join-Path $PSScriptRoot 'attempts.txt'",
      '$attempt = 1',
      'if (Test-Path -LiteralPath $attemptFile) { $attempt = [int](Get-Content -LiteralPath $attemptFile) + 1 }',
      'Set-Content -LiteralPath $attemptFile -Value $attempt',
      "if ($attempt -eq 1) { Write-Output 'Simulated unavailable dependency'; exit 1 }",
      "Write-Output 'Simulated preview ready'",
      'exit 0',
    ].join('\n'))
    const result = spawnSync('powershell.exe', [
      '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
      path.join(scripts, 'start-web-on-login.ps1'), '-NodeDirectory', root,
    ], { encoding: 'utf8', timeout: 25000, windowsHide: true })
    assert.equal(result.error, undefined)
    assert.equal(result.status, 0, result.stderr)
    assert.equal((await readFile(path.join(scripts, 'attempts.txt'), 'utf8')).trim(), '2')
    const log = await readFile(path.join(root, '.tmp/local-preview-startup.log'), 'utf8')
    assert.ok(log.includes('Launcher exited with code 1'))
    assert.ok(log.includes('attempt 2/5'))
    assert.ok(log.includes('Local preview ready'))
    assert.ok(!log.includes(String.fromCharCode(0)))
  } finally {
    assert.ok(root.startsWith(prefix))
    await rm(root, { recursive: true, force: true })
  }
})