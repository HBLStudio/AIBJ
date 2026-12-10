import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import { applyProductionAction } from './production-order-actions.js'
import { assertProductionAttachmentsEditable } from './production-order-detail.js'
import { productionTodoSql } from './production-order-list-query.js'

const media = [{ name: 'mold.jpg', content_type: 'image/jpeg' }, { name: 'mold.mov', content_type: 'video/quicktime' }]
function fixture(status = '待提交模具影像', payload: Record<string, unknown> = { moldImages: media }, roles = ['order_follower'], actor = 'follower') {
  const writes: Array<{ sql: string; params: unknown[] }> = []
  const row = {
    id: 'mold-order', feishu_record_id: null, quote_id: null, quote_version: null, created_by: null,
    create_method: 'manual', order_type: '大货', void_status: null, cad_result: '可生产',
    sample_result: null, remake_result: null, shipped: null,
    handler_union_id: 'follower', salesperson_union_id: 'sales', payload, workflow_status: status,
    contract_exported_at: '2026-11-10',
  }
  const client = {
    query: async (sql: string, params: unknown[] = []) => {
      writes.push({ sql, params })
      if (sql.includes('SELECT DISTINCT r.code')) return { rows: roles.map(code => ({ code })) }
      if (sql.includes('FOR UPDATE OF po')) return { rows: [row] }
      if (sql.includes('INSERT INTO audit_logs')) return { rows: [{ id: 'audit-mold' }] }
      return { rows: [] }
    },
    release() {},
  }
  // Keep legacy/custom policy grants enabled: ownership must still be checked by the action.
  const pool = {
    query: async () => ({ rows: roles.map((code) => ({ code })) }),
    connect: async () => client,
  } as unknown as Pool
  return { row, writes, run: (action: 'submit_mold_photos' | 'confirm_mold' | 'submit_sample_photos' | 'confirm_sample') =>
    applyProductionAction(pool, row.id, { userId: 'user', unionId: actor, grayEnabled: true }, action, action === 'confirm_sample' ? { sampleResult: '入库发货' } : {}) }
}

for (const [status, action] of [['待提交模具影像', 'submit_mold_photos'], ['待提交样品图', 'submit_sample_photos']] as const) {
  test(`design developer submits assigned media: ${action}`, async () => {
    const f = fixture(status, { moldImages: media, sampleImages: media }, ['design_dev'], 'follower')
    const result = await f.run(action)
    assert.equal(result.workflow_status, action === 'submit_mold_photos' ? '待确认模具影像' : '待确认样品')
    assert.ok(f.writes.some(({ sql }) => sql === 'COMMIT'))
  })
  test(`design owner cannot submit another follower's media: ${action}`, async () => {
    const f = fixture(status, { moldImages: media, sampleImages: media }, ['design_dev'], 'sales')
    await assert.rejects(f.run(action), { statusCode: 403 })
    assert.equal(f.writes.some(({ sql }) => sql.startsWith('UPDATE production_orders')), false)
  })
}

test('assigned follower submits complete mold media and preserves the product result', async () => {
  const f = fixture()
  const result = await f.run('submit_mold_photos')
  assert.equal(result.workflow_status, '待确认模具影像')
  const payload = f.writes.find(({ sql }) => sql.startsWith('UPDATE production_orders'))!.params[1] as Record<string, unknown>
  assert.deepEqual(payload.moldImages, media)
  assert.ok(payload.moldPhotosSubmittedAt)
  assert.equal(payload.samplePhotosSubmittedAt, undefined)
  assert.equal(result.sample_result, undefined)
  assert.ok(f.writes.some(({ sql }) => sql === 'COMMIT'))
})

test('assigned sales confirms mold, records its confirmation and waits for separate product media', async () => {
  const f = fixture('待确认模具影像', { moldImages: media, moldPhotosSubmittedAt: '2026-11-10' }, ['sales'], 'sales')
  const result = await f.run('confirm_mold')
  assert.equal(result.workflow_status, '待提交样品图')
  const payload = f.writes.find(({ sql }) => sql.startsWith('UPDATE production_orders'))!.params[1] as Record<string, unknown>
  assert.ok(payload.moldConfirmedAt)
  assert.equal(payload.moldPhotosSubmittedAt, '2026-11-10')
  assert.deepEqual(payload.moldImages, media)
  assert.equal(result.sample_result, undefined)
  assert.equal(result.shipped, undefined)
  assert.ok(f.writes.some(({ sql }) => sql.includes('INSERT INTO audit_logs') && sql.includes('production_order')))
})

