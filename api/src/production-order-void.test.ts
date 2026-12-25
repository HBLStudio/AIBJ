import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { applyProductionAction } from './production-order-actions.js'
import { productionCanVoid, productionActionsFor, productionActionAllowed, PRODUCTION_ACTIONS } from '../../shared/production-order-workflow.js'

const orderId = '22222222-2222-4222-8222-222222222222'
const activeStatuses = ['待指派跟单员', '待提交CAD', '待确认CAD', '待确认供应商', '工费确认中', '待合同下单', '待提交模具影像', '待提交样品图', '待确认样品', '待重新做判断']

async function withTempScreenshot<T>(fn: (file: { filename: string; mimetype: string; filepath: string }, dataDir: string) => Promise<T>) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-void-test-'))
  const filepath = path.join(dir, 'confirm.png')
  await fs.writeFile(filepath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  try {
    return await fn({ filename: 'supplier-confirm.png', mimetype: 'image/png', filepath }, dir)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

test('pre-supplier void directly voids and keeps source data while post-supplier void enters 待确认作废', async () => {
  for (const status of ['待指派跟单员', '待提交CAD', '待确认CAD', '待确认供应商']) {
    const f = fixture(status, ['sales'], { contract_exported_at: null, payload: { sku: '0', remark: '', productImages: [{ asset_id: 'keep' }] } })
    const result = await applyProductionAction(f.pool, orderId, { userId: 'owner', unionId: 'on-sales' }, 'void', { reason: '尚未确认供应商作废', expectedVoidMode: 'direct' })
    assert.equal(result.workflow_status, '已作废', status)
    assert.equal(result.void_status, '作废')
    assert.equal(result.deleted, false)
    assert.equal(f.row.deleted_at, null)
    assert.equal(f.queries.some(q => /^(UPDATE|DELETE FROM|INSERT INTO) (production_quotes|supplier_contracts)/.test(q.sql)), false)
    await assert.rejects(applyProductionAction(f.pool, orderId, { userId: 'owner', unionId: 'on-sales' }, 'void', { reason: '重复' }))
  }
})

test('batch void locks and rejects a changed direct/application mode without any write', async () => {
  for (const [status, expectedVoidMode] of [['待指派跟单员', 'request'], ['待合同下单', 'direct']] as const) {
    const { pool, queries } = fixture(status)
    await assert.rejects(applyProductionAction(pool, orderId, { userId: 'admin', unionId: 'admin' }, 'void', { reason: '客户取消', expectedVoidMode }), /production_order_void_mode_changed/)
    assert.equal(queries.some(({ sql }) => /^(UPDATE|INSERT INTO|DELETE FROM)/.test(sql)), false)
    assert.equal(queries.at(-1)?.sql, 'ROLLBACK')
    assert.ok(queries.some(({ sql }) => sql.includes('FOR UPDATE OF po')))
  }
})

test('batch void mode guard preserves direct, request and screenshot-verified confirm actions', async () => {
  await withTempScreenshot(async (file, dataDir) => {
    for (const [status, expectedVoidMode, action, after] of [
      ['待指派跟单员', 'direct', 'void', '已作废'],
      ['待合同下单', 'request', 'void', '待确认作废'],
      ['待确认作废', 'confirm', 'confirm_void', '已作废'],
    ] as const) {
      const { pool, row, queries } = fixture(status)
      await applyProductionAction(
        pool,
        orderId,
        { userId: 'admin', unionId: 'admin' },
        action,
        { expectedVoidMode, reason: '客户取消', ...(action === 'confirm_void' ? { confirmationFiles: [file] } : {}) },
        false,
        { PUBLIC_BASE_URL: 'http://localhost', WEB_BASE_URL: 'http://localhost', BUSINESS_DATA_DIR: dataDir },
      )
      assert.equal(row.workflow_status, after)
      assert.equal(queries.at(-1)?.sql, 'COMMIT')
      assert.equal(queries.some(({ sql }) => /^(UPDATE|DELETE FROM) (production_quotes|supplier_contracts)/.test(sql)), false)
    }
  })
})

function fixture(status: string, roles = ['super_admin'], overrides: Record<string, unknown> = {}, failSql?: RegExp) {
  const row = {
    id: orderId, feishu_record_id: 'rec-void', create_method: 'manual', order_type: '样品', deleted_at: null as Date | null,
    void_status: null, cad_result: status === '待确认CAD' ? null : '可生产',
    sample_result: null, remake_result: null, shipped: null,
    handler_union_id: status === '待指派跟单员' ? null : 'on-follow', salesperson_union_id: 'on-sales',
    payload: { origin: 'test', sku: 'KEEP-SKU', supplier: '保留供应商', needsCadConfirmation: true },
    contract_exported_at: '2026-10-26T01:00:00Z', workflow_status: status, ...overrides,
  }
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const client = {
    query: async (sql: string, params?: unknown[]) => {
      queries.push({ sql, params })
      if (sql.includes('SELECT DISTINCT r.code')) return { rows: roles.map(code => ({ code })) }
      if (failSql?.test(sql)) throw new Error('transaction_write_failed')
      if (sql.includes('SELECT po.id, po.feishu_record_id')) return { rows: row.deleted_at ? [] : [row] }
      if (sql.startsWith('UPDATE production_orders SET')) {
        for (const match of sql.matchAll(/(workflow_status|void_status|void_confirmed_at|deleted_at) = \$(\d+)/g)) {
          Object.assign(row, { [match[1]]: params?.[Number(match[2]) - 1] })
        }
      }
      if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: 'outbox-void' }] }
      return { rows: [] }
    },
    release: () => undefined,
  }
  const pool = {
    query: async (sql: string) => ({ rows: sql.includes('SELECT DISTINCT r.code') ? roles.map((code) => ({ code })) : [{ allowed: true }] }),
    connect: async () => client,
  } as never
  return { pool, queries, row }
}

