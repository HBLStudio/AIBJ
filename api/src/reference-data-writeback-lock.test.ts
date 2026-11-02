import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { writeReferenceRecordToFeishu } from './reference-data-writeback.js'

const config = loadConfig({ NODE_ENV: 'test' })

function lockPool(failure?: 'lock' | 'read' | 'unlock') {
  const events: string[] = []
  const client = {
    query: async (sql: string) => {
      const operation = sql.includes('pg_advisory_unlock') ? 'unlock' : sql.includes('pg_advisory_lock') ? 'lock' : 'read'
      events.push(operation)
      if (operation === failure) throw new Error(`${operation}_failed`)
      return { rows: [], rowCount: 0 }
    },
    release: (destroy?: boolean) => events.push(destroy ? 'destroy' : 'release'),
  }
  const pool = {
    connect: async () => { events.push('connect'); return client },
    query: async () => { throw new Error('unpinned_pool_query') },
  } as unknown as Pool
  return { pool, events }
}

test('reference write locks, reads and unlocks on one pinned database connection', async () => {
  const { pool, events } = lockPool()
  await writeReferenceRecordToFeishu(pool, config, 'ref-lock')
  assert.deepEqual(events, ['connect', 'lock', 'read', 'unlock', 'release'])
})

test('reference write releases its lock and connection after a read failure', async () => {
  const { pool, events } = lockPool('read')
  await assert.rejects(writeReferenceRecordToFeishu(pool, config, 'ref-lock'), /read_failed/)
  assert.deepEqual(events, ['connect', 'lock', 'read', 'unlock', 'release'])
})

test('reference write releases its connection without unlocking after lock acquisition fails', async () => {
  const { pool, events } = lockPool('lock')
  await assert.rejects(writeReferenceRecordToFeishu(pool, config, 'ref-lock'), /lock_failed/)
  assert.deepEqual(events, ['connect', 'lock', 'release'])
})

test('reference write destroys a connection whose advisory lock cannot be released', async () => {
  const { pool, events } = lockPool('unlock')
  await assert.rejects(writeReferenceRecordToFeishu(pool, config, 'ref-lock'), /unlock_failed/)
  assert.deepEqual(events, ['connect', 'lock', 'read', 'unlock', 'destroy'])
})
