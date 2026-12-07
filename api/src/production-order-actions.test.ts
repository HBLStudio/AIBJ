import assert from 'node:assert/strict'
import test from 'node:test'
import { applyProductionAction, clearProductionSampleMedia, enqueueProductionOrderFieldUpdate } from './production-order-actions.js'
import { productionProcurementOrderedAtFields } from './production-order-fields.js'

test('clearing a sample rework starts a fresh media round and clears the Feishu mirror', () => {
  const payload: Record<string, unknown> = {
    sampleImages: [{ asset_id: 'old-photo' }, { asset_id: 'old-video' }],
    samplePhotosSubmittedAt: '2026-10-24T01:00:00.000Z',
    fields: { 样品实物图: [{ file_token: 'old-feishu-image' }], SKU: 'SKU-1' },
  }
  const patch: Record<string, unknown> = {}
  clearProductionSampleMedia(payload, patch)
  assert.equal('sampleImages' in payload, false)
  assert.equal('samplePhotosSubmittedAt' in payload, false)
  assert.deepEqual((payload.fields as Record<string, unknown>).样品实物图, [])
  assert.equal((payload.fields as Record<string, unknown>).SKU, 'SKU-1')
  assert.deepEqual(patch, { 样品实物图: [] })
})

function closeActionPool(order: Record<string, unknown>) {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const closeClient = {
    query: async (sql: string, params?: unknown[]) => {
      queries.push({ sql, params })
      if (sql.includes('SELECT DISTINCT r.code')) {
        return params?.[2] === 'production.approve_close' || params?.[2] === 'production.reject_close' || params?.[2] === 'workspace.access'
          ? { rows: [{ code: 'production_closer', workspace: 'production' }] }
          : { rows: [] }
      }
      if (sql.includes('SELECT po.id, po.feishu_record_id')) return { rows: [order] }
      if (sql.includes('INSERT INTO audit_logs')) return { rows: [{ id: 'audit-close' }] }
      return { rows: [] }
    },
    release: () => undefined,
  }
  const pool = {
    query: async (sql: string, params?: unknown[]) => {
      queries.push({ sql, params })
      if (sql.includes('SELECT DISTINCT r.code')) {
        return params?.[2] === 'workspace.access' || params?.[2] === 'production.approve_close' || params?.[2] === 'production.reject_close'
          ? { rows: [{ code: 'production_closer', workspace: 'production' }] }
          : { rows: [] }
      }
      return { rows: [] }
    },
    connect: async () => closeClient,
  } as never
  return { pool, queries }
}

const closeOrder = {
  id: '33333333-3333-4333-8333-333333333333',
  feishu_record_id: null,
  create_method: 'manual',
  order_type: '样品',
  void_status: null,
  cad_result: null,
  sample_result: null,
  remake_result: null,
  shipped: null,
  handler_union_id: 'on-follow',
  salesperson_union_id: 'on-sales',
  payload: { origin: 'test' },
  contract_exported_at: null,
  workflow_status: '工费确认中',
  close_status: '待审核',
  close_requested_by_union_id: 'on-follow',
  close_requested_at: '2026-12-07T01:00:00.000Z',
  close_request_note: '客户取消剩余数量',
  close_reviewed_by_union_id: null,
  close_reviewed_at: null,
  close_review_note: null,
}

test('approving a close request ends the workflow regardless of the original step', async () => {
  const { pool, queries } = closeActionPool(closeOrder)
  await applyProductionAction(
    pool,
    closeOrder.id,
    { userId: 'user-closer', unionId: 'on-closer', name: '曾小芳' },
    'approve_close',
    { reason: '资料已核对', closeReviewCard: true },
  )
  const update = queries.find((item) => item.sql.includes('UPDATE production_orders SET'))
  assert.ok(update?.sql.includes('workflow_status = '))
  assert.ok(update?.params?.includes('已结单'))
  assert.ok(update?.params?.includes('已通过'))
  assert.ok(update?.params?.includes('资料已核对'))
})

