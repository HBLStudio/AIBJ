import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import { productionExportOrderSql, productionListOrderSql } from './production-list-order.js'
import { productionSortExpressions } from './production-order-list-query.js'
import { productionVisibleListExpressions } from './production-same-owner-list-policy.js'
import { productionDefaultOrderSql, productionFollowerOrderSql } from './production-pushed-at.js'

const pool = { query: async () => ({ rows: [] }) } as unknown as Pool
const base = { pool, session: { userId: null, unionId: 'tester' }, values: [] as Array<string | number | string[]> }

test('exports and lists share role defaults and personal-view default ordering', async () => {
  for (const roles of [[], ['sales'], ['order_follower'], ['design_dev'], ['workspace_reader'], ['super_admin'], ['sales', 'order_follower']]) {
    for (const personalView of [false, true]) {
      const expected = !personalView && roles.length === 1 && roles[0] === 'order_follower' ? productionFollowerOrderSql : productionDefaultOrderSql
      assert.equal(await productionExportOrderSql({ ...base, roles, listOrder: { sorts: [], personalView } }), expected)
    }
  }
  assert.equal(await productionExportOrderSql({ ...base, roles: ['sales'], listOrder: undefined }), null)
})

test('export ordering supports every registered visible field, both directions and three-level ties', async () => {
  const roles = new Set(['order_follower'])
  for (const field of Object.keys(productionSortExpressions)) {
    if (['confirmedLaborFee', 'supplierNote'].includes(field)) continue
    for (const direction of ['asc', 'desc'] as const) {
      const sorts = [{ field, direction }]
      assert.equal(await productionExportOrderSql({ ...base, roles, listOrder: { sorts, personalView: false } }), productionListOrderSql({ sorts, roles, personalView: false, baseCanSeeSupplier: true, columns: productionVisibleListExpressions(true, 'FALSE') }))
    }
  }
  const sorts = [{ field: 'orderType', direction: 'asc' }, { field: 'createdAt', direction: 'desc' }, { field: 'pushedAt', direction: 'asc' }] as const
  const sql = await productionExportOrderSql({ ...base, roles, listOrder: { sorts, personalView: true } })
  assert.ok(sql!.endsWith('po.created_at DESC NULLS LAST, production_push_order.created_at ASC NULLS LAST, po.id ASC'))
})

test('export ordering rejects unknown, duplicate, hidden and malformed sort fields', async () => {
  for (const listOrder of [
    null, {}, { sorts: [], personalView: 'yes' },
    { sorts: [{ field: 'unknown', direction: 'asc' }], personalView: false },
    { sorts: [{ field: '__proto__', direction: 'asc' }], personalView: false },
    { sorts: [{ field: 'createdAt', direction: 'sideways' }], personalView: false },
    { sorts: Array(2).fill({ field: 'createdAt', direction: 'asc' }), personalView: false },
    { sorts: Array(4).fill({ field: 'createdAt', direction: 'asc' }), personalView: false },
  ]) await assert.rejects(productionExportOrderSql({ ...base, roles: ['sales'], listOrder }), /invalid_production_sort_field/)
  await assert.rejects(productionExportOrderSql({ ...base, roles: ['sales'], listOrder: { sorts: [{ field: 'supplier', direction: 'asc' }], personalView: false } }), /production_supplier_forbidden/)
  const sql = await productionExportOrderSql({ ...base, roles: ['sales'], listOrder: { sorts: [{ field: 'followerSku', direction: 'asc' }], personalView: false } })
  assert.ok(sql!.includes("CASE WHEN FALSE OR current_pq.contract_status IN ('已下发', '已变更')"))
})
