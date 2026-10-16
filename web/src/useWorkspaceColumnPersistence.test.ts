import assert from 'node:assert/strict'
import test from 'node:test'
import { createDebouncedPreferenceWriter } from './useWorkspaceColumnPersistence'

test('coalesces rapid preference changes and flushes the latest value on navigation', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const writes: string[] = []
  const writer = createDebouncedPreferenceWriter((value) => writes.push(value))
  writer.schedule('first')
  t.mock.timers.tick(200)
  writer.schedule('second')
  t.mock.timers.tick(249)
  assert.deepEqual(writes, [])
  t.mock.timers.tick(1)
  assert.deepEqual(writes, ['second'])
  writer.schedule('last')
  writer.flush()
  t.mock.timers.tick(300)
  assert.deepEqual(writes, ['second', 'last'])
})

test('storage failures do not escape into workspace rendering or unmount', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const writer = createDebouncedPreferenceWriter(() => { throw new Error('QuotaExceededError') })
  writer.schedule('preferences')
  assert.doesNotThrow(() => t.mock.timers.tick(250))
  writer.schedule('latest')
  assert.doesNotThrow(writer.flush)
})