test('rejecting a close request keeps the original workflow and records the review', async () => {
  const { pool, queries } = closeActionPool(closeOrder)
  await applyProductionAction(
    pool,
    closeOrder.id,
    { userId: 'user-closer', unionId: 'on-closer', name: '曾小芳' },
    'reject_close',
    { reason: '尾数未完成', closeReviewCard: true },
  )
  const update = queries.find((item) => item.sql.includes('UPDATE production_orders SET'))
  assert.ok(update?.sql.includes('close_status = '))
  assert.equal(update?.sql.includes('workflow_status = '), false)
  assert.ok(update?.params?.includes('已拒绝'))
  assert.ok(update?.params?.includes('尾数未完成'))
})

function closeWorkflowPool(input: { order: Record<string, unknown>; reviewerAvailable?: boolean; role?: string }) {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const query = async (sql: string, params?: unknown[]) => {
    queries.push({ sql, params })
    if (sql.includes('SELECT DISTINCT r.code')) {
      const actionKey = params?.[2]
      const role = actionKey === 'production.approve_close' || actionKey === 'production.reject_close'
        ? 'production_closer'
        : input.role ?? 'order_follower'
      return { rows: [{ code: role, workspace: 'production' }] }
    }
    if (sql.includes('SELECT po.id, po.feishu_record_id')) return { rows: [input.order] }
    if (sql.includes('SELECT 1') && sql.includes("r.code = 'production_closer'")) {
      return input.reviewerAvailable === false
        ? { rows: [], rowCount: 0 }
        : { rows: [{ ok: 1 }], rowCount: 1 }
    }
    if (sql.includes('INSERT INTO audit_logs')) return { rows: [{ id: 'audit-close-workflow' }] }
    return { rows: [] }
  }
  const client = { query, release: () => undefined }
  const pool = { query, connect: async () => client } as never
  return { pool, queries }
}

function closeRequestOrder(overrides: Record<string, unknown> = {}) {
  return {
    ...closeOrder,
    workflow_status: '工费确认中',
    close_status: null,
    close_requested_by_union_id: null,
    close_requested_at: null,
    close_request_note: null,
    close_reviewed_by_union_id: null,
    close_reviewed_at: null,
    close_review_note: null,
    ...overrides,
  }
}

test('assigned follower can request closure from an in-progress or completed order without changing its workflow', async () => {
  for (const workflowStatus of ['工费确认中', '已完成']) {
    const { pool, queries } = closeWorkflowPool({ order: closeRequestOrder({ workflow_status: workflowStatus }) })
    await applyProductionAction(
      pool,
      closeOrder.id,
      { userId: 'user-follow', unionId: 'on-follow', name: '跟单甲' },
      'request_close',
      { reason: '客户取消剩余数量' },
    )
    const update = queries.find((item) => item.sql.includes('UPDATE production_orders SET'))
    assert.ok(update, workflowStatus)
    assert.ok(update.params?.includes('待审核'))
    assert.ok(update.params?.includes('on-follow'))
    assert.ok(update.params?.includes('客户取消剩余数量'))
    assert.equal(update.sql.includes('workflow_status'), false, workflowStatus)
  }
})

test('non-assigned or non-follower identities cannot request closure', async () => {
  for (const input of [
    { order: closeRequestOrder({ handler_union_id: 'on-other' }), role: 'order_follower' },
    { order: closeRequestOrder(), role: 'sales' },
  ]) {
    const { pool, queries } = closeWorkflowPool(input)
    await assert.rejects(
      applyProductionAction(pool, closeOrder.id, { userId: 'user-follow', unionId: 'on-follow' }, 'request_close', { reason: '申请结单' }),
      (error: unknown) => (error as { statusCode?: number }).statusCode === 403,
    )
    assert.equal(queries.some((item) => item.sql.includes('UPDATE production_orders SET')), false)
  }
})