test('a selected follower cannot call workflow actions before sales submits the assignment', async () => {
  for (const roles of [['order_follower'], ['sales', 'order_follower']]) {
    for (const source of ['column', 'payload']) {
      const { pool, queries } = fixture('待指派跟单员', roles, {
        handler_union_id: source === 'column' ? 'on-follow' : null,
        payload: { handlerId: 'on-follow', cadImages: [{ asset_id: 'cad-1' }] },
      })
      await assert.rejects(
        applyProductionAction(pool, orderId, { userId: 'follower-id', unionId: 'on-follow' }, 'submit_cad', {}),
        { message: 'production_order_not_found', statusCode: 404 },
      )
      assert.equal(queries.some(({ sql }) => /^(UPDATE|INSERT INTO|DELETE FROM)/.test(sql)), false)
      assert.equal(queries.at(-1)?.sql, 'ROLLBACK')
    }
  }
})

test('a formally assigned follower can continue submitting CAD', async () => {
  const { pool, row } = fixture('待提交CAD', ['order_follower'], {
    handler_union_id: 'on-follow',
    cad_result: null,
    payload: { handlerId: 'on-follow', cadImages: [{ asset_id: 'cad-1' }], needsCadConfirmation: true },
  })
  await applyProductionAction(pool, orderId, { userId: 'follower-id', unionId: 'on-follow' }, 'submit_cad', {})
  assert.equal(row.workflow_status, '待确认CAD')
})

for (const status of activeStatuses.slice(1)) {
  test(`independent void is available during ${status}`, async () => {
    const { pool, queries, row } = fixture(status)
    const result = await applyProductionAction(pool, orderId, { userId: 'user-1', unionId: 'on-sales' }, 'void', { reason: '客户取消' })
    assert.equal(result.workflow_status, '待确认作废')
    assert.equal(result.void_status, undefined)
    assert.equal(result.deleted, false)
    const update = queries.find(({ sql }) => sql.startsWith('UPDATE production_orders SET'))!
    assert.doesNotMatch(update.sql, /deleted_at\s*=/)
    assert.deepEqual(update.params?.[1], row.payload)
    assert.doesNotMatch(update.sql, /cad_result|cad_confirmed_at|sample_result|shipped/)
    assert.equal(queries.some(({ sql }) => /(?:UPDATE|DELETE FROM|INSERT INTO) (?:production_quotes|supplier_contracts)/.test(sql)), false)
    assert.equal(queries.filter(({ sql }) => sql.includes('INSERT INTO production_order_comments')).length, 1)
    assert.equal(queries.at(-1)?.sql, 'COMMIT')
  })
}

test('follower approval requires supplier screenshot and finishes voiding without modifying labor or contracts', async () => {
  const { pool: noShotPool } = fixture('待确认作废')
  await assert.rejects(
    applyProductionAction(noShotPool, orderId, { userId: 'user-1', unionId: 'on-follow' }, 'confirm_void', {}),
    { statusCode: 400, message: 'production_order_supplier_screenshot_required' },
  )
  await withTempScreenshot(async (file, dataDir) => {
    const { pool, queries } = fixture('待确认作废')
    const result = await applyProductionAction(
      pool,
      orderId,
      { userId: 'user-1', unionId: 'on-follow' },
      'confirm_void',
      { confirmationFiles: [file] },
      false,
      { PUBLIC_BASE_URL: 'http://localhost', WEB_BASE_URL: 'http://localhost', BUSINESS_DATA_DIR: dataDir },
    )
    assert.equal(result.workflow_status, '已作废')
    assert.equal(result.void_status, '作废')
    assert.ok(result.void_confirmed_at instanceof Date)
    assert.equal(queries.some(({ sql }) => /(?:UPDATE|DELETE FROM|INSERT INTO) (?:production_quotes|supplier_contracts)/.test(sql)), false)
    assert.equal(queries.some(({ sql }) => sql.includes('INSERT INTO file_assets')), true)
    assert.equal(queries.some(({ sql }) => sql.includes('production_order_state_changes')), true)
    const outbox = queries.find(({ sql }) => sql.includes('INSERT INTO outbox_messages'))
    assert.deepEqual((outbox?.params?.[1] as { fields: unknown }).fields, { 生产单是否作废: '作废' })
  })
})