for (const [action, status, roles, actor] of [
  ['submit_mold_photos', '待提交模具影像', ['sales'], 'sales'],
  ['submit_mold_photos', '待提交模具影像', ['sales', 'order_follower'], 'sales'],
  ['submit_mold_photos', '待提交模具影像', ['order_follower'], 'other-follower'],
  ['confirm_mold', '待确认模具影像', ['order_follower'], 'follower'],
  ['confirm_mold', '待确认模具影像', ['sales', 'order_follower'], 'follower'],
  ['confirm_mold', '待确认模具影像', ['sales'], 'other-sales'],
  ['submit_sample_photos', '待提交样品图', ['sales', 'order_follower'], 'sales'],
  ['confirm_sample', '待确认样品', ['sales', 'order_follower'], 'follower'],
] as const) {
  test(`${action} rejects non-owner ${actor} even with an old permission grant`, async () => {
    const f = fixture(status, { moldImages: media, sampleImages: media }, [...roles], actor)
    await assert.rejects(f.run(action), (error: unknown) => [403, 404].includes((error as { statusCode: number }).statusCode))
    assert.equal(f.writes.some(({ sql }) => sql.startsWith('UPDATE production_orders')), false)
    assert.ok(f.writes.some(({ sql }) => sql === 'ROLLBACK'))
  })
}

for (const [action, status, roles, actor] of [
  ['submit_mold_photos', '待确认模具影像', ['order_follower'], 'follower'],
  ['confirm_mold', '待提交模具影像', ['sales'], 'sales'],
  ['confirm_mold', '待提交样品图', ['sales'], 'sales'],
  ['submit_sample_photos', '待确认模具影像', ['order_follower'], 'follower'],
  ['confirm_sample', '待确认模具影像', ['sales'], 'sales'],
] as const) {
  test(`stale or bypass action ${action} from ${status} is rejected without changing data`, async () => {
    const f = fixture(status, { moldImages: media }, [...roles], actor)
    await assert.rejects(f.run(action), { statusCode: 409 })
    assert.equal(f.writes.some(({ sql }) => sql.startsWith('UPDATE production_orders')), false)
  })
}

for (const [action, status, payload, roles, actor, expectedStatus] of [
  ['submit_mold_photos', '待提交模具影像', { moldImages: [media[0]] }, ['order_follower'], 'follower', '待确认模具影像'],
  ['submit_sample_photos', '待提交样品图', { sampleImages: [media[0]] }, ['order_follower'], 'follower', '待确认样品'],
  ['confirm_mold', '待确认模具影像', { moldImages: [media[0]] }, ['sales'], 'sales', '待提交样品图'],
] as const) {
  test(`${action} accepts a photo without requiring a video`, async () => {
    const f = fixture(status, payload, roles, actor)
    const result = await f.run(action)
    assert.equal(result.workflow_status, expectedStatus)
    assert.ok(f.writes.some(({ sql }) => sql === 'COMMIT'))
  })
}

for (const [action, status, roles, actor] of [
  ['submit_mold_photos', '待提交模具影像', ['order_follower'], 'follower'],
  ['submit_sample_photos', '待提交样品图', ['order_follower'], 'follower'],
  ['confirm_mold', '待确认模具影像', ['sales'], 'sales'],
] as const) {
  test(`${action} still requires a photo when only a video is present`, async () => {
    const f = fixture(status, { moldImages: [media[1]], sampleImages: [media[1]] }, roles, actor)
    await assert.rejects(f.run(action), { message: 'production_order_sample_photo_required', statusCode: 400 })
    assert.equal(f.writes.some(({ sql }) => sql.startsWith('UPDATE production_orders')), false)
  })
}

