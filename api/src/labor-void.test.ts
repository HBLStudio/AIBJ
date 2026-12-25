import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { loadConfig } from '../../shared/config.js'
import {
  canBatchUpdateLaborFinalResults,
  laborActionAllowed,
  laborActionDenial,
  laborCanLinkRelatedQuote,
  laborEditAllowed,
  laborFieldsSaveAllowed,
  laborIsUrgent,
  laborRequirementsEditAllowed,
  laborSkuEditAllowed,
  LABOR_WORKSPACE_ACTIONS,
} from '../../shared/labor-actions.js'
import { displayLaborStatus, normalizeLaborStatusValue } from '../../shared/workspace-status-labels.js'
import { registerLaborListRoutes } from './labor-list-routes.js'
import { loadVisibleLaborRows, type LaborQueryRow } from './labor-workspace-access.js'
import { mapLaborList } from './labor-workspace-map.js'
import { applyLaborAction } from './labor-actions.js'
import { saveLaborFields } from './labor-field-save.js'
import { applyLaborBatchFinalResult } from './labor-batch-final-results.js'
import { increaseLaborFee } from './labor-increase.js'
import { laborCanSync } from './labor-sync-utils.js'

test('labor void status labels and permissions block every write and workflow action', () => {
  assert.equal(displayLaborStatus('已作废'), '已作废')
  assert.equal(normalizeLaborStatusValue('已作废'), '已作废')
  assert.equal(laborIsUrgent('已作废', '2026-12-25T00:00:00.000Z'), false)

  const roleCombos = [
    ['quoter'],
    ['design_dev'],
    ['boss'],
    ['super_admin'],
    ['quoter', 'boss', 'super_admin'],
  ]
  const actor = { actorUnionId: 'on-quoter', assignedQuoterUnionId: 'on-quoter', legacyLaborId: 'legacy-1', directDesignDevEntry: true }

  for (const roles of roleCombos) {
    assert.equal(canBatchUpdateLaborFinalResults(roles, '已作废'), false)
    assert.equal(laborEditAllowed(roles, '已作废', actor), false)
    assert.equal(laborRequirementsEditAllowed(roles, '已作废', actor), false)
    assert.equal(laborSkuEditAllowed(roles, '已作废', actor), false)
    assert.equal(laborFieldsSaveAllowed(roles, '已作废', ['生产要求', '最终价格', 'SKU'], actor), false)
    assert.equal(laborCanLinkRelatedQuote(roles, '已作废', actor), false)
    assert.equal(laborCanSync(roles, '已作废', actor), false)
    for (const action of LABOR_WORKSPACE_ACTIONS) {
      assert.equal(laborActionAllowed(roles, action, '已作废', actor), false, `${roles.join(',')} should not perform ${action}`)
    }
    assert.equal(laborActionDenial(roles, 'submit_review', '已作废', actor), 'labor_status_mismatch')
    assert.equal(laborActionDenial(roles, 'approve', '已作废', actor), 'labor_status_mismatch')
    assert.equal(laborActionDenial(roles, 'withdraw_approval', '已作废', actor), 'labor_status_mismatch')
    assert.equal(laborActionDenial(roles, 'increase_labor', '已作废', actor), 'labor_status_mismatch')
  }
  // workspace_editor retains cross-stage field maintenance without workflow powers.
  for (const action of LABOR_WORKSPACE_ACTIONS.filter((item) => item !== 'save')) {
    assert.equal(laborActionAllowed(['workspace_editor'], action, '已作废', actor), false)
  }
})