test('a close request fails without an active reviewer and cannot repeat while pending or after closure', async () => {
  const missingReviewer = closeWorkflowPool({ order: closeRequestOrder(), reviewerAvailable: false })
  await assert.rejects(
    applyProductionAction(missingReviewer.pool, closeOrder.id, { userId: 'user-follow', unionId: 'on-follow' }, 'request_close', { reason: '申请结单' }),
    (error: unknown) => (error as { statusCode?: number }).statusCode === 409
      && (error as Error).message === 'production_close_reviewer_missing',
  )
  assert.equal(missingReviewer.queries.some((item) => item.sql.includes('UPDATE production_orders SET')), false)

  for (const order of [
    closeRequestOrder({ close_status: '待审核' }),
    closeRequestOrder({ workflow_status: '已结单', close_status: '已通过' }),
    closeRequestOrder({ workflow_status: '已作废' }),
    closeRequestOrder({ workflow_status: '待确认作废' }),
  ]) {
    const { pool, queries } = closeWorkflowPool({ order })
    await assert.rejects(
      applyProductionAction(pool, closeOrder.id, { userId: 'user-follow', unionId: 'on-follow' }, 'request_close', { reason: '再次申请' }),
      (error: unknown) => (error as { statusCode?: number }).statusCode === 409,
    )
    assert.equal(queries.some((item) => item.sql.includes('UPDATE production_orders SET')), false)
  }
})

test('a pending close approval ends a completed order and a repeated review is rejected', async () => {
  const blocked = closeWorkflowPool({
    order: closeRequestOrder({ workflow_status: '已完成', close_status: '待审核', close_requested_by_union_id: 'on-follow' }),
    role: 'production_closer',
  })
  await assert.rejects(
    applyProductionAction(blocked.pool, closeOrder.id, { userId: 'user-closer', unionId: 'on-closer' }, 'approve_close', {}),
    (error: unknown) => (error as { statusCode?: number; message?: string }).statusCode === 403
      && (error as { message?: string }).message === 'production_order_close_review_feishu_required',
  )
  assert.equal(blocked.queries.some((item) => item.sql.includes('UPDATE production_orders SET')), false)

  const { pool, queries } = closeWorkflowPool({
    order: closeRequestOrder({ workflow_status: '已完成', close_status: '待审核', close_requested_by_union_id: 'on-follow' }),
    role: 'production_closer',
  })
  await applyProductionAction(pool, closeOrder.id, { userId: 'user-closer', unionId: 'on-closer' }, 'approve_close', { closeReviewCard: true })
  const update = queries.find((item) => item.sql.includes('UPDATE production_orders SET'))
  assert.ok(update?.params?.includes('已结单'))
  assert.ok(update?.params?.includes('已通过'))

  const repeated = closeWorkflowPool({
    order: closeRequestOrder({ workflow_status: '已结单', close_status: '已通过' }),
    role: 'production_closer',
  })
  await assert.rejects(
    applyProductionAction(repeated.pool, closeOrder.id, { userId: 'user-closer', unionId: 'on-closer' }, 'approve_close', { closeReviewCard: true }),
    (error: unknown) => (error as { statusCode?: number }).statusCode === 409,
  )
  assert.equal(repeated.queries.some((item) => item.sql.includes('UPDATE production_orders SET')), false)
})

test('production workflow action requires an enabled action policy before locking the record', async () => {
  let connectCalls = 0
  const pool = {
    query: async (_sql: string, values?: unknown[]) => values?.[2] === 'workspace.access' ? { rows: [{ code: 'sales' }] } : { rows: [] },
    connect: async () => { connectCalls += 1; throw new Error('must_not_lock_without_policy') },
  } as never
  await assert.rejects(
    applyProductionAction(pool, 'order-1', { userId: 'user-1', unionId: 'on_sales' }, 'void', { reason: '测试原因' }),
    (error: unknown) => (error as { statusCode?: number }).statusCode === 403,
  )
  assert.equal(connectCalls, 0)
})