for (const status of ['已完成', '已作废', '待确认作废']) {
  test(`rejects repeated or terminal void request in ${status}`, async () => {
    const { pool, queries } = fixture(status)
    await assert.rejects(applyProductionAction(pool, orderId, { userId: 'user-1', unionId: 'on-sales' }, 'void', { reason: '客户取消' }), { statusCode: 409 })
    assert.equal(queries.some(({ sql }) => sql.startsWith('UPDATE') || sql.startsWith('INSERT')), false)
    assert.equal(queries.at(-1)?.sql, 'ROLLBACK')
  })
}

test('assignment void needs no reason and archives the order in the same transaction', async () => {
  const { pool, queries, row } = fixture('待指派跟单员', ['sales'])
  const result = await applyProductionAction(pool, orderId, { userId: 'user-1', unionId: 'on-sales' }, 'void', {})
  assert.equal(result.deleted, false)
  assert.equal(result.workflow_status, '已作废')
  assert.equal(result.void_status, '作废')
  assert.equal(row.deleted_at, null)
  assert.equal(row.workflow_status, '已作废')
  assert.ok(result.void_confirmed_at instanceof Date)
  const update = queries.find(({ sql }) => sql.startsWith('UPDATE production_orders SET'))!
  assert.doesNotMatch(update.sql, /deleted_at\s*=/)
  assert.equal(queries.some(({ sql }) => sql.includes('INSERT INTO production_order_comments')), false)
  assert.equal(queries.filter(({ sql }) => sql.includes('INSERT INTO audit_logs')).length, 1)
  const outbox = queries.find(({ sql }) => sql.includes('INSERT INTO outbox_messages'))
  assert.deepEqual((outbox?.params?.[1] as { fields: unknown }).fields, { 生产单是否作废: '作废' })
  assert.equal(queries.some(({ sql }) => /(?:UPDATE|DELETE FROM|INSERT INTO) (?:production_quotes|supplier_contracts)/.test(sql)), false)
  assert.equal(queries.at(-1)?.sql, 'COMMIT')
})

test('assignment void without a Feishu record stays local and ignores legacy reason input', async () => {
  const { pool, queries } = fixture('待指派跟单员', ['sales'], { feishu_record_id: null })
  const result = await applyProductionAction(pool, orderId, { userId: 'user-1', unionId: 'on-sales' }, 'void', { reason: '旧客户端原因' })
  assert.equal(result.deleted, false)
  assert.equal(queries.some(({ sql }) => sql.includes('INSERT INTO outbox_messages') || sql.includes('INSERT INTO production_order_comments')), false)
})

for (const failSql of [/INSERT INTO audit_logs/, /INSERT INTO outbox_messages/]) {
  test('assignment void rolls back when transaction write fails: ' + failSql.source, async () => {
    const { pool, queries } = fixture('待指派跟单员', ['sales'], {}, failSql)
    await assert.rejects(applyProductionAction(pool, orderId, { userId: 'user-1', unionId: 'on-sales' }, 'void', {}), /transaction_write_failed/)
    assert.equal(queries.at(-1)?.sql, 'ROLLBACK')
    assert.equal(queries.some(({ sql }) => sql === 'COMMIT'), false)
  })
}

test('later void requests still require a reason', async () => {
  const { pool, queries } = fixture('待合同下单')
  await assert.rejects(applyProductionAction(pool, orderId, { userId: 'user-1', unionId: 'on-sales' }, 'void', { reason: '  ' }), { statusCode: 400 })
  assert.equal(queries.some(({ sql }) => sql.startsWith('UPDATE') || sql.startsWith('INSERT')), false)
})