test('labor void status, view and select-all retain quoter scope and use production void projection', async () => {
  for (const query of ['?status=已作废', '?category=voided', '?category=voided&idsOnly=1']) {
    const captured: Array<{ sql: string; values: unknown[] }> = []
    const pool = {
      query: async (sql: string, values: unknown[] = []) => {
        captured.push({ sql, values })
        const indexes = [...sql.matchAll(/\$(\d+)/g)].map((match) => Number(match[1]))
        assert.equal(values.length, indexes.length ? Math.max(...indexes) : 0, sql)
        if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on-quoter', user_id: 'quoter-1', name: '报价员', acting_as_role: null }] }
        if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'quoter' }] }
        if (sql.includes('WITH list_facets AS MATERIALIZED')) {
          return { rows: [{ status: '已作废', in_category: true, total: 1, bulk: 1, sample: 0, legacy: 0, bitable: 0, closed: 0, voided: 1 }] }
        }
        if (sql.includes('SELECT COUNT(*)::text AS total')) return { rows: [{ total: '1' }] }
        if (sql.includes('SELECT l.id::text AS id')) return { rows: [{ id: 'voided-labor' }] }
        return { rows: [] }
      },
    } as never
    const app = Fastify()
    await app.register(cookie)
    await registerLaborListRoutes(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' }), pool)
    try {
      const response = await app.inject({ method: 'GET', url: `/api/labor-fee-confirmations${query}`, headers: { cookie: 'test_session=session-test' } })
      assert.equal(response.statusCode, 200, response.body)
      const lists = captured.filter(({ sql }) => sql.includes('LIMIT $') || sql.includes('SELECT l.id::text AS id'))
      assert.ok(lists.length)
      for (const { sql, values } of lists) {
        assert.match(sql, /production_order\.production_order_void_status/)
        assert.match(sql, /production_order\.production_order_workflow_status/)
        assert.match(sql, /production_order_remake_result/)
        assert.match(sql, /pq\.deleted_at IS NULL/)
        assert.match(sql, /l\.deleted_at IS NULL/)
        assert.ok(values.includes('on-quoter'))
      }
      if (query.includes('idsOnly')) {
        assert.deepEqual(response.json().ids, ['voided-labor'])
      } else {
        assert.equal(response.json().summary.byCategory.voided, 1)
        assert.equal(response.json().summary.byStatus.已作废, 1)
      }
    } finally {
      await app.close()
    }
  }
})

test('mapLaborList exposes voided status and voidedAt without substituting update time', () => {
  const base = {
    id: 'labor-1',
    production_quote_id: 'pq-1',
    feishu_record_id: null,
    production_record_id: 'po-1',
    supplier_name: '蝶伊不锈钢',
    labor_type: '更新工费',
    labor_status: '已作废',
    contract_status: '已作废',
    quoter_union_id: 'on-quoter',
    quoter_name: '报价员',
    purchaser_union_id: null,
    purchaser_name: null,
    final_amount: null,
    final_price: null,
    final_plate_fee: null,
    sync_status: 'synced',
    created_at: '2026-12-20T01:02:03.000Z',
    updated_at: '2026-12-21T01:02:03.000Z',
    voided_at: '2026-12-22T01:02:03.000Z',
    fields: { SKU: 'GGE114-18K-W' },
  } as unknown as LaborQueryRow

  const mapped = mapLaborList(base)
  assert.equal(mapped.laborStatus, '已作废')
  assert.equal(mapped.contractStatus, '已作废')
  assert.equal(mapped.voidedAt, '2026-12-22T01:02:03.000Z')
  assert.equal(mapLaborList({ ...base, voided_at: null }).voidedAt, null)
})