test('persists a required action reason as a production comment in the same transaction', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const orderId = '11111111-1111-4111-8111-111111111111'
  const client = {
    query: async (sql: string, params?: unknown[]) => {
      queries.push({ sql, params })
      if (sql.includes('SELECT DISTINCT r.code')) return { rows: [{ code: 'super_admin' }] }
      if (sql.includes('SELECT po.id, po.feishu_record_id')) {
        return {
          rows: [{
            id: orderId,
            feishu_record_id: null,
            create_method: 'manual',
            order_type: '样品',
            void_status: null,
            cad_result: null,
            sample_result: null,
            remake_result: null,
            shipped: null,
            handler_union_id: null,
            salesperson_union_id: 'on-sales',
            payload: { origin: 'test' },
            contract_exported_at: null,
            workflow_status: '待确认CAD',
          }],
        }
      }
      return { rows: [] }
    },
    release: () => undefined,
  }
  const pool = {
    query: async (sql: string) => sql.includes('SELECT DISTINCT r.code') ? { rows: [{ code: 'super_admin' }] } : { rows: [] },
    connect: async () => client,
  } as never

  await applyProductionAction(
    pool,
    orderId,
    { userId: 'user-1', unionId: 'on-sales', name: '测试业务员' },
    'confirm_cad',
    { cadResult: '重画', reason: '尺寸不对' },
    true,
  )

  const comment = queries.find((item) => item.sql.includes('INSERT INTO production_order_comments'))
  assert.deepEqual(comment?.params, [orderId, 'on-sales', '测试业务员', '尺寸不对', 'confirm_cad:重画'])
  const audit = queries.find((item) => item.sql.includes('INSERT INTO audit_logs'))!
  const before = audit.params?.[4] as Record<string, unknown>
  const after = audit.params?.[5] as Record<string, unknown>
  assert.equal(before.status, '待确认CAD')
  assert.equal(before.cadResult, null)
  assert.equal(before.origin, 'test')
  assert.equal(after.cad_result, '重画')
  assert.equal(after.reason, '尺寸不对')
  assert.equal(after.origin, 'test')
  const beginIndex = queries.findIndex((item) => item.sql === 'BEGIN')
  const commentIndex = queries.findIndex((item) => item.sql.includes('INSERT INTO production_order_comments'))
  const commitIndex = queries.findIndex((item) => item.sql === 'COMMIT')
  assert.ok(beginIndex >= 0 && beginIndex < commentIndex && commentIndex < commitIndex)
})

test('void request during CAD confirmation waits for follower confirmation', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const orderId = '22222222-2222-4222-8222-222222222222'
  const client = {
    query: async (sql: string, params?: unknown[]) => {
      queries.push({ sql, params })
      if (sql.includes('SELECT DISTINCT r.code')) return { rows: [{ code: 'super_admin' }] }
      if (sql.includes('SELECT po.id, po.feishu_record_id')) {
        return { rows: [{
          id: orderId,
          feishu_record_id: null,
          create_method: 'manual',
          order_type: '样品',
          void_status: null,
          cad_result: null,
          sample_result: null,
          remake_result: null,
          shipped: null,
          handler_union_id: 'on-follow',
          salesperson_union_id: 'on-sales',
          payload: { origin: 'test' },
          contract_exported_at: null,
          workflow_status: '待确认CAD',
        }] }
      }
      return { rows: [] }
    },
    release: () => undefined,
  }
  const pool = {
    query: async (sql: string) => sql.includes('SELECT DISTINCT r.code') ? { rows: [{ code: 'super_admin' }] } : { rows: [] },
    connect: async () => client,
  } as never

  await applyProductionAction(pool, orderId, { userId: 'user-1', unionId: 'on-sales', name: '测试业务员' }, 'void', { reason: '客户取消' }, true)

  const update = queries.find((item) => item.sql.startsWith('UPDATE production_orders SET'))
  assert.ok(update)
  assert.doesNotMatch(update?.sql ?? '', /void_status/)
  assert.match(update?.sql ?? '', /workflow_status/)
  assert.equal(update?.params?.includes('待确认作废'), true)
  assert.equal(update?.params?.includes('作废'), false)
  assert.equal(queries.some((item) => item.sql === 'COMMIT'), true)
})

test('void request is allowed after CAD confirmation', async () => {
  const queries: string[] = []
  const client = {
    query: async (sql: string) => {
      queries.push(sql)
      if (sql.includes('SELECT DISTINCT r.code')) return { rows: [{ code: 'super_admin' }] }
      if (sql.includes('SELECT po.id, po.feishu_record_id')) {
        return { rows: [{
          id: '33333333-3333-4333-8333-333333333333',
          feishu_record_id: null,
          create_method: 'manual',
          order_type: '样品',
          void_status: null,
          cad_result: '可生产',
          sample_result: null,
          remake_result: null,
          shipped: null,
          handler_union_id: 'on-follow',
          salesperson_union_id: 'on-sales',
          payload: { origin: 'test' },
          contract_exported_at: null,
          workflow_status: '待确认供应商',
        }] }
      }
      return { rows: [] }
    },
    release: () => undefined,
  }
  const pool = {
    query: async (sql: string) => sql.includes('SELECT DISTINCT r.code') ? { rows: [{ code: 'super_admin' }] } : { rows: [] },
    connect: async () => client,
  } as never

  const result = await applyProductionAction(pool, '33333333-3333-4333-8333-333333333333', { userId: 'user-1', unionId: 'on-sales' }, 'void', { reason: '客户取消' }, true)
  assert.equal(result.workflow_status, '待确认作废')
  assert.equal(queries.includes('COMMIT'), true)
})

