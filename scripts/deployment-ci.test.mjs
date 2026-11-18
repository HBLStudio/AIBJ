import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

test('the real CI command stops on the first native failure and never executes recovery', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aibj-ci-drill-'))
  try {
    const marker = path.join(root, 'recovery-ran.txt')
    const npm = path.join(root, 'npm.cmd')
    await writeFile(npm, `@echo off\r\nif "%2"=="drill:deployment:powershell" exit /b 17\r\necho unexpected > "${marker}"\r\nexit /b 0\r\n`)
    const result = spawnSync('pwsh.exe', ['-NoProfile', '-File', path.resolve('scripts/windows/Invoke-AIBJDeploymentDrills.ps1'), '-NpmExe', npm], {
      encoding: 'utf8', windowsHide: true, timeout: 15_000,
    })
    assert.equal(result.status, 17, result.stderr)
    await assert.rejects(readFile(marker), /ENOENT/)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('the real CI command propagates recovery failure and succeeds only when both drills succeed', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aibj-ci-last-drill-'))
  try {
    const npm = path.join(root, 'npm.cmd')
    const marker = path.join(root, 'order.txt')
    const runner = path.resolve('scripts/windows/Invoke-AIBJDeploymentDrills.ps1')
    for (const status of [23, 0]) {
      await writeFile(npm, `@echo off\r\necho %2>> "${marker}"\r\nif "%2"=="drill:recovery" exit /b ${status}\r\nexit /b 0\r\n`)
      await writeFile(marker, '')
      const result = spawnSync('pwsh.exe', ['-NoProfile', '-File', runner, '-NpmExe', npm], {
        encoding: 'utf8', windowsHide: true, timeout: 30_000,
      })
      assert.equal(result.status, status, result.stderr)
      assert.deepEqual((await readFile(marker, 'utf8')).trim().split(/\r?\n/), ['drill:deployment:powershell', 'drill:recovery'])
    }
    const workflow = await readFile(path.resolve('.github/workflows/quality.yml'), 'utf8')
    assert.match(workflow, /Run isolated publish and recovery drills\s+shell: pwsh\s+run: \.\/scripts\/windows\/Invoke-AIBJDeploymentDrills\.ps1/)
  } finally { await rm(root, { recursive: true, force: true }) }
})
