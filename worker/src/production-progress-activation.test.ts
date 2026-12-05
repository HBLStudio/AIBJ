import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rmdir, unlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { productionProgressActivation } from './production-progress-activation.js'

test('progress starts only once the active worker is committed and its predecessor drains', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aibj-progress-activation-'))
  const directory = path.join(root, 'deploy')
  const stateFile = path.join(directory, 'state.json')
  const transitionFile = `${stateFile}.transition.json`
  const canStart = productionProgressActivation(root, 'candidate', 22)
  await mkdir(directory)
  try {
    assert.equal(canStart(), false)
    await writeFile(stateFile, JSON.stringify({ releaseId: 'old', workerPid: 11 }))
    assert.equal(canStart(), false)
    await writeFile(transitionFile, '{}')
    await writeFile(stateFile, JSON.stringify({ releaseId: 'candidate', workerPid: 22 }))
    assert.equal(canStart(), false)
    await unlink(transitionFile)
    assert.equal(canStart(), true)
    await writeFile(stateFile, JSON.stringify({ releaseId: 'candidate', workerPid: 33 }))
    assert.equal(canStart(), false)
  } finally {
    await unlink(transitionFile).catch(() => undefined)
    await unlink(stateFile).catch(() => undefined)
    await rmdir(directory)
    await rmdir(root)
  }
})
