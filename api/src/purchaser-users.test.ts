import test from 'node:test'
import assert from 'node:assert/strict'
import { listPurchaserUsers, listSupplierRoster } from './purchaser-users.js'

test('purchaser directory keeps qualified users separate from assigned user labels', async () => {
  const calls: Array<{ sql: string; params?: unknown[] }> = []
  const pool = {
    async query(sql: string, params?: unknown[]) {
      calls.push({ sql, params })
      if (calls.length === 1) {
        return { rows: [{ union_id: 'on_buyer', name: '采购员甲', avatar_url: null }] }
      }
      return { rows: [{ union_id: 'on_legacy', name: '黄素君' }] }
    },
  }

  const result = await listPurchaserUsers(pool)

  assert.deepEqual(result.users, [{ unionId: 'on_buyer', name: '采购员甲', avatarUrl: null }])
  assert.deepEqual(result.labels, { on_legacy: '黄素君' })
  assert.match(calls[1]?.sql ?? '', /reference_records/)
  assert.deepEqual(calls[1]?.params, ['供应商花名册'])
})

test('supplier roster exposes configured and legacy-derived lead times', async () => {
  const pool = {
    async query() {
      return { rows: [
        { payload: { fields: { 供应商名称: '军盛黄铜', 货期: 20 } }, purchaser_union_id: 'on_buyer', purchaser_name: '采购员甲' },
        { payload: { fields: { 供应商名称: '军盛纯银' } }, purchaser_union_id: 'on_buyer', purchaser_name: '采购员甲' },
        { payload: { fields: { 供应商名称: '军盛白银' } }, purchaser_union_id: 'on_buyer', purchaser_name: '采购员甲' },
      ] }
    },
  }
  const roster = await listSupplierRoster(pool)
  assert.deepEqual(roster.map((row) => [row.name, row.leadTimeDays]), [
    ['军盛黄铜', 20], ['军盛纯银', 20], ['军盛白银', 25],
  ])
})
