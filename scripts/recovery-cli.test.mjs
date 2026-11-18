/* global process */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, rm, symlink } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

test('the recovery drill CLI really executes when invoked through a workspace directory junction', async () => {
  const temporary = await mkdtemp(path.join(os.tmpdir(), 'aibj-recovery-cli-'))
  try {
    const alias = path.join(temporary, 'workspace')
    await symlink(path.resolve(import.meta.dirname, '..'), alias, process.platform === 'win32' ? 'junction' : 'dir')
    const result = spawnSync(process.execPath, [path.join(alias, 'scripts/recovery-drill.mjs')], {
      encoding: 'utf8', windowsHide: true, timeout: 180_000,
    })
    assert.equal(result.status, 0, result.stderr)
    assert.ok(result.stdout.trim(), 'zero exit without running the recovery drill is not a pass')
    const summary = JSON.parse(result.stdout)
    assert.equal(summary.releaseId, 'recovery-drill')
    assert.ok(summary.apiPid > 0)
    assert.ok(summary.workerPid > 0)
  } finally {
    // Remove only the junction itself, never recurse into its repository target.
    await rm(path.join(temporary, 'workspace'), { force: true })
    await rm(temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})
