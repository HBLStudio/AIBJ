import assert from 'node:assert/strict'
import test from 'node:test'
import { clearDepartedSupplierPurchaser } from './supplier-purchaser-departure.js'

const config = { WEB_BASE_URL: 'https://app.example.test' }

test('clears departed purchaser assignments and queues deduplicated notices for active editors', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  let notification = 0
  const query = async (sql: string, params?: unknown[]) => {
    queries.push({ sql, params })
    if (sql.includes('FROM users WHERE feishu_union_id')) return { rows: [{ id: 'departed-user' }] }
    if (sql.includes('FROM reference_records') && sql.includes('FOR UPDATE')) return { rows: [
      { id: 'supplier-1', business_id: 'S-1', payload: { fields: { 供应商名称: '甲供应商', 采购员: 'on_departed' } }, source_version: 4 },
    ] }
    if (sql.includes('SELECT DISTINCT u.feishu_union_id')) return { rows: [{ union_id: 'on_editor' }, { union_id: 'on_manager' }] }
    if (sql.includes('INSERT INTO notifications')) return { rows: [{ id: `notification-${++notification}` }] }
    if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: 'outbox-1' }] }
    return { rows: [], rowCount: 1 }
  }
  const pool = { connect: async () => ({ query, release() {} }) }

  assert.equal(await clearDepartedSupplierPurchaser(pool as never, config, { unionId: 'on_departed', name: '离职采购员' }), 1)
  const update = queries.find((item) => item.sql.includes('UPDATE reference_records'))
  assert.equal(JSON.parse(String(update?.params?.[1])).fields.采购员, null)
  assert.equal(queries.filter((item) => item.sql.includes('INSERT INTO audit_logs')).length, 1)
  assert.equal(queries.filter((item) => item.sql.includes('INSERT INTO notifications')).length, 2)
  const audience = queries.find(item => item.sql.includes('SELECT DISTINCT u.feishu_union_id'))!.sql
  assert.match(audience, /AND NOT \(EXISTS/)
  assert.match(audience, /ra\.is_active = true AND r\.code = 'sales'/)
  const jobs = queries.filter((item) => item.sql.includes('INSERT INTO jobs'))
  assert.equal(jobs.filter((item) => item.params?.[1] === 'feishu.notification.supplier.roster').length, 2)
  assert.equal(jobs.filter((item) => item.params?.[1] === 'feishu.reference.write').length, 1)
  assert.equal(queries.at(-1)?.sql, 'COMMIT')
})

test('does not notify or write when no supplier row refers to the departed purchaser', async () => {
  const queries: string[] = []
  const query = async (sql: string) => { queries.push(sql); return { rows: sql.includes('FROM users WHERE feishu_union_id') ? [{ id: 'departed-user' }] : [] } }
  const pool = { connect: async () => ({ query, release() {} }) }

  assert.equal(await clearDepartedSupplierPurchaser(pool as never, config, { unionId: 'on_departed', name: '离职采购员' }), 0)
  assert.equal(queries.some((sql) => sql.includes('UPDATE reference_records') || sql.includes('INSERT INTO notifications')), false)
  assert.equal(queries.at(-1), 'COMMIT')
})
