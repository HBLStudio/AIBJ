import assert from 'node:assert/strict'
import test from 'node:test'
import cookie from '@fastify/cookie'
import Fastify from 'fastify'
import { loadConfig } from '../../shared/config.js'
import { applyProductionAction } from './production-order-actions.js'
import { registerProductionWorkspaceRoutes } from './production-order-workspace.js'

const sourceId = '11111111-1111-4111-8111-111111111111'
const actor = { userId: 'user-1', unionId: 'on-sales' }

function localSampleFixture(role = 'super_admin', includeFollowerFields = false, fieldEditing = false) {
  const queries: Array<{ sql: string; params: unknown[] }> = []
  const orders = new Map<string, Record<string, unknown>>([[sourceId, {
    id: sourceId, quote_id: 'quote-1', quote_version: 1, created_by: 'user-1',
    feishu_record_id: null, create_method: 'quote_system', order_type: '样品',
    workflow_status: '待确认样品', cad_result: '可生产', sample_result: null,
    handler_union_id: 'on-follow', salesperson_union_id: 'on-sales',
    payload: {
      origin: 'test', productionFlow: 'local', sku: 'SKU-1', handlerId: 'on-follow',
      ...(includeFollowerFields ? { followerSku: 'FOLLOWER-SKU-1', followerRequirements: '跟单生产要求', finalConfirmationImages: [{ asset_id: 'final-1', name: '确认.jpg', content_type: 'image/jpeg' }] } : {}),
    },
  }]])
  let failCopy = false
  const query = async (sql: string, params: unknown[] = []): Promise<{ rows: Record<string, unknown>[] }> => {
    queries.push({ sql, params })
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: actor.unionId, user_id: actor.userId, gray_enabled: false }] }
    if (sql.includes('SELECT DISTINCT r.code')) return { rows: [{ code: role }] }
    if (sql.includes('SELECT DISTINCT p.action_key')) return { rows: [{ action_key: 'production.confirm_supplier' }, { action_key: 'production.confirm_sample' }, ...(fieldEditing ? [{ action_key: 'production.order.edit_follower' }] : [])] }
    if (sql.includes('INSERT INTO production_orders')) {
      if (failCopy) throw new Error('copy_insert_failed')
      const row = {
        id: params[0], quote_id: params[1], quote_version: params[2], created_by: params[3],
        handler_union_id: params[4], payload: params[5], create_method: 'sample_to_bulk',
        salesperson_union_id: params[6], sku: params[7], order_type: '大货', cad_result: '可生产',
        source_production_order_id: params[9], sync_status: params[10],
        workflow_status: '待确认供应商', feishu_record_id: null,
      }
      orders.set(String(row.id), row)
    }
    if (sql.includes('FROM production_orders po')) {
      let rows = [...orders.values()]
      if (sql.includes('po.id = $1')) rows = rows.filter((row) => row.id === params[0])
      if (sql.includes("po.payload->>'origin' = 'test'") && (!sql.includes('NOT $2::boolean') || params[1])) rows = rows.filter((row) => (row.payload as Record<string, unknown>).origin === 'test')
      if (sql.includes("po.payload->>'productionFlow' IS DISTINCT FROM 'feishu'")) rows = rows.filter((row) => (row.payload as Record<string, unknown>).productionFlow !== 'feishu')
      if (sql.includes('SELECT COUNT(*)::text AS count')) return { rows: [{ count: String(rows.length) }] }
      if (sql.includes("SELECT 'all' AS view")) return { rows: [{ view: 'all', count: String(rows.length) }] }
      return { rows }
    }
    if (sql.startsWith('UPDATE production_orders SET')) {
      const row = orders.get(String(params[0]))!
      row.payload = params[1]
      for (const match of sql.matchAll(/(workflow_status|sample_result) = \$(\d+)/g)) row[match[1]] = params[Number(match[2]) - 1]
    }
    if (sql.includes('FROM reference_records r')) return { rows: [{ payload: { fields: { 供应商名称: '新供应商' } }, purchaser_union_id: 'on-purchaser', purchaser_name: '采购员' }] }
    if (sql.includes('SELECT 1 FROM users')) return { rows: [{}] }
    if (sql.startsWith('SELECT id, name FROM users')) return { rows: [{ id: 'quoter-1', name: '报价员' }] }
    if (sql.includes('INSERT INTO production_quotes')) return { rows: [{ id: 'local-quote' }] }
    if (sql.includes('SELECT payload, supplier_name, purchaser_union_id FROM production_quotes')) {
      return { rows: [{ payload: { fields: {} }, supplier_name: '新供应商', purchaser_union_id: 'on-purchaser' }] }
    }
    if (sql.includes('INSERT INTO labor_fee_confirmations')) return { rows: [{ id: 'local-labor' }] }
    if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: 'outbox-1' }] }
    return { rows: [] }
  }
  const pool = { query, connect: async () => ({ query, release: () => undefined }) } as never
  return { pool, queries, orders, failCopy: () => { failCopy = true } }
}

