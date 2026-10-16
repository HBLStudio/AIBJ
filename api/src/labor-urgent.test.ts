import assert from 'node:assert/strict'
import test from 'node:test'
import { enqueueLaborUrgentNotifications } from './labor-urgent.js'

function mockPool() {
  const calls: Array<{ sql: string; values?: unknown[] }> = []
  return {
    calls,
    query: async (sql: string, values?: unknown[]) => {
      calls.push({ sql, values })
      if (sql.includes('FROM audit_logs')) return { rows: [{ id: 'audit-urgent' }] }
      return { rows: [{ id: `row-${calls.length}` }] }
    },
  }
}

test('enqueueLaborUrgentNotifications writes Feishu jobs for bosses except the operator', async () => {
  const pool = mockPool()
  await enqueueLaborUrgentNotifications(pool, {
    operatorUnionId: 'boss-1',
    operatorName: '黄晓玲',
    laborId: 'labor-1',
    actionUrl: 'http://127.0.0.1:5174/labor-fee/recv-1',
    extraUnionIds: ['boss-1', 'boss-2', ''],
  })
  const notifications = pool.calls.filter((item) => item.sql.includes('INSERT INTO notifications'))
  assert.equal(notifications.length, 1)
  assert.equal(notifications[0]!.values?.[0], 'boss-2')
  assert.equal(notifications[0]!.values?.[1], '黄晓玲 催促尽快审核该工费。')
  assert.equal(notifications[0]!.values?.[2], 'labor-1')
  assert.match(String(notifications[0]!.values?.[4]), /^labor\.urgent:labor-1:audit-urgent:/)
  assert.doesNotMatch(notifications[0]!.sql, /feishu_message_id = NULL/)
  assert.equal(pool.calls.some((item) => item.sql.includes('INSERT INTO jobs') && item.values?.[1] === 'feishu.notification.labor.urgent'), true)
})