test('later requests require a follower rather than entering an unowned approval step', async () => {
  const { pool, queries } = fixture('工费确认中', ['super_admin'], { handler_union_id: null })
  await assert.rejects(applyProductionAction(pool, orderId, { userId: 'user-1', unionId: 'on-sales' }, 'void', { reason: '客户取消' }), { statusCode: 409, message: 'production_order_void_handler_required' })
  assert.equal(queries.some(({ sql }) => sql.startsWith('UPDATE') || sql.startsWith('INSERT')), false)
})

for (const status of ['待指派跟单员', '待合同下单', '待确认作废']) {
  test('duplicate void submissions cannot repeat effects from ' + status, async () => {
    await withTempScreenshot(async (file, dataDir) => {
      const { pool, queries } = fixture(status)
      const action = status === '待确认作废' ? 'confirm_void' : 'void'
      const actor = { userId: 'user-1', unionId: status === '待确认作废' ? 'on-follow' : 'on-sales' }
      const input = status === '待确认作废' ? { confirmationFiles: [file] } : { reason: '客户取消' }
      const config = { PUBLIC_BASE_URL: 'http://localhost', WEB_BASE_URL: 'http://localhost', BUSINESS_DATA_DIR: dataDir }
      await applyProductionAction(pool, orderId, actor, action, input, false, config)
      await assert.rejects(applyProductionAction(pool, orderId, actor, action, input, false, config), { statusCode: 409 })
      assert.equal(queries.filter(({ sql }) => sql.includes('INSERT INTO audit_logs')).length, 1)
      assert.equal(queries.filter(({ sql }) => sql.includes('INSERT INTO production_order_comments')).length, status === '待合同下单' ? 1 : 0)
      assert.ok(queries.find(({ sql }) => sql.includes('SELECT po.id, po.feishu_record_id'))?.sql.includes('FOR UPDATE OF po'))
    })
  })
}

for (const scenario of [
  { status: '待指派跟单员', roles: ['sales', 'order_follower'], unionId: 'on-follow', action: 'void' as const },
  { status: '待合同下单', roles: ['sales', 'order_follower'], unionId: 'on-follow', action: 'void' as const },
  { status: '待确认作废', roles: ['sales', 'order_follower'], unionId: 'on-sales', action: 'confirm_void' as const },
]) {
  test(`mixed roles cannot ${scenario.action} another person's responsibility`, async () => {
    const { pool, queries } = fixture(scenario.status, scenario.roles)
    await assert.rejects(applyProductionAction(pool, orderId, { userId: 'user-1', unionId: scenario.unionId }, scenario.action, { reason: '客户取消' }), { statusCode: scenario.status === '待指派跟单员' ? 404 : 403 })
    assert.equal(queries.some(({ sql }) => sql.startsWith('UPDATE') || sql.startsWith('INSERT')), false)
  })
}

test('shared action availability covers all unfinished stages and excludes completed facts', () => {
  const base = { createMethod: 'manual', orderType: '样品', voidStatus: null, cadResult: '可生产', sampleResult: null, remakeResult: null, shipped: null, contractExportedAt: null, handlerUnionId: 'on-follow', orderQuantity: 1 }
  for (const workflowStatus of activeStatuses) {
    const state = { ...base, workflowStatus }
    assert.equal(productionCanVoid(state), true, workflowStatus)
    assert.ok(productionActionsFor(state, { canSales: true, canFollow: false }).includes('void'))
    assert.equal(productionActionsFor(state, { canSales: false, canFollow: true }).includes('void'), false)
  }
  for (const state of [{ ...base, workflowStatus: '已完成' }, { ...base, workflowStatus: '已作废' }, { ...base, workflowStatus: '待确认作废' }, { ...base, workflowStatus: '待确认样品', shipped: '已发货' }, { ...base, workflowStatus: '待合同下单', voidStatus: '作废' }]) {
    assert.equal(productionCanVoid(state), false)
    for (const action of PRODUCTION_ACTIONS) {
      if (action === 'request_close' || action === 'approve_close' || action === 'reject_close') continue
      assert.equal(productionActionAllowed(state, action), state.workflowStatus === '待确认作废' && action === 'confirm_void')
    }
  }
  assert.equal(productionActionAllowed({ ...base, workflowStatus: '已完成' }, 'request_close'), true)
  assert.equal(productionActionAllowed({ ...base, workflowStatus: '待确认样品', shipped: '已发货' }, 'request_close'), true)
  assert.equal(productionActionAllowed({ ...base, workflowStatus: '待确认作废' }, 'request_close'), false)
  assert.equal(productionActionAllowed({ ...base, workflowStatus: '已作废' }, 'request_close'), false)
  assert.equal(productionActionAllowed({ ...base, workflowStatus: '待合同下单', voidStatus: '作废' }, 'request_close'), false)
  assert.equal(productionActionAllowed({ ...base, workflowStatus: '已结单' }, 'request_close'), false)
})
