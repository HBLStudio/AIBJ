import assert from 'node:assert/strict'
import process from 'node:process'
import test from 'node:test'
import { runRecoveryDrill } from './recovery-drill.mjs'

test('restarts the committed API and Worker before resolving an interrupted transition', {
  skip: process.platform !== 'win32',
  timeout: 90000,
}, async () => {
  const result = await runRecoveryDrill({ committedTransition: true })
  assert.equal(result.committedTransitionRecovered, true)
})

test('keeps the recovered active release when the previous API cannot drain', {
  skip: process.platform !== 'win32',
  timeout: 90000,
}, async () => {
  const result = await runRecoveryDrill({ committedTransition: true, blockedPrevious: true })
  assert.equal(result.committedTransitionRecovered, true)
})

test('does not start a transition target whose port differs from the committed state', {
  skip: process.platform !== 'win32',
  timeout: 90000,
}, async () => {
  const result = await runRecoveryDrill({ committedTransition: true, mismatchedCommittedPort: true })
  assert.equal(result.mismatchedCommittedPortRejected, true)
})

test('continues an interrupted rollback after the target API starts draining and returns 503', {
  skip: process.platform !== 'win32',
  timeout: 120000,
}, async () => {
  const result = await runRecoveryDrill({ committedTransition: true, interruptedRollback: true })
  assert.equal(result.interruptedRollbackContinued, true)
})