test('sales detail response removes supplier, purchaser, and follower SKU fields from the payload', async () => {
  const fixture = localSampleFixture('sales')
  const order = fixture.orders.get(sourceId)!
  order.payload = {
    ...(order.payload as Record<string, unknown>),
    supplier: '受限供应商',
    purchaserUnionId: 'on-purchaser',
    purchaserName: '受限采购员',
    followerSku: 'FOLLOWER-PRIVATE',
  }
  const app = Fastify()
  await app.register(cookie)
  await registerProductionWorkspaceRoutes(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session', PRODUCTION_WORKSPACE_TEST_ONLY: 'true' }), fixture.pool)
  try {
    const response = await app.inject({ method: 'GET', url: `/api/production-workspace/${sourceId}`, headers: { cookie: 'test_session=test' } })
    assert.equal(response.statusCode, 200)
    assert.deepEqual(response.json().payload, {
      origin: 'test', productionFlow: 'local', sku: 'SKU-1', handlerId: 'on-follow',
    })
  } finally {
    await app.close()
  }
})

for (const needLaborConfirmation of [true, false]) {
  test(`local bulk order stays visible and continues locally with labor confirmation=${needLaborConfirmation}`, async () => {
    const fixture = localSampleFixture('super_admin', true)
    const result = await applyProductionAction(fixture.pool, sourceId, actor, 'confirm_sample', { sampleResult: '确认做大货', orderQuantity: 20, needsMold: false, needsProductImages: true }, true)
    const bulkId = result.copiedOrderId!
    const app = Fastify()
    await app.register(cookie)
    await registerProductionWorkspaceRoutes(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session', PRODUCTION_WORKSPACE_TEST_ONLY: 'true' }), fixture.pool)
    try {
      const headers = { cookie: 'test_session=test' }
      const list = await app.inject({ method: 'GET', url: '/api/production-workspace?view=all', headers })
      assert.equal(list.statusCode, 200)
      assert.ok(list.json().records.some((row: { id: string }) => row.id === bulkId))
      const detail = await app.inject({ method: 'GET', url: `/api/production-workspace/${bulkId}`, headers })
      assert.equal(detail.statusCode, 200)
      assert.equal(detail.json().status, '待确认供应商')
      assert.equal(detail.json().createMethodLabel, '关联生成')
      assert.ok(detail.json().actions.includes('confirm_supplier'))
    } finally {
      await app.close()
    }
    if (!needLaborConfirmation) {
      fixture.orders.get(bulkId)!.payload = { ...(fixture.orders.get(bulkId)!.payload as Record<string, unknown>), material: '18K' }
    }
    await applyProductionAction(fixture.pool, bulkId, actor, 'confirm_supplier', { supplier: '新供应商', quoterUnionId: 'on-quoter', needLaborConfirmation }, true)
    assert.equal(fixture.orders.get(bulkId)?.workflow_status, needLaborConfirmation ? '工费确认中' : '待合同下单')
    const quote = fixture.queries.find((item) => item.sql.includes('INSERT INTO production_quotes'))!
    assert.match(quote.sql, /VALUES \('local', 'production_orders', NULL, NULL/)
    assert.equal(quote.params[0], bulkId)
    const fields = JSON.parse(String(quote.params[4])).fields
    assert.deepEqual(fields.订单类型, ['大货'])
    assert.equal(fields.下单数量, 20)
    assert.equal(fixture.queries.filter((item) => item.sql.includes('INSERT INTO labor_fee_confirmations')).length, needLaborConfirmation ? 1 : 0)
    assert.ok(fixture.queries.some((item) => item.sql.includes('INSERT INTO supplier_contracts')))
    assert.equal(fixture.queries.some((item) => item.sql.includes('INSERT INTO outbox_messages') || item.sql.includes('INSERT INTO jobs')), false)
  })
}

test('same field values expose supplier confirmation immediately and accept it without assignment or CAD', async () => {
  for (const workflowStatus of ['待指派跟单员', '待提交CAD', '待确认CAD', '待确认供应商']) {
    const fixture = localSampleFixture('order_follower', true, true)
    const order = fixture.orders.get(sourceId)!
    Object.assign(order, { handler_union_id: actor.unionId, workflow_status: workflowStatus, cad_result: null })
    order.payload = { ...(order.payload as Record<string, unknown>), handlerId: 'stale-other', needsCadConfirmation: true, orderQuantity: 10 }
    const app = Fastify()
    await app.register(cookie)
    await registerProductionWorkspaceRoutes(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session', PRODUCTION_WORKSPACE_TEST_ONLY: 'true' }), fixture.pool)
    try {
      const response = await app.inject({ method: 'GET', url: `/api/production-workspace/${sourceId}`, headers: { cookie: 'test_session=test' } })
      assert.equal(response.statusCode, 200, response.body)
      assert.equal(response.json().status, '待确认供应商')
      assert.equal(response.json().canEditFollowerFields, true)
      assert.ok(response.json().actions.includes('confirm_supplier'))
      for (const action of ['confirm_order', 'submit_cad', 'confirm_cad']) assert.ok(!response.json().actions.includes(action))
    } finally { await app.close() }
    await applyProductionAction(fixture.pool, sourceId, actor, 'confirm_supplier', { supplier: '新供应商', quoterUnionId: 'on-quoter', needLaborConfirmation: true }, true)
    assert.equal(order.workflow_status, '工费确认中')
    assert.equal(order.cad_result, null)
    assert.ok(fixture.queries.some(({ sql }) => sql.includes('INSERT INTO labor_fee_confirmations')))
  }
})

test('supplier confirmation requires follower SKU and production requirements', async () => {
  const fixture = localSampleFixture('super_admin', true)
  const order = fixture.orders.get(sourceId)!
  order.workflow_status = '待确认供应商'
  order.cad_result = '可生产'
  order.payload = { ...(order.payload as Record<string, unknown>), followerSku: '', followerRequirements: '' }
  await assert.rejects(
    applyProductionAction(fixture.pool, sourceId, actor, 'confirm_supplier', { supplier: '新供应商', quoterUnionId: 'on-quoter', needLaborConfirmation: true }, true),
    /production_order_follower_sku_required/,
  )
  assert.equal(order.workflow_status, '待确认供应商')
})

test('same-person supplier confirmation rejects incomplete order type, quantity and deferred mold choice before downstream creation', async () => {
  for (const missing of ['type', 'quantity', 'mold', 'productImages']) {
    const fixture = localSampleFixture('order_follower', true, true)
    const order = fixture.orders.get(sourceId)!
    Object.assign(order, { handler_union_id: actor.unionId, workflow_status: '待指派跟单员', order_type: missing === 'type' ? null : '大货' })
    order.payload = { ...(order.payload as Record<string, unknown>), workflowChoicesDeferred: true, ...(missing === 'quantity' ? {} : { orderQuantity: 0 }), ...(missing === 'mold' ? {} : { needsMold: false }), ...(missing === 'productImages' ? {} : { needsProductImages: false }) }
    await assert.rejects(applyProductionAction(fixture.pool, sourceId, actor, 'confirm_supplier', { supplier: '新供应商', quoterUnionId: 'on-quoter', needLaborConfirmation: true }, true), /production_order_supplier_details_required/)
    assert.ok(!fixture.queries.some(({ sql }) => sql.includes('INSERT INTO production_quotes') || sql.includes('INSERT INTO labor_fee_confirmations') || sql === 'COMMIT'))
  }
})

test('same-person supplier confirmation accepts saved zero quantity and explicit mold choice without assignment or CAD', async () => {
  const fixture = localSampleFixture('order_follower', true, true)
  const order = fixture.orders.get(sourceId)!
  Object.assign(order, { handler_union_id: actor.unionId, workflow_status: '待指派跟单员', order_type: '大货', cad_result: null })
  order.payload = { ...(order.payload as Record<string, unknown>), workflowChoicesDeferred: true, orderQuantity: 0, needsMold: false, needsProductImages: false }
  await applyProductionAction(fixture.pool, sourceId, actor, 'confirm_supplier', { supplier: '新供应商', quoterUnionId: 'on-quoter', needLaborConfirmation: true }, true)
  assert.equal(order.workflow_status, '工费确认中')
  const quote = fixture.queries.find(({ sql }) => sql.includes('INSERT INTO production_quotes'))!
  assert.equal(JSON.parse(String(quote.params[4])).fields.下单数量, 0)
  assert.equal(order.cad_result, null)
})

test('same-person supplier confirmation cannot replace missing saved business quantity with an action input', async () => {
  const fixture = localSampleFixture('order_follower', true, true)
  const order = fixture.orders.get(sourceId)!
  Object.assign(order, { handler_union_id: actor.unionId, workflow_status: '待指派跟单员', order_type: '大货' })
  order.payload = { ...(order.payload as Record<string, unknown>), workflowChoicesDeferred: true, needsMold: false, needsProductImages: false }
  await assert.rejects(applyProductionAction(fixture.pool, sourceId, actor, 'confirm_supplier', { supplier: '新供应商', quoterUnionId: 'on-quoter', needLaborConfirmation: true, orderQuantity: 0 }, true), /production_order_supplier_details_required/)
  assert.ok(!fixture.queries.some(({ sql }) => sql.includes('INSERT INTO production_quotes') || sql.includes('INSERT INTO labor_fee_confirmations') || sql === 'COMMIT'))
})

for (const needLaborConfirmation of [true, false]) {
  test(`supplier confirmation requires saved final images before any writes, labor=${needLaborConfirmation}`, async () => {
    for (const feishuRecordId of [null, 'rec-existing']) for (const images of [undefined, [], [null], [{}], [{ name: '图片.jpg' }], [{ asset_id: 'video', name: '视频.mp4', content_type: 'video/mp4' }]]) {
      const fixture = localSampleFixture('super_admin', true)
      const order = fixture.orders.get(sourceId)!
      order.workflow_status = '待确认供应商'
      order.cad_result = '可生产'
      order.feishu_record_id = feishuRecordId
      order.payload = { ...(order.payload as Record<string, unknown>), material: '18K', finalConfirmationImages: images, cadImages: [{ asset_id: 'cad', name: 'CAD.jpg' }] }
      await assert.rejects(
        applyProductionAction(fixture.pool, sourceId, actor, 'confirm_supplier', { supplier: '新供应商', quoterUnionId: 'on-quoter', needLaborConfirmation }, true),
        { message: 'production_order_final_confirmation_images_required', statusCode: 400 },
      )
      assert.equal(order.workflow_status, '待确认供应商')
      assert.ok(fixture.queries.some(({ sql }) => sql === 'ROLLBACK'))
      assert.equal(fixture.queries.some(({ sql }) => /^(INSERT|UPDATE)/.test(sql)), false)
    }
  })
}

test('supplier confirmation rejects skipping labor for non-gold non-accessory orders', async () => {
  const fixture = localSampleFixture('super_admin', true)
  const order = fixture.orders.get(sourceId)!
  order.workflow_status = '待确认供应商'
  order.cad_result = '可生产'
  order.payload = { ...(order.payload as Record<string, unknown>), material: 'S925' }
  await assert.rejects(
    applyProductionAction(fixture.pool, sourceId, actor, 'confirm_supplier', { supplier: '新供应商', quoterUnionId: 'on-quoter', needLaborConfirmation: false }, true),
    /production_order_labor_skip_unsupported/,
  )
  assert.equal(order.workflow_status, '待确认供应商')
  assert.equal((order.payload as Record<string, unknown>).skipLaborConfirmation, undefined)
})

test('invalid bulk quantities do not create a copy or complete the sample', async () => {
  for (const orderQuantity of [undefined, null, 0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, Number.NaN, Number.POSITIVE_INFINITY]) {
    const fixture = localSampleFixture()
    await assert.rejects(applyProductionAction(fixture.pool, sourceId, actor, 'confirm_sample', { sampleResult: '确认做大货', orderQuantity, needsMold: false, needsProductImages: true }, true), /production_order_bulk_quantity_invalid/)
    assert.equal(fixture.orders.size, 1)
    assert.equal(fixture.orders.get(sourceId)?.workflow_status, '待确认样品')
  }
})

test('sample conversion requires a fresh explicit mold choice even when the source has a saved choice', async () => {
  for (const needsMold of [undefined, null, '', 'false', 0]) {
    const fixture = localSampleFixture()
    const original = fixture.orders.get(sourceId)!
    original.payload = { ...(original.payload as Record<string, unknown>), needsMold: true }
    await assert.rejects(
      applyProductionAction(fixture.pool, sourceId, actor, 'confirm_sample', { sampleResult: '确认做大货', orderQuantity: 20, needsMold: needsMold as boolean, needsProductImages: true }, true),
      { message: 'production_order_needs_mold_required', statusCode: 400 },
    )
    assert.equal(fixture.orders.size, 1)
    assert.equal(original.workflow_status, '待确认样品')
    assert.equal(fixture.queries.some(({ sql }) => /^(INSERT|UPDATE)/.test(sql)), false)
    assert.ok(fixture.queries.some(({ sql }) => sql === 'ROLLBACK'))
  }
})

for (const needsProductImages of [undefined, 'false', 0]) test(`conversion rejects invalid product image choice ${needsProductImages}`, async () => {
  const fixture = localSampleFixture()
  const original = fixture.orders.get(sourceId)!
  original.payload = { ...(original.payload as Record<string, unknown>), needsProductImages: true }
  await assert.rejects(applyProductionAction(fixture.pool, sourceId, actor, 'confirm_sample', {
    sampleResult: '确认做大货', orderQuantity: 20, needsMold: false, needsProductImages: needsProductImages as boolean | undefined,
  }, true), { message: 'production_order_needs_product_images_required', statusCode: 400 })
  assert.equal(original.workflow_status, '待确认样品')
  assert.equal(fixture.orders.size, 1)
  assert.equal(fixture.queries.some(({ sql }) => /^(INSERT|UPDATE)/.test(sql)), false)
})

for (const needsMold of [true, false]) test(`conversion saves fresh workflow choices ${needsMold} and resets the new bulk media round only`, async () => {
  const fixture = localSampleFixture()
  const original = fixture.orders.get(sourceId)!
  original.payload = { ...(original.payload as Record<string, unknown>), needsMold: !needsMold, needsProductImages: !needsMold,
    moldImages: [{ asset_id: 'old-mold' }], moldPhotosSubmittedAt: 'old-submitted', moldConfirmedAt: 'old-confirmed',
    fields: { 模具影像: [{ file_token: 'old-mold' }], 样品实物图: [{ file_token: 'old-sample' }], 备注: '0' } }
  const before = structuredClone(original.payload)
  const result = await applyProductionAction(fixture.pool, sourceId, actor, 'confirm_sample', { sampleResult: '确认做大货', orderQuantity: 20, needsMold, needsProductImages: needsMold }, true)
  const bulk = fixture.orders.get(result.copiedOrderId!)!
  const saved = bulk.payload as Record<string, unknown>
  assert.equal(saved.needsMold, needsMold)
  assert.equal(saved.needsProductImages, needsMold)
  assert.equal(bulk.workflow_status, '待确认供应商')
  for (const key of ['moldImages', 'moldPhotosSubmittedAt', 'moldConfirmedAt']) assert.equal(saved[key], undefined)
  assert.deepEqual(saved.fields, { 模具影像: [], 样品实物图: [], 备注: '0' })
  assert.deepEqual(original.payload, before)
  const audit = fixture.queries.find(({ sql }) => sql.includes("'production_order.create'"))
  assert.equal((audit?.params[4] as Record<string, unknown>).needsMold, needsMold)
  assert.equal((audit?.params[4] as Record<string, unknown>).needsProductImages, needsMold)
})

test('bulk orders cannot be converted into another bulk order during product confirmation', async () => {
  const fixture = localSampleFixture()
  const result = await applyProductionAction(fixture.pool, sourceId, actor, 'confirm_sample', { sampleResult: '确认做大货', orderQuantity: 20, needsMold: false, needsProductImages: false }, true)
  const bulkId = result.copiedOrderId!
  fixture.orders.get(bulkId)!.workflow_status = '待确认样品'
  await assert.rejects(
    applyProductionAction(fixture.pool, bulkId, actor, 'confirm_sample', { sampleResult: '确认做大货', orderQuantity: 20, needsMold: false, needsProductImages: false }, true),
    /production_order_bulk_conversion_sample_only/,
  )
  assert.equal(fixture.orders.size, 2)
})

test('a bulk copy failure rolls back before completing the sample', async () => {
  const fixture = localSampleFixture()
  fixture.failCopy()
  await assert.rejects(applyProductionAction(fixture.pool, sourceId, actor, 'confirm_sample', { sampleResult: '确认做大货', orderQuantity: 20, needsMold: true, needsProductImages: false }, true), /copy_insert_failed/)
  assert.equal(fixture.orders.size, 1)
  assert.equal(fixture.orders.get(sourceId)?.workflow_status, '待确认样品')
  assert.equal(fixture.queries.some((item) => item.sql === 'COMMIT'), false)
})

test('bulk confirmation returns wrong media to the follower, requires a reason and clears the round', async () => {
  const fixture = localSampleFixture('super_admin')
  const order = fixture.orders.get(sourceId)!
  order.order_type = '大货'
  order.payload = {
    ...(order.payload as Record<string, unknown>),
    needsProductImages: true,
    sampleImages: [{ asset_id: 'wrong', name: 'wrong.jpg', content_type: 'image/jpeg' }],
    samplePhotosSubmittedAt: '2026-12-08T03:00:00.000Z',
    fields: { 样品实物图: [{ file_token: 'wrong' }], 备注: '保留' },
  }
  await assert.rejects(
    applyProductionAction(fixture.pool, sourceId, actor, 'confirm_sample', { sampleResult: '退回重交影像' }, true),
    { message: 'production_order_reason_required', statusCode: 400 },
  )
  assert.equal(order.workflow_status, '待确认样品')

  const result = await applyProductionAction(fixture.pool, sourceId, actor, 'confirm_sample', { sampleResult: '退回重交影像', reason: '影像不是本单' }, true)
  assert.equal(result.workflow_status, '待提交样品图')
  assert.equal(result.sample_result, null)
  const saved = order.payload as Record<string, unknown>
  assert.equal(saved.sampleImages, undefined)
  assert.equal(saved.samplePhotosSubmittedAt, undefined)
  assert.deepEqual(saved.fields, { 样品实物图: [], 备注: '保留' })
  const comment = fixture.queries.find(({ sql }) => sql.includes('INSERT INTO production_order_comments'))
  assert.equal(comment?.params[3], '影像不是本单')
  const audit = fixture.queries.find(({ sql }) => sql.includes('INSERT INTO audit_logs'))
  assert.equal((audit?.params[5] as Record<string, unknown>).sampleResult, '退回重交影像')
})

test('bulk confirmation rejects image returns when the order does not require product images or uses another sample result', async () => {
  for (const change of [
    { payload: { needsProductImages: false }, sampleResult: '退回重交影像' },
    { payload: { needsProductImages: true }, sampleResult: '重新做' },
  ]) {
    const fixture = localSampleFixture('super_admin')
    const order = fixture.orders.get(sourceId)!
    order.order_type = '大货'
    order.payload = { ...(order.payload as Record<string, unknown>), ...change.payload }
    await assert.rejects(
      applyProductionAction(fixture.pool, sourceId, actor, 'confirm_sample', { sampleResult: change.sampleResult, reason: '影像不是本单' }, true),
      { message: 'production_order_sample_result_invalid', statusCode: 400 },
    )
    assert.equal(order.workflow_status, '待确认样品')
  }
})

test('HTTP single and batch routes allow desktop direct inbound for no-media bulk and reject media-required without mobile headers', async () => {
  const fixture = localSampleFixture('super_admin')
  const order = fixture.orders.get(sourceId)!
  order.order_type = '大货'
  order.workflow_status = '待提交样品图'
  order.payload = { ...(order.payload as Record<string, unknown>), needsProductImages: false }
  const app = Fastify()
  await app.register(cookie)
  await registerProductionWorkspaceRoutes(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session', PRODUCTION_WORKSPACE_TEST_ONLY: 'true' }), fixture.pool)
  try {
    const desktopAction = await app.inject({
      method: 'POST',
      url: `/api/production-workspace/${sourceId}/actions`,
      headers: { cookie: 'test_session=test' },
      payload: { action: 'submit_sample_photos' },
    })
    assert.equal(desktopAction.statusCode, 200, desktopAction.body)
    assert.equal(desktopAction.json().workflow_status, '已完成')
    assert.equal(desktopAction.json().sample_result, '入库发货')

    order.order_type = '样品'
    order.workflow_status = '待提交样品图'
    order.sample_result = null
    order.shipped = null
    const sampleDesktopAction = await app.inject({
      method: 'POST',
      url: `/api/production-workspace/${sourceId}/actions`,
      headers: { cookie: 'test_session=test' },
      payload: { action: 'submit_sample_photos' },
    })
    assert.equal(sampleDesktopAction.statusCode, 200, sampleDesktopAction.body)
    assert.equal(sampleDesktopAction.json().workflow_status, '已完成')
    assert.equal(sampleDesktopAction.json().sample_result, '入库发货')
    assert.equal(sampleDesktopAction.json().shipped, '已发货')

    order.order_type = '大货'
    order.workflow_status = '待提交样品图'
    order.sample_result = null
    order.shipped = null
    const batchRes = await app.inject({
      method: 'POST',
      url: '/api/production-workspace/batch',
      headers: { cookie: 'test_session=test' },
      payload: { ids: [sourceId], action: 'submit_sample_photos' },
    })
    assert.equal(batchRes.statusCode, 200, batchRes.body)
    assert.deepEqual(batchRes.json().results, [{ id: sourceId, ok: true }])

    order.workflow_status = '待提交样品图'
    order.sample_result = null
    order.shipped = null
    order.payload = { ...(order.payload as Record<string, unknown>), needsProductImages: true }
    const blockedSingle = await app.inject({
      method: 'POST',
      url: `/api/production-workspace/${sourceId}/actions`,
      headers: { cookie: 'test_session=test' },
      payload: { action: 'submit_sample_photos' },
    })
    assert.equal(blockedSingle.statusCode, 403)
    assert.equal(blockedSingle.json().error, 'production_order_mobile_required')
  } finally {
    await app.close()
  }
})
