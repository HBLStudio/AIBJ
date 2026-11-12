import assert from 'node:assert/strict'
import test from 'node:test'
import { Client } from 'pg'
import { productionFollowerSkuPresentSql } from './production-order-list-query.js'
import { productionVisibleListExpressions } from './production-same-owner-list-policy.js'
import { mapProductionListRow, type ProductionListRow } from './production-order-list-map.js'

test('readonly PostgreSQL computes presence before masking; query-to-list mapping preserves zero and permissions', {
  skip: !process.env.TEST_DATABASE_URL,
}, async () => {
  const client = new Client({ connectionString: process.env.TEST_DATABASE_URL })
  await client.connect()
  try {
    await client.query('BEGIN READ ONLY')
    const samples = [
      [{}, false, ''],
      [{ followerSku: '' }, false, ''],
      [{ followerSku: ' \t\r\n ' }, false, '\t\r\n'],
      [{ followerSku: '0' }, true, '0'],
      [{ followerSku: 'SECRET' }, true, 'SECRET'],
      [{ fields: { 'SKU(跟单提供)': 'LEGACY' } }, true, 'LEGACY'],
    ] as const
    for (const [payload, present, raw] of samples) {
      for (const contractStatus of [null, '未下发', '已下发', '已变更']) {
        for (const canSeeSupplier of [false, true]) {
          const expressions = productionVisibleListExpressions(canSeeSupplier, 'FALSE')
          const result = await client.query<{ follower_sku: string; follower_sku_present: boolean }>(`
            SELECT ${expressions.followerSku.expression} AS follower_sku,
                   ${productionFollowerSkuPresentSql} AS follower_sku_present
              FROM (SELECT $1::jsonb AS payload) po
              CROSS JOIN (SELECT $2::text AS contract_status) current_pq`, [JSON.stringify(payload), contractStatus])
          const value = result.rows[0]
          const visible = canSeeSupplier || ['已下发', '已变更'].includes(contractStatus ?? '')
          assert.equal(value.follower_sku_present, present)
          assert.equal(value.follower_sku, visible ? raw : '')
          const mapped = mapProductionListRow({
            ...value, id: 'constructed', business_sku: 'BUSINESS', sku: 'BUSINESS',
            payload_sku: null, quote_sku: null, product_images: [], list_payload: {},
            contract_status: contractStatus, create_method: 'manual', order_type: '大货',
            salesperson_union_id: 'sales', handler_union_id: 'follower',
          } as ProductionListRow, {
            roles: new Set(canSeeSupplier ? ['order_follower'] : ['sales']),
            actionKeys: new Set(), unionId: 'sales', canSeeSupplier, canSeeConfirmedLaborFee: false,
          })
          assert.equal(mapped.followerSkuHidden, !visible && present)
          if (!visible) {
            assert.equal(mapped.followerSku, null)
            assert.ok(!JSON.stringify(mapped).includes('SECRET'))
            assert.ok(!JSON.stringify(mapped).includes('LEGACY'))
          }
        }
      }
    }
  } finally {
    await client.query('ROLLBACK').catch(() => undefined)
    await client.end()
  }
})
