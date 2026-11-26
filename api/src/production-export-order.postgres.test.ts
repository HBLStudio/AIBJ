import assert from 'node:assert/strict'
import test from 'node:test'
import { Client, type Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import type { ProductionExportListOrder } from '../../shared/production-export-order.js'
import { canExportProductionInventory } from '../../shared/production-inventory-export.js'
import { loadProductionCustomExportRows, productionCustomExportAccess } from './production-custom-export.js'
import { loadProductionInventoryExportRows } from './production-inventory-export.js'
import { productionListOrderSql } from './production-list-order.js'
import { productionListFromSql } from './production-order-list-query.js'
import { productionPushedAtSql } from './production-pushed-at.js'
import { productionVisibleListExpressions } from './production-same-owner-list-policy.js'
import { TEST_RECORD_OWNER_UNION_ID } from '../../shared/test-records.js'

test('real list SQL and both export queries agree across roles, pages, ties, missing assignment times and manual sorts', {
  skip: !process.env.TEST_DATABASE_URL,
}, async () => {
  const client = new Client({ connectionString: process.env.TEST_DATABASE_URL })
  await client.connect()
  const config = loadConfig({ NODE_ENV: 'test', PRODUCTION_WORKSPACE_TEST_ONLY: 'false' })
  const ids = Array.from({ length: 5 }, (_, index) => `11111111-1111-4111-8111-${String(index + 1).padStart(12, '0')}`)
  try {
    await client.query('BEGIN')
    // Copy migrated structures; all fixtures and writes remain transaction-local.
    for (const table of ['users', 'quotes', 'production_orders', 'production_quotes', 'labor_fee_confirmations', 'supplier_contracts', 'audit_logs', 'business_record_ids']) {
      await client.query(`CREATE TEMP TABLE ${table} (LIKE public.${table} INCLUDING DEFAULTS) ON COMMIT DROP`)
    }
    for (const [index, id] of ids.entries()) {
      await client.query(`INSERT INTO production_orders (id, quote_version, create_method, sku, order_type, workflow_status, salesperson_union_id, handler_union_id, payload, created_at)
        VALUES ($1, 1, 'manual', $2, $3, '待确认供应商', 'tester', 'tester', $4::jsonb, $5)`,
      [id, `SKU-${index}`, index % 2 ? '样品' : '大货', JSON.stringify({ followerSku: `SKU-${index}`, orderQuantity: 1 }), index < 3 ? '2026-11-21T00:00:00Z' : '2026-11-22T00:00:00Z'])
      await client.query(`INSERT INTO business_record_ids (module, record_id, business_date, serial, business_id) VALUES ('production', $1, '2026-11-23', $2, $3)`, [id, index + 1, `SC20261123${String(index + 1).padStart(4, '0')}`])
      if (index < 4) await client.query(`INSERT INTO audit_logs (action, entity_type, entity_id, source, before_value, after_value, created_at)
        VALUES ('production_order.confirm_order', 'production_order', $1, 'web', '{"status":"待指派跟单员"}', '{"workflow_status":"待确认供应商","handler_union_id":"tester"}', $2)`, [id, `2026-11-23T0${4 - index}:00:00Z`])
    }
    const pool = { query: client.query.bind(client) } as unknown as Pool
    for (const role of ['order_follower', 'design_dev', 'workspace_reader', 'sales']) {
      const roles = new Set([role])
      const baseCanSeeSupplier = role !== 'sales'
      const columns = productionVisibleListExpressions(baseCanSeeSupplier, 'FALSE')
      const scenarios: ProductionExportListOrder[] = [
        { sorts: [], personalView: false }, { sorts: [], personalView: true },
        { sorts: [{ field: 'createdAt', direction: 'asc' }], personalView: false },
        { sorts: [{ field: 'pushedAt', direction: 'desc' }], personalView: true },
        { sorts: [{ field: 'orderType', direction: 'asc' }, { field: 'createdAt', direction: 'desc' }, { field: 'businessSku', direction: 'asc' }], personalView: false },
      ]
      for (const listOrder of scenarios) {
        const order = productionListOrderSql({ sorts: listOrder.sorts, roles, personalView: listOrder.personalView, baseCanSeeSupplier, columns })
        const listIds: string[] = []
        for (const offset of [0, 2, 4]) {
          const page = await client.query(`SELECT po.id, ${productionPushedAtSql} AS pushed_at FROM ${productionListFromSql} ORDER BY ${order} LIMIT 2 OFFSET $1`, [offset])
          listIds.push(...page.rows.map((row) => row.id))
        }
        assert.equal(new Set(listIds).size, 5)
        if (!listOrder.sorts.length) {
          assert.deepEqual(listIds, role === 'order_follower' && !listOrder.personalView ? ids : [ids[4], ids[3], ids[2], ids[1], ids[0]])
        }
        // Select the later page first and omit one row: exports must retain all
        // selected pages in current list order, independently of click order.
        const selected = [listIds[4]!, listIds[1]!, listIds[0]!]
        const expected = listIds.filter((id) => selected.includes(id))
        const input = { recordIds: selected, roles, unionId: 'tester', listOrder }
        const custom = await loadProductionCustomExportRows(pool, config, { ...input, fields: ['recordId'], access: productionCustomExportAccess(roles) })
        const businessId = (id: string) => `SC20261123${String(ids.indexOf(id) + 1).padStart(4, '0')}`
        assert.deepEqual(custom.map((cells) => cells[0]), expected.map(businessId), `${role}:${JSON.stringify(listOrder)}`)
        if (canExportProductionInventory(roles)) {
          const inventory = await loadProductionInventoryExportRows(pool, config, input)
          assert.deepEqual(inventory.map((row) => row.sku), expected.map((id) => `SKU-${ids.indexOf(id)}`))
        }
      }
    }
    const inaccessible = { recordIds: [ids[0]!, '22222222-2222-4222-8222-222222222222'], roles: ['order_follower'], unionId: 'tester', listOrder: { sorts: [], personalView: false } }
    await assert.rejects(loadProductionInventoryExportRows(pool, config, inaccessible), /production_inventory_export_record_forbidden/)
    await assert.rejects(loadProductionCustomExportRows(pool, config, { ...inaccessible, fields: ['recordId'], access: productionCustomExportAccess(['workspace_reader']) }), /production_custom_export_record_forbidden/)
  } finally {
    await client.query('ROLLBACK').catch(() => undefined)
    await client.end()
  }
})

test('real custom export SQL preserves same-owner supplier access, legacy handler fallback and scope isolation', {
  skip: !process.env.TEST_DATABASE_URL,
}, async () => {
  const client = new Client({ connectionString: process.env.TEST_DATABASE_URL })
  await client.connect()
  const config = loadConfig({ NODE_ENV: 'test', PRODUCTION_WORKSPACE_TEST_ONLY: 'false' })
  const ids = Array.from({ length: 5 }, (_, index) => `33333333-3333-4333-8333-${String(index + 1).padStart(12, '0')}`)
  const actor = 'export-same-owner'
  const roles = new Set(['sales'])
  const actionKeys = new Set(['production.order.edit_sales'])
  const access = productionCustomExportAccess(roles, actionKeys, { role: 'order_follower', actionKeys: new Set(['production.order.edit_follower']) })
  try {
    await client.query('BEGIN')
    for (const table of ['users', 'quotes', 'production_orders', 'production_quotes', 'labor_fee_confirmations', 'supplier_contracts', 'audit_logs', 'business_record_ids']) {
      await client.query(`CREATE TEMP TABLE ${table} (LIKE public.${table} INCLUDING DEFAULTS) ON COMMIT DROP`)
    }
    for (const [index, id] of ids.entries()) {
      await client.query(`INSERT INTO production_orders (id, quote_version, create_method, sku, order_type, workflow_status, salesperson_union_id, handler_union_id, payload)
        VALUES ($1, 1, 'manual', $2, '大货', '待确认供应商', $3, $4, $5::jsonb)`, [id, `BUSINESS-${index}`,
        index === 3 ? 'other-sales' : actor,
        index === 1 ? 'other-follower' : index === 2 ? '' : actor,
        JSON.stringify({ handlerId: actor, followerSku: `FOLLOWER-${index}`, supplier: `供应商${index}`,
          supplierUnitPrice: index === 0 ? 0 : index + 10, importedTotal: index === 0 ? '0' : String(index + 20),
          ...(index === 4 ? { testRecordOwnerUnionId: TEST_RECORD_OWNER_UNION_ID } : {}),
        }),
      ])
    }
    const pool = { query: client.query.bind(client) } as unknown as Pool
    const result = await loadProductionCustomExportRows(pool, config, {
      recordIds: ids.slice(0, 3), fields: ['sku', 'supplier', 'supplierUnitPrice', 'importedTotal'],
      roles, unionId: actor, access,
    })
    assert.deepEqual(result, [
      ['FOLLOWER-0', '供应商0', '0', '0'],
      ['BUSINESS-1', '', '', ''],
      ['FOLLOWER-2', '供应商2', '12', '22'],
    ])
    const dualRoles = new Set(['sales', 'order_follower'])
    const dualAccess = productionCustomExportAccess(dualRoles, new Set(['production.order.edit_sales', 'production.order.edit_follower']))
    assert.deepEqual(await loadProductionCustomExportRows(pool, config, {
      recordIds: [ids[3]!], fields: ['sku', 'supplier', 'supplierUnitPrice'], roles: dualRoles, unionId: actor, access: dualAccess,
    }), [['BUSINESS-3', '', '']])
    await assert.rejects(loadProductionCustomExportRows(pool, config, {
      recordIds: [ids[0]!, ids[4]!], fields: ['supplier'], roles, unionId: actor, access,
    }), /production_custom_export_record_forbidden/)
  } finally {
    await client.query('ROLLBACK').catch(() => undefined)
    await client.end()
  }
})
