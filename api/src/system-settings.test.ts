import assert from 'node:assert/strict'
import test from 'node:test'
import {
  SALES_QUOTE_URGENT_DAILY_LIMIT_DEFAULT,
  SALES_QUOTE_URGENT_DAILY_LIMIT_KEY,
  listSystemSettings,
  parseIntegerSetting,
  setIntegerSystemSetting,
} from './system-settings.js'

test('parseIntegerSetting accepts integers in range and falls back otherwise', () => {
  assert.equal(parseIntegerSetting(2, 2, 0, 99), 2)
  assert.equal(parseIntegerSetting(0, 2, 0, 99), 0)
  assert.equal(parseIntegerSetting(99, 2, 0, 99), 99)
  assert.equal(parseIntegerSetting(100, 2, 0, 99), 2)
  assert.equal(parseIntegerSetting(-1, 2, 0, 99), 2)
  assert.equal(parseIntegerSetting('3', 2, 0, 99), 3)
  assert.equal(parseIntegerSetting(1.5, 2, 0, 99), 2)
  assert.equal(parseIntegerSetting('x', 2, 0, 99), 2)
  assert.equal(parseIntegerSetting(null, 2, 0, 99), 2)
})

test('listSystemSettings fills catalog defaults when the row is missing', async () => {
  const pool = {
    query: async () => ({ rows: [] }),
  }
  const settings = await listSystemSettings(pool)
  assert.equal(settings.length, 1)
  assert.equal(settings[0]?.key, SALES_QUOTE_URGENT_DAILY_LIMIT_KEY)
  assert.equal(settings[0]?.label, '业务员每日可加急次数')
  assert.equal(settings[0]?.value, SALES_QUOTE_URGENT_DAILY_LIMIT_DEFAULT)
  assert.equal(settings[0]?.min, 0)
  assert.equal(settings[0]?.max, 99)
})

test('setIntegerSystemSetting writes jsonb and a UUID audit entity id', async () => {
  const calls: Array<{ sql: string; values?: unknown[] }> = []
  const pool = {
    query: async (sql: string, values?: unknown[]) => {
      calls.push({ sql, values })
      if (sql.includes('SELECT value FROM system_settings')) return { rows: [{ value: 2 }] }
      return { rows: [] }
    },
  }
  const value = await setIntegerSystemSetting(pool, {
    key: SALES_QUOTE_URGENT_DAILY_LIMIT_KEY,
    value: 4,
    actorUserId: 'admin-id',
  })
  assert.equal(value, 4)
  const write = calls.find((item) => item.sql.includes('INSERT INTO system_settings'))
  assert.equal(write?.values?.[0], SALES_QUOTE_URGENT_DAILY_LIMIT_KEY)
  assert.equal(write?.values?.[1], '4')
  assert.equal(write?.values?.[2], 'admin-id')
  const audit = calls.find((item) => item.sql.includes("INSERT INTO audit_logs") && item.sql.includes("system_settings.update"))
  assert.match(String(audit?.values?.[1]), /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i)
  assert.deepEqual(audit?.values?.[2], { key: SALES_QUOTE_URGENT_DAILY_LIMIT_KEY, value: 2 })
  assert.deepEqual(audit?.values?.[3], { key: SALES_QUOTE_URGENT_DAILY_LIMIT_KEY, value: 4 })
})

test('setIntegerSystemSetting rejects unknown keys and out-of-range values', async () => {
  const pool = { query: async () => ({ rows: [] }) }
  await assert.rejects(() => setIntegerSystemSetting(pool, { key: 'unknown', value: 1, actorUserId: null }), /admin_setting_unknown/)
  await assert.rejects(() => setIntegerSystemSetting(pool, { key: SALES_QUOTE_URGENT_DAILY_LIMIT_KEY, value: 100, actorUserId: null }), /admin_setting_invalid/)
})
