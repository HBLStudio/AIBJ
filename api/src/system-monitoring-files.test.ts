import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { readDeploymentChecks } from './system-monitoring-files.js'
import { loadConfig } from '../../shared/config.js'

test('oversized deployment, worker and watcher files are unavailable instead of being parsed as healthy', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aibj-monitoring-files-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const statePath = path.join(root, 'deploy', 'state.json')
  const readyPath = path.join(root, 'releases', 'test-release', 'worker.ready')
  await mkdir(path.dirname(statePath), { recursive: true })
  await mkdir(path.dirname(readyPath), { recursive: true })
  const state = { releaseId: 'test-release', workerPid: 123 }
  const watcher = { status: 'healthy', consecutiveFailures: 0, releaseId: 'test-release', updatedAt: new Date().toISOString() }
  const config = loadConfig({ NODE_ENV: 'test', AIBJ_RELEASE_ID: 'test-release' })
  await writeFile(statePath, JSON.stringify({ ...state, padding: 'x'.repeat(100_000) }))
  assert.equal((await readDeploymentChecks(config, root)).find(check => check.key === 'release')?.state, 'unknown')
  await writeFile(statePath, JSON.stringify(state))
  await writeFile(`${statePath}.watch.json`, JSON.stringify({ ...watcher, padding: 'x'.repeat(100_000) }))
  await writeFile(readyPath, '123' + ' '.repeat(100_000))
  const checks = await readDeploymentChecks(config, root)
  assert.equal(checks.find(check => check.key === 'worker')?.state, 'unknown')
  assert.equal(checks.find(check => check.key === 'watcher')?.state, 'unknown')
})
