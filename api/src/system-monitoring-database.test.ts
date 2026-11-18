import assert from 'node:assert/strict'
import test from 'node:test'
import { readMonitoringDatabase } from './system-monitoring-database.js'

test('a failed diagnostic rollback destroys the connection instead of returning an open transaction', async () => {
  let destroyed = false
  const pool = {
    connect: async () => ({
      query: async (sql: string) => {
        if (sql === 'ROLLBACK') throw new Error('connection lost')
        if (sql.includes('pg_stat_activity')) throw new Error('diagnostic failure')
        return { rows: [] }
      },
      release: (destroy: boolean) => { destroyed = destroy },
    }),
  } as never
  const result = await readMonitoringDatabase(pool)
  assert.equal(result.database.state, 'problem')
  assert.equal(result.tasks, null)
  assert.equal(destroyed, true)
})