for (const source of [
  { name: 'local gray rollout', recordId: null, payload: { origin: 'test', productionFlow: 'local' }, testOnly: true, syncStatus: 'synced' },
  { name: 'local historical test', recordId: null, payload: { origin: 'test' }, testOnly: true, syncStatus: 'synced' },
  { name: 'Feishu', recordId: 'rec-sample', payload: { origin: 'feishu', productionFlow: 'feishu' }, testOnly: false, syncStatus: 'pending' },
]) {
test(`confirming ${source.name} sample as bulk preserves its flow and completes the sample`, async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const sourceId = '11111111-1111-4111-8111-111111111111'
  const client = {
    query: async (sql: string, params?: unknown[]) => {
      queries.push({ sql, params })
      if (sql.includes('SELECT DISTINCT r.code')) return { rows: [{ code: 'super_admin' }] }
      if (sql.includes('SELECT po.id, po.feishu_record_id')) {
        return { rows: [{
          id: sourceId,
          quote_id: 'quote-1',
          quote_version: 3,
          created_by: 'user-1',
          feishu_record_id: source.recordId,
          create_method: 'manual',
          order_type: '样品',
          void_status: null,
          cad_result: '可生产',
          sample_result: null,
          remake_result: null,
          shipped: null,
          handler_union_id: 'on-follow',
          salesperson_union_id: 'on-sales',
          payload: { ...source.payload, sku: 'SKU-1', needsMold: true, productImages: [{ file_token: 'file-1' }], cadImages: [{ file_token: 'cad-1' }], sampleImages: [{ file_token: 'sample-1' }], samplePhotosSubmittedAt: '2026-10-20', supplier: '旧供应商', quoterUnionId: 'on-quoter', purchaserUnionId: 'on-purchaser', purchaserName: '旧采购员', skipLaborConfirmation: true },
          contract_exported_at: null,
          workflow_status: '待确认样品',
        }] }
      }
      if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: 'outbox-1' }] }
      return { rows: [] }
    },
    release: () => undefined,
  }
  const pool = {
    query: async (sql: string) => sql.includes('SELECT DISTINCT r.code') ? { rows: [{ code: 'super_admin' }] } : { rows: [] },
    connect: async () => client,
  } as never

  const result = await applyProductionAction(pool, sourceId, { userId: 'user-1', unionId: 'on-sales' }, 'confirm_sample', { sampleResult: '确认做大货', orderQuantity: 20, needsMold: false, needsProductImages: false }, source.testOnly)
  assert.match(String(result.copiedOrderId), /^[0-9a-f-]{36}$/)
  const copy = queries.find((item) => item.sql.includes("'sample_to_bulk'"))
  assert.ok(copy)
  const copiedPayload = copy?.params?.[5] as Record<string, unknown>
  assert.deepEqual(copiedPayload.orderType, ['大货'])
  assert.equal(copiedPayload.orderQuantity, 20)
  assert.equal(copiedPayload.supplier, undefined)
  assert.equal(copiedPayload.sampleImages, undefined)
  assert.equal(copiedPayload.samplePhotosSubmittedAt, undefined)
  assert.equal(copiedPayload.needsMold, false)
  assert.equal(copiedPayload.moldImages, undefined)
  assert.equal(copiedPayload.quoterUnionId, undefined)
  assert.equal(copiedPayload.purchaserUnionId, undefined)
  assert.equal(copiedPayload.purchaserName, undefined)
  assert.equal(copiedPayload.skipLaborConfirmation, undefined)
  assert.deepEqual(copiedPayload.productImages, [{ file_token: 'file-1' }])
  assert.deepEqual(copiedPayload.cadImages, [{ file_token: 'cad-1' }])
  assert.equal(copiedPayload.origin, source.recordId ? 'sample_to_bulk' : 'test')
  assert.equal(copiedPayload.productionFlow, source.recordId ? 'feishu' : 'local')
  assert.equal(copy.params?.[4], 'on-follow')
  assert.equal(copy.params?.[6], 'on-sales')
  assert.equal(copy.params?.[9], sourceId)
  assert.equal(copy.params?.[10], source.syncStatus)
  const creates = queries.filter((item) => item.sql.includes("VALUES ('feishu.production_order.create'"))
  assert.equal(creates.length, source.recordId ? 1 : 0)
  if (source.recordId) assert.equal(creates[0].params?.[0], result.copiedOrderId)
  const jobs = queries.filter((item) => item.sql.includes('INSERT INTO jobs'))
  assert.equal(jobs.length, source.recordId ? 2 : 0)
  assert.equal(jobs.filter((item) => item.params?.[1] === 'feishu.production_order.create').length, source.recordId ? 1 : 0)
  const originalUpdate = queries.find((item) => item.sql.startsWith('UPDATE production_orders SET'))
  assert.equal(originalUpdate?.params?.some((value) => value === '已完成'), true)
  assert.ok(queries.findIndex((item) => item.sql === 'COMMIT') > queries.indexOf(originalUpdate!))
})
}

