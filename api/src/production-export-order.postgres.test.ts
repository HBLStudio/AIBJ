import assert from 'node:assert/strict'
import test from 'node:test'
import { Client, type Pool } from 'pg'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import ExcelJS from 'exceljs'
import { loadConfig } from '../../shared/config.js'
import type { ProductionExportListOrder } from '../../shared/production-export-order.js'
import { canExportProductionInventory } from '../../shared/production-inventory-export.js'
import { loadProductionCustomExportRows, productionCustomExportAccess, registerProductionCustomExportRoutes } from './production-custom-export.js'
import { registerProductionListRoutes } from './production-order-list-routes.js'
import { PRODUCTION_TIMELINESS_COLUMNS } from '../../shared/production-custom-export.js'
import type { ProductionTimelinessColumnValues } from '../../shared/production-timeliness.js'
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

test('production list and downloaded timeliness workbook agree on the current order and final issue', {
  skip: !process.env.TEST_DATABASE_URL,
}, async () => {
  const client = new Client({ connectionString: process.env.TEST_DATABASE_URL })
  await client.connect()
  const app = Fastify()
  try {
    await client.query('BEGIN')
    for (const table of ['users', 'roles', 'role_assignments', 'auth_sessions', 'permission_policies', 'personnel_workspace_scopes', 'system_settings', 'quotes', 'production_orders', 'production_quotes', 'labor_fee_confirmations', 'supplier_contracts', 'audit_logs', 'business_record_ids']) {
      await client.query(`CREATE TEMP TABLE ${table} (LIKE public.${table} INCLUDING DEFAULTS) ON COMMIT DROP`)
    }
    await client.query("INSERT INTO users (feishu_union_id, name, is_active) VALUES ('tester', '测试业务员', true)")
    await client.query("INSERT INTO roles (code, name) VALUES ('sales', '业务员')")
    await client.query('INSERT INTO role_assignments (user_id, role_id, is_active) SELECT users.id, roles.id, true FROM users CROSS JOIN roles')
    await client.query("INSERT INTO permission_policies (role_code, workspace, action_key, effect, is_published) VALUES ('sales', 'production', 'workspace.access', 'allow', true)")
    await client.query("INSERT INTO auth_sessions (id, union_id, name, expires_at) VALUES ('timeliness-session', 'tester', '测试业务员', now() + interval '5 minutes')")
    const addOrder = async (method: string, source: string | null = null) => (await client.query<{ id: string }>(`
      INSERT INTO production_orders (quote_version, create_method, sku, order_type, salesperson_union_id, source_production_order_id)
      VALUES (1, $1, 'DEMO', '大货', 'tester', $2) RETURNING id`, [method, source])).rows[0]!.id
    const sample = await addOrder('manual')
    const bulk = await addOrder('sample_to_bulk', sample)
    const quote = (await client.query<{ id: string }>(`
      INSERT INTO production_quotes (source_base_token, source_table_id, feishu_record_id, production_order_id, contract_status)
      VALUES ('fixture', 'fixture', 'fixture', $1, '已下发') RETURNING id`, [bulk])).rows[0]!.id
    const contract = (await client.query<{ id: string }>(`
      INSERT INTO supplier_contracts (supplier_name, production_quote_id) VALUES ('测试供应商', $1) RETURNING id`, [quote])).rows[0]!.id
    const labor = (await client.query<{ id: string }>(`
      INSERT INTO labor_fee_confirmations (production_quote_id) VALUES ($1) RETURNING id`, [quote])).rows[0]!.id
    const audit = async (entity: string, id: string, action: string, day: number, before: object = {}, after: object = {}) => {
      await client.query(`INSERT INTO audit_logs (entity_type, entity_id, action, created_at, before_value, after_value, source)
        VALUES ($1, $2, $3, $4, $5, $6, 'web')`, [entity, id, action, `2026-12-${String(day).padStart(2, '0')}T01:00:00Z`, before, after])
    }
    await audit('production_order', bulk, 'production_order.confirm_order', 1, { status: '待指派跟单员' }, { workflow_status: '待确认供应商', handler_union_id: 'tester' })
    await audit('production_order', bulk, 'production_order.confirm_supplier', 1, {}, { skipLaborConfirmation: false, workflow_status: '工费确认中' })
    await audit('labor_fee_confirmation', labor, 'labor.submit_review', 3)
    await audit('supplier_contract', contract, 'contract.export', 4, { status: '未下发' }, { status: '已下发' })
    await audit('production_order', bulk, 'production_order.submit_sample_photos', 5)
    await audit('production_order', sample, 'production_order.submit_sample_photos', 8)
    let queued = Promise.resolve()
    const pool = { query: (sql: string, params?: unknown[]) => {
      const next = queued.then(() => client.query(sql, params))
      queued = next.then(() => undefined, () => undefined)
      return next
    } } as unknown as Pool
    const config = loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session', PRODUCTION_WORKSPACE_TEST_ONLY: 'false' })
    await app.register(cookie)
    await registerProductionListRoutes(app, config, pool)
    await registerProductionCustomExportRoutes(app, config, pool)
    const headers = { cookie: 'test_session=timeliness-session' }
    const fields = PRODUCTION_TIMELINESS_COLUMNS.map(({ id }) => id)
    const check = async (expected: Array<string | number | null>) => {
      const response = await app.inject({ url: '/api/production-workspace?view=all', headers })
      assert.equal(response.statusCode, 200, response.body)
      const records = response.json<{ records: Array<{ id: string; timeliness: ProductionTimelinessColumnValues }> }>().records
      const record = records.find(({ id }) => id === bulk)
      assert.ok(record)
      assert.equal(records.find(({ id }) => id === sample)?.timeliness.fullProcessDays, null)
      assert.deepEqual(fields.map((field) => {
        const value = record.timeliness[field]
        return typeof value === 'string' ? new Date(value).toISOString() : value
      }), expected.map((value) => typeof value === 'string' ? new Date(value.replace(' ', 'T') + '+08:00').toISOString() : value))
      const download = await app.inject({ method: 'POST', url: '/api/production-workspace/custom-export', headers, payload: { recordIds: [bulk], fields } })
      assert.equal(download.statusCode, 200)
      const workbook = new ExcelJS.Workbook()
      await workbook.xlsx.load(download.rawPayload as never)
      const sheet = workbook.getWorksheet('生产单')!
      assert.deepEqual(fields.map((_, index) => sheet.getCell(1, index + 1).value), PRODUCTION_TIMELINESS_COLUMNS.map(({ label }) => label))
      assert.deepEqual(fields.map((_, index) => sheet.getCell(2, index + 1).value), expected)
    }
    const supplier = '2026-12-01 09:00:00'
    await check([supplier, null, '2026-12-04 09:00:00', '2026-12-05 09:00:00', 0, null, 3, 1, 4])
    await audit('labor_fee_confirmation', labor, 'labor.update_labor', 6)
    await check([supplier, null, null, null, 0, null, null, null, null])
    await audit('supplier_contract', contract, 'contract.export', 7, { status: '已变更' }, { status: '已下发' })
    await audit('supplier_contract', contract, 'contract.export', 8, { status: '已下发' }, { status: '已下发' })
    const issue = '2026-12-07 09:00:00'
    await check([supplier, null, issue, null, 0, null, 1, null, null])
    await audit('production_order', bulk, 'production_order.submit_sample_photos', 9)
    await check([supplier, null, issue, '2026-12-09 09:00:00', 0, null, 1, 2, 8])
    await audit('production_order', bulk, 'production_order.confirm_sample', 10, {}, { sampleResult: '退回重交影像' })
    await check([supplier, null, issue, null, 0, null, 1, null, null])
  } finally {
    await app.close()
    await client.query('ROLLBACK').catch(() => undefined)
    await client.end()
  }
})