test('mold upload is writable only by its follower during submission, then locks for review', () => {
  const follower = { followerPolicy: true, salesPolicy: false, isSuperAdmin: false, isAssignedFollower: true, isSalesOwner: false, workflowStatus: '待提交模具影像' }
  assert.doesNotThrow(() => assertProductionAttachmentsEditable(follower, ['moldImages']))
  for (const input of [
    { ...follower, workflowStatus: '待确认模具影像' },
    { ...follower, workflowStatus: '待提交样品图' },
    { ...follower, isAssignedFollower: false },
    { ...follower, isAssignedFollower: false, isSalesOwner: true, salesPolicy: true },
  ]) assert.throws(() => assertProductionAttachmentsEditable(input, ['moldImages']), { statusCode: 409 })
})

test('my tasks assigns mold submission to follower and independent confirmation to sales', () => {
  assert.match(productionTodoSql(false, true), /'待提交模具影像'/)
  assert.doesNotMatch(productionTodoSql(false, true), /'待确认模具影像'/)
  assert.match(productionTodoSql(true, false), /'待确认模具影像'/)
  assert.doesNotMatch(productionTodoSql(true, false), /'待提交模具影像'/)
})

test('no-media bulk order directly completes inbound on follower step without photos or mobile header', async () => {
  const f = fixture('待提交样品图', { needsProductImages: false }, ['order_follower'], 'follower')
  const result = await applyProductionAction(
    { query: async () => ({ rows: [{ code: 'order_follower' }] }), connect: async () => ({ query: async (sql: string, params: unknown[] = []) => { f.writes.push({ sql, params }); if (sql.includes('SELECT DISTINCT r.code')) return { rows: [{ code: 'order_follower' }] }; if (sql.includes('FOR UPDATE OF po')) return { rows: [f.row] }; if (sql.includes('INSERT INTO audit_logs')) return { rows: [{ id: 'audit-1' }] }; return { rows: [] } }, release() {} }) } as unknown as Pool,
    f.row.id,
    { userId: 'user', unionId: 'follower', grayEnabled: true },
    'submit_sample_photos',
    { isMobileRequest: false },
  )
  assert.equal(result.workflow_status, '已完成')
  assert.equal(result.sample_result, '入库发货')
  assert.equal(result.shipped, '已发货')
  assert.ok(f.writes.some(({ sql }) => sql === 'COMMIT'))
})

test('no-media sample order also directly completes inbound without photos or mobile header while media-required still demands mobile', async () => {
  const f = fixture('待提交样品图', { needsProductImages: false }, ['order_follower'], 'follower')
  f.row.order_type = '样品'
  const pool = {
    query: async () => ({ rows: [{ code: 'order_follower' }] }),
    connect: async () => ({
      query: async (sql: string, params: unknown[] = []) => {
        f.writes.push({ sql, params })
        if (sql.includes('SELECT DISTINCT r.code')) return { rows: [{ code: 'order_follower' }] }
        if (sql.includes('FOR UPDATE OF po')) return { rows: [f.row] }
        if (sql.includes('INSERT INTO audit_logs')) return { rows: [{ id: 'audit-2' }] }
        return { rows: [] }
      },
      release() {},
    }),
  } as unknown as Pool
  const sampleResult = await applyProductionAction(pool, f.row.id, { userId: 'user', unionId: 'follower', grayEnabled: true }, 'submit_sample_photos', { isMobileRequest: false })
  assert.equal(sampleResult.workflow_status, '已完成')
  assert.equal(sampleResult.sample_result, '入库发货')
  assert.equal(sampleResult.shipped, '已发货')

  f.row.payload = { needsProductImages: true, sampleImages: [media[0]] }
  await assert.rejects(
    applyProductionAction(pool, f.row.id, { userId: 'user', unionId: 'follower', grayEnabled: true }, 'submit_sample_photos', { isMobileRequest: false }),
    { message: 'production_order_mobile_required', statusCode: 403 },
  )
})

test('confirm_mold on no-media bulk advances to follower step 待提交样品图 instead of skipping to sales', async () => {
  const f = fixture('待确认模具影像', { needsProductImages: false, moldImages: [media[0]] }, ['sales'], 'sales')
  const result = await f.run('confirm_mold')
  assert.equal(result.workflow_status, '待提交样品图')
})