test('reader export loader excludes voided labor records in SQL', async () => {
  let sql = ''
  const pool = { query: async (query: string) => { sql = query; return { rows: [] } } } as never
  await loadVisibleLaborRows(pool, ['labor-1'], new Set(['super_admin']), 'admin')
  assert.match(sql, /production_order\.production_order_void_status/)
  assert.match(sql, /NOT \(/)
  assert.match(sql, /pq\.labor_status = '审核通过'/)
})

test('locked labor transactions reject actions, field saves, batch final edits and price increase when voided', async () => {
  const row = {
    id: '00000000-0000-4000-8000-000000000001',
    production_quote_id: '00000000-0000-4000-8000-000000000002',
    feishu_record_id: null,
    production_record_id: '00000000-0000-4000-8000-000000000003',
    supplier_name: '蝶伊不锈钢',
    labor_type: '更新工费',
    labor_status: '报价处理',
    contract_status: '已撤回',
    quoter_union_id: 'on-quoter',
    quoter_name: '报价员',
    purchaser_union_id: null,
    purchaser_name: null,
    final_amount: null,
    final_price: '10',
    final_plate_fee: '2',
    sync_status: 'synced',
    updated_at: '2026-12-25T00:00:00.000Z',
    created_at: '2026-12-25T00:00:00.000Z',
    fields: {},
  } as unknown as LaborQueryRow

  const createLockedPool = (options?: { increaseSourceVoided?: boolean }) => {
    const queries: string[] = []
    const client = {
      async query(sql: string) {
        queries.push(sql)
        if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'super_admin' }] }
        if (sql.includes('FROM permission_policies')) return { rows: [{ role_code: 'super_admin', workspace: 'labor' }] }
        if (sql.includes('FOR UPDATE OF pq, l')) {
          assert.match(sql, /production_order\.production_order_void_status/)
          return {
            rows: [{
              labor_status: '已作废',
              labor_type: '更新工费',
              contract_status: '已撤回',
              feishu_record_id: null,
              production_record_id: row.production_record_id,
              production_quote_id: row.production_quote_id,
              production_order_id: row.production_record_id,
              effective_quoter_union_id: 'on-quoter',
              quoter_union_id: 'on-quoter',
              purchaser_union_id: null,
              supplier_name: '蝶伊不锈钢',
              legacy_labor_id: null,
              final_price: '10',
              final_plate_fee: '2',
              sample_fee: null,
              urgent_at: null,
              version: 1,
              payload: { fields: {} },
            }],
            rowCount: 1,
          }
        }
        if (options?.increaseSourceVoided) {
          if (sql.includes('FROM production_quotes') && sql.includes('FOR UPDATE')) {
            return {
              rows: [{
                id: row.production_quote_id,
                source_base_token: 'local',
                source_table_id: 'production_orders',
                feishu_record_id: null,
                production_record_id: null,
                production_order_id: row.production_record_id,
                primary_quoter_union_id: 'on-quoter',
                backup_quoter_union_id: null,
                effective_quoter_union_id: 'on-quoter',
                purchaser_union_id: null,
                supplier_name: '蝶伊不锈钢',
                final_amount: 10,
                payload: { fields: {} },
                labor_status: '审核通过',
                labor_type: '原始工费',
                contract_status: '已下发',
              }],
              rowCount: 1,
            }
          }
          if (sql.includes('FROM labor_fee_confirmations') && sql.includes('FOR UPDATE')) {
            return { rows: [{ status: '审核通过', owner_id: null, final_amount: 10, final_price: 10, final_plate_fee: 2, sample_fee: null, snapshot: {}, quote_id: null }], rowCount: 1 }
          }
          if (sql.includes('FROM production_orders') && sql.includes('FOR UPDATE')) {
            return {
              rows: [{
                id: row.production_record_id,
                quote_id: null,
                quote_version: 1,
                handler_union_id: 'on-follower',
                payload: {},
                salesperson_union_id: 'on-sales',
                sku: 'GGE114-18K-W',
                order_type: '大货',
                workflow_status: '已作废',
                void_status: '作废',
                remake_result: null,
              }],
              rowCount: 1,
            }
          }
        }
        return { rows: [], rowCount: 0 }
      },
      release() {},
    }
    return { pool: { connect: async () => client } as never, queries }
  }

  const actionPool = createLockedPool()
  await assert.rejects(
    applyLaborAction(actionPool.pool, row, { userId: 'u-1', unionId: 'on-quoter', name: '报价员' }, 'submit_review', ''),
    /invalid_labor_action/,
  )
  assert.equal(actionPool.queries.some((sql) => sql.startsWith('UPDATE') || sql.includes('INSERT INTO')), false)

  const savePool = createLockedPool()
  await assert.rejects(
    saveLaborFields(savePool.pool, {
      session: { userId: 'u-1', unionId: 'on-quoter' },
      roles: new Set(['super_admin']),
      row,
      fields: { 最终价格: '12' },
    }),
    /labor_status_changed/,
  )
  assert.equal(savePool.queries.some((sql) => sql.startsWith('UPDATE') || sql.includes('INSERT INTO')), false)

  const batchFinalPool = createLockedPool()
  await assert.rejects(
    applyLaborBatchFinalResult(
      batchFinalPool.pool,
      row,
      { userId: 'u-1', unionId: 'on-quoter' },
      { finalPrice: 12 },
      'set',
      ['super_admin'],
    ),
    /labor_edit_forbidden/,
  )
  assert.equal(batchFinalPool.queries.some((sql) => sql.startsWith('UPDATE') || sql.includes('INSERT INTO')), false)

  const increasePool = createLockedPool({ increaseSourceVoided: true })
  await assert.rejects(
    increaseLaborFee(increasePool.pool, row, { userId: 'u-1', unionId: 'on-quoter', name: '报价员' }, ['quoter']),
    /invalid_labor_action/,
  )
  assert.equal(increasePool.queries.some((sql) => sql.includes('INSERT INTO')), false)
})