test('skips production order clock update without a Feishu record id', async () => {
  const queries: Array<{ sql: string }> = []
  await enqueueProductionOrderFieldUpdate(
    {
      query: async (sql) => {
        queries.push({ sql })
        return { rows: [] }
      },
    },
    { recordId: null, fields: productionProcurementOrderedAtFields(1_726_000_000_000) },
  )
  assert.equal(queries.length, 0)
})

test('writes 采购下单完成的时间 onto the local production order and enqueues Feishu PUT', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  await enqueueProductionOrderFieldUpdate(
    {
      query: async (sql, params) => {
        queries.push({ sql, params })
        if (sql.includes('FROM production_orders')) return { rows: [{ id: 'po-1', feishu_record_id: 'rec-prod' }] }
        if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: 'outbox-1' }] }
        return { rows: [] }
      },
    },
    { recordId: 'rec-prod', fields: productionProcurementOrderedAtFields(1_726_000_000_000) },
  )
  const local = queries.find((item) => item.sql.includes('UPDATE production_orders'))
  assert.equal(JSON.parse(String(local?.params?.[1] ?? '{}'))['采购下单完成的时间'], 1_726_000_000_000)
  assert.equal(
    queries.some((item) => item.sql.includes('INSERT INTO jobs') && item.params?.[1] === 'feishu.production_order.update'),
    true,
  )
  const job = queries.find((item) => item.sql.includes('INSERT INTO jobs') && item.params?.[1] === 'feishu.production_order.update')
  assert.equal((job?.params?.[0] as { fields?: Record<string, unknown> } | undefined)?.fields?.['采购下单完成的时间'], 1_726_000_000_000)
})

test('enqueues Feishu PUT with a UUID aggregate when local production order is missing', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  await enqueueProductionOrderFieldUpdate(
    {
      query: async (sql, params) => {
        queries.push({ sql, params })
        if (sql.includes('FROM production_orders')) return { rows: [] }
        if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: 'outbox-2' }] }
        return { rows: [] }
      },
    },
    { recordId: 'rec-only-feishu', fields: productionProcurementOrderedAtFields(1_726_000_000_000) },
  )
  assert.equal(queries.some((item) => item.sql.includes('UPDATE production_orders')), false)
  const outbox = queries.find((item) => item.sql.includes('INSERT INTO outbox_messages'))
  assert.match(String(outbox?.params?.[0] ?? ''), /^[0-9a-f-]{36}$/)
  assert.equal(String(outbox?.params?.[0] ?? '').startsWith('rec'), false)
  const job = queries.find((item) => item.sql.includes('INSERT INTO jobs') && item.params?.[1] === 'feishu.production_order.update')
  assert.equal((job?.params?.[0] as { recordId?: string } | undefined)?.recordId, 'rec-only-feishu')
})
