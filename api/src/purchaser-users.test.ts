import test from 'node:test'
import assert from 'node:assert/strict'
import { findValidSupplierRoster, listPurchaserUsers, listSupplierRoster, listValidSupplierRoster } from './purchaser-users.js'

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

function rosterPool(rows: Array<Record<string, unknown>>) {
  return {
    async query() {
      return { rows }
    },
  }
}

test('valid supplier resolver returns one usable row for a unique assignment', async () => {
  const rows = [{
    payload: { fields: { 供应商名称: '供应商甲', 采购员: 'on-buyer' } },
    purchaser_union_id: 'on-buyer',
    purchaser_name: '采购员甲',
  }]
  const pool = rosterPool(rows)
  assert.deepEqual(await listValidSupplierRoster(pool), [{
    name: '供应商甲',
    purchaserUnionId: 'on-buyer',
    purchaserName: '采购员甲',
    purchaserAvatarUrl: null,
    leadTimeDays: 20,
  }])
  assert.deepEqual(await findValidSupplierRoster(pool, ' 供应商甲 '), {
    name: '供应商甲',
    purchaserUnionId: 'on-buyer',
    purchaserName: '采购员甲',
    purchaserAvatarUrl: null,
    leadTimeDays: 20,
  })
})

test('valid supplier resolver collapses duplicate rows assigned to the same purchaser', async () => {
  const rows = [
    { payload: { fields: { 供应商名称: '重复供应商', 采购员: 'on-buyer' } }, purchaser_union_id: 'on-buyer', purchaser_name: '采购员甲' },
    { payload: { fields: { 供应商名称: '重复供应商', 采购员: 'on-buyer' } }, purchaser_union_id: 'on-buyer', purchaser_name: '采购员甲' },
  ]
  const valid = await listValidSupplierRoster(rosterPool(rows))
  assert.equal(valid.length, 1)
  assert.equal(valid[0]?.name, '重复供应商')
  assert.equal(valid[0]?.purchaserUnionId, 'on-buyer')
})

test('valid supplier resolver excludes a supplier whose duplicate rows have conflicting purchasers', async () => {
  const rows = [
    { payload: { fields: { 供应商名称: '冲突供应商', 采购员: 'on-buyer-a' } }, purchaser_union_id: 'on-buyer-a', purchaser_name: '采购员甲' },
    { payload: { fields: { 供应商名称: '冲突供应商', 采购员: 'on-buyer-b' } }, purchaser_union_id: 'on-buyer-b', purchaser_name: '采购员乙' },
  ]
  assert.deepEqual(await listValidSupplierRoster(rosterPool(rows)), [])
  assert.equal(await findValidSupplierRoster(rosterPool(rows), '冲突供应商'), null)
})
