import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { applyProductionAction } from './production-order-actions.js'
import { notifyProductionStateChange } from './production-state-changes.js'
import { mapProductionHistoryEntry } from './production-order-history.js'
import { productionImageKeys, productionListStatus } from './production-order-fields.js'
import {
  PRODUCTION_ACTIONS,
  productionActionAllowed,
  productionActionsFor,
  productionCanDirectVoid,
  productionCanRequestPause,
  productionCanRequestResume,
  productionMatchesView,
} from '../../shared/production-order-workflow.js'

const orderId = '44444444-4444-4444-8444-444444444444'

async function withTempScreenshot<T>(fn: (file: { filename: string; mimetype: string; filepath: string }, dataDir: string) => Promise<T>) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-state-change-test-'))
  const filepath = path.join(dir, 'supplier-chat.png')
  await fs.writeFile(filepath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]))
  try {
    return await fn({ filename: '供应商确认截图.png', mimetype: 'image/png', filepath }, dir)
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
}

function createOrderFixture(initial: Partial<{
  workflow_status: string
  pause_status: string | null
  close_status: string | null
  void_status: string | null
  remake_result: string | null
  shipped: string | null
  handler_union_id: string | null
  salesperson_union_id: string | null
  contract_exported_at: string | null
  contract_previously_issued: boolean
  payload: Record<string, unknown>
}> = {}) {
  const row = {
    id: orderId,
    feishu_record_id: null,
    quote_id: null,
    quote_version: null,
    created_by: 'sales-user',
    create_method: 'manual',
    order_type: '样品',
    void_status: null as string | null,
    cad_result: '可生产' as string | null,
    sample_result: null as string | null,
    remake_result: null as string | null,
    shipped: null as string | null,
    handler_union_id: 'on-follower' as string | null,
    salesperson_union_id: 'on-sales' as string | null,
    payload: { origin: 'test', sku: 'PAUSE-001', supplier: '测试供应商', quoterUnionId: 'on-quoter', purchaserUnionId: 'on-purchaser' } as Record<string, unknown>,
    contract_exported_at: '2026-12-20T08:00:00Z' as string | null,
    contract_previously_issued: true,
    workflow_status: '待提交样品图',
    close_status: null as string | null,
    pause_status: null as string | null,
    pause_requested_by_union_id: null as string | null,
    pause_requested_at: null as Date | null,
    pause_request_note: null as string | null,
    pause_confirmed_by_union_id: null as string | null,
    pause_confirmed_at: null as Date | null,
    pause_confirm_note: null as string | null,
    material: 'S925',
    ...initial,
  }
  const stateChanges: Array<Record<string, unknown>> = []
  const fileAssets: Array<unknown[]> = []
  const audits: Array<{ action: string; before: unknown; after: unknown }> = []
  const queries: Array<{ sql: string; params?: unknown[] }> = []

  const roleMap: Record<string, string[]> = {
    'on-sales': ['sales'],
    'on-follower': ['order_follower'],
    'on-admin': ['super_admin'],
  }

  const queryForActor = (actorUnionId: string) => async (sql: string, params?: unknown[]) => {
    queries.push({ sql, params })
    if (sql.includes('SELECT DISTINCT r.code')) {
      return { rows: (roleMap[actorUnionId] ?? ['super_admin']).map((code) => ({ code })) }
    }
    if (sql.includes('SELECT po.id, po.feishu_record_id')) {
      return { rows: [{ ...row, payload: structuredClone(row.payload) }] }
    }
    if (sql.startsWith('INSERT INTO file_assets')) {
      fileAssets.push(params ?? [])
      return { rows: [] }
    }
    if (sql.includes('INSERT INTO production_order_state_changes')) {
      const id = `sc-${stateChanges.length + 1}`
      stateChanges.push({ id, sql, params })
      return { rows: [{ id }] }
    }
    if (sql.includes('UPDATE production_order_state_changes')) {
      const pending = [...stateChanges].reverse().find((item) => item.status !== 'confirmed')
      if (pending) {
        pending.status = 'confirmed'
        pending.confirmParams = params
        return { rows: [{ id: pending.id }] }
      }
      return { rows: [] }
    }
    if (sql.startsWith('UPDATE production_orders SET')) {
      if (params && params.length >= 2 && params[1] && typeof params[1] === 'object') {
        row.payload = structuredClone(params[1] as Record<string, unknown>)
      }
      for (const match of sql.matchAll(/(\w+)\s*=\s*\$(\d+)/g)) {
        const col = match[1]
        const idx = Number(match[2]) - 1
        if (col in row) {
          ;(row as Record<string, unknown>)[col] = params?.[idx]
        }
      }
      if (/pause_status\s*=\s*NULL/i.test(sql)) row.pause_status = null
      return { rows: [] }
    }
    if (sql.includes('INSERT INTO audit_logs')) {
      audits.push({
        action: String(params?.[2] ?? ''),
        before: params?.[4],
        after: params?.[5],
      })
      return { rows: [{ id: `audit-${audits.length}` }] }
    }
    return { rows: [{ allowed: true }] }
  }

  const poolFor = (actorUnionId: string) => {
    const q = queryForActor(actorUnionId)
    const client = { query: q, release: () => undefined }
    return { query: q, connect: async () => client } as never
  }

  return { row, stateChanges, fileAssets, audits, queries, poolFor }
}

test('pause -> confirm_pause -> resume -> confirm_resume locks workflow in between and restores original step with screenshots', async () => {
  await withTempScreenshot(async (file, dataDir) => {
    const f = createOrderFixture({ workflow_status: '待提交样品图' })
    const config = { PUBLIC_BASE_URL: 'https://pcm.example.com', WEB_BASE_URL: 'https://pcm.example.com', BUSINESS_DATA_DIR: dataDir }

    // 1. Sales initiates pause (reason required)
    await assert.rejects(
      applyProductionAction(f.poolFor('on-sales'), orderId, { userId: 'u-sales', unionId: 'on-sales', name: '业务小王' }, 'request_pause', { reason: '  ' }, false, config),
      { statusCode: 400, message: 'production_order_reason_required' },
    )
    const reqPause = await applyProductionAction(
      f.poolFor('on-sales'),
      orderId,
      { userId: 'u-sales', unionId: 'on-sales', name: '业务小王' },
      'request_pause',
      { reason: '客户要求修改尺寸，先暂停生产' },
      false,
      config,
    )
    assert.equal(reqPause.pause_status, '待确认暂停')
    assert.equal(f.row.workflow_status, '待提交样品图')
    assert.equal(f.row.pause_status, '待确认暂停')

    // 2. While pending pause confirmation, normal workflow actions and void are locked
    await assert.rejects(
      applyProductionAction(f.poolFor('on-follower'), orderId, { userId: 'u-follow', unionId: 'on-follower', name: '跟单小李' }, 'submit_sample_photos', { isMobileRequest: true }, false, config),
      { statusCode: 409 },
    )
    await assert.rejects(
      applyProductionAction(f.poolFor('on-sales'), orderId, { userId: 'u-sales', unionId: 'on-sales', name: '业务小王' }, 'void', { reason: '测试' }, false, config),
      { statusCode: 409 },
    )

    // 3. Follower cannot confirm pause without uploading supplier screenshot
    await assert.rejects(
      applyProductionAction(f.poolFor('on-follower'), orderId, { userId: 'u-follow', unionId: 'on-follower', name: '跟单小李' }, 'confirm_pause', {}, false, config),
      { statusCode: 400, message: 'production_order_supplier_screenshot_required' },
    )

    // 4. Follower uploads screenshot and confirms pause
    const confPause = await applyProductionAction(
      f.poolFor('on-follower'),
      orderId,
      { userId: 'u-follow', unionId: 'on-follower', name: '跟单小李' },
      'confirm_pause',
      { reason: '供应商已微信回复收到暂停通知', confirmationFiles: [file] },
      false,
      config,
    )
    assert.equal(confPause.pause_status, '已暂停')
    assert.equal(f.row.workflow_status, '待提交样品图')
    assert.equal(f.fileAssets.length, 1)
    assert.equal(Array.isArray(f.row.payload.supplierConfirmImages), true)
    assert.equal((f.row.payload.supplierConfirmImages as unknown[]).length, 1)
    assert.ok(productionImageKeys(f.row.payload).has(String(f.fileAssets[0]![0])))

    // 5. While paused, normal workflow progression is locked; sales can initiate resume
    await assert.rejects(
      applyProductionAction(f.poolFor('on-follower'), orderId, { userId: 'u-follow', unionId: 'on-follower' }, 'submit_sample_photos', { isMobileRequest: true }, false, config),
      { statusCode: 409 },
    )
    const reqResume = await applyProductionAction(
      f.poolFor('on-sales'),
      orderId,
      { userId: 'u-sales', unionId: 'on-sales', name: '业务小王' },
      'request_resume',
      { reason: '客户确认尺寸，恢复生产' },
      false,
      config,
    )
    assert.equal(reqResume.pause_status, '待确认启用')
    assert.equal(f.row.workflow_status, '待提交样品图')

    // 6. Follower confirms resume with screenshot -> restores original workflow step
    await assert.rejects(
      applyProductionAction(f.poolFor('on-follower'), orderId, { userId: 'u-follow', unionId: 'on-follower' }, 'confirm_resume', {}, false, config),
      { statusCode: 400, message: 'production_order_supplier_screenshot_required' },
    )
    const confResume = await applyProductionAction(
      f.poolFor('on-follower'),
      orderId,
      { userId: 'u-follow', unionId: 'on-follower', name: '跟单小李' },
      'confirm_resume',
      { reason: '供应商已回复继续生产', confirmationFiles: [file] },
      false,
      config,
    )
    assert.equal(confResume.pause_status, null)
    assert.equal(f.row.pause_status, null)
    assert.equal(f.row.workflow_status, '待提交样品图')
    assert.equal(f.fileAssets.length, 2)
    assert.equal((f.row.payload.supplierConfirmImages as unknown[]).length, 2)

    // 7. History entry renders supplier confirmation screenshot attachments
    const confirmAudit = f.audits.find((a) => a.action === 'production_order.confirm_pause')!
    const historyEntry = mapProductionHistoryEntry(
      { id: 'audit-2', action: confirmAudit.action, actor_name: '跟单小李', created_at: '2026-12-25T02:00:00Z', before_value: confirmAudit.before, after_value: confirmAudit.after },
      { canSeeSupplier: true, canSeeFollowerSku: true },
      new Map(),
      orderId,
    )
    assert.equal(historyEntry.label, '确认暂停生产')
    const screenshotChange = historyEntry.changes.find((c) => c.label === '供应商确认截图')
    assert.ok(screenshotChange)
    assert.equal(screenshotChange.afterAttachments?.length, 1)
  })
})

test('terminal orders (已完成, 已结单, 已退货, 已作废) forbid pause, resume, and void', () => {
  const base = {
    createMethod: 'manual', orderType: '样品', voidStatus: null, cadResult: '可生产',
    sampleResult: null, remakeResult: null, shipped: null, contractExportedAt: '2026-12-20T00:00:00Z',
    handlerUnionId: 'on-follower', salespersonUnionId: 'on-sales', orderQuantity: 10,
  }
  for (const state of [
    { ...base, workflowStatus: '已完成' },
    { ...base, workflowStatus: '已结单' },
    { ...base, workflowStatus: '已作废', remakeResult: '确认退货' },
    { ...base, workflowStatus: '已作废', voidStatus: '作废' },
  ]) {
    assert.equal(productionCanRequestPause(state), false)
    assert.equal(productionCanRequestResume(state), false)
    assert.equal(productionActionAllowed(state, 'request_pause'), false)
    assert.equal(productionActionAllowed(state, 'request_resume'), false)
    assert.equal(productionActionAllowed(state, 'void'), false)
  }
})

test('state machine allows direct void before supplier confirmation and locks workflow during pause states', () => {
  const base = {
    createMethod: 'manual', orderType: '样品', voidStatus: null, cadResult: null,
    sampleResult: null, remakeResult: null, shipped: null, contractExportedAt: null,
    contractPreviouslyIssued: false, handlerUnionId: 'on-follower', salespersonUnionId: 'on-sales', orderQuantity: 10,
  }
  for (const workflowStatus of ['待指派跟单员', '待提交CAD', '待确认CAD', '待确认供应商', '待跟单填写SKU']) {
    assert.equal(productionCanDirectVoid({ ...base, workflowStatus }), true, workflowStatus)
  }
  assert.equal(productionCanDirectVoid({ ...base, workflowStatus: '待确认供应商', contractPreviouslyIssued: true }), false)
  assert.equal(productionCanDirectVoid({ ...base, workflowStatus: '工费确认中' }), false)

  // Paused order allows only request_resume and void
  const pausedState = { ...base, cadResult: '可生产', workflowStatus: '待提交样品图', pauseStatus: '已暂停' }
  for (const action of PRODUCTION_ACTIONS) {
    assert.equal(productionActionAllowed(pausedState, action), action === 'request_resume' || action === 'void', action)
  }
  assert.deepEqual(productionActionsFor(pausedState, { canSales: true, canFollow: true }), ['request_resume', 'void'])
  assert.equal(productionMatchesView('paused', pausedState), true)
  assert.equal(productionMatchesView('product_media', pausedState), false)
  assert.equal(productionListStatus({ workflowStatus: '待提交样品图', pauseStatus: '已暂停', voided: false, complete: false, cadResult: '可生产', orderType: '样品', sampleResult: null }), '已暂停')
})

test('state change notifications route to follower/quoter/purchaser/boss on request and sales/quoter/purchaser/boss on confirm, handling missing optional roles', async () => {
  const sent: Array<{ recipient: string; type: string; title: string; body: string }> = []
  const makePool = (orderRow: Record<string, unknown>, bosses: string[]) => ({
    query: async (sql: string, params?: unknown[]) => {
      if (sql.includes('FROM production_orders po')) return { rows: [orderRow] }
      if (sql.includes("r.code = 'boss'")) return { rows: bosses.map((id) => ({ feishu_union_id: id })) }
      if (sql.includes('INSERT INTO notifications')) {
        sent.push({
          recipient: String(params?.[0]),
          type: String(params?.[1]),
          title: String(params?.[2]),
          body: String(params?.[3]),
        })
        return { rows: [{ id: `notif-${sent.length}` }] }
      }
      return { rows: [] }
    },
  }) as never

  const config = { PUBLIC_BASE_URL: 'https://pcm.example.com', WEB_BASE_URL: 'https://pcm.example.com' }

  // Request pause with all roles present -> notifies follower, quoter, purchaser, boss (not actor salesperson)
  await notifyProductionStateChange(
    makePool({
      salesperson_union_id: 'on-sales',
      handler_union_id: 'on-follower',
      payload_handler: null,
      workflow_status: '工费确认中',
      quoter_union_id: 'on-quoter',
      purchaser_union_id: 'on-purchaser',
    }, ['on-boss']),
    config,
    { orderId, action: 'request_pause', actorUnionId: 'on-sales', actorName: '业务A', reason: '暂停原因', eventId: 'ev-1' },
  )
  assert.deepEqual(sent.map((item) => item.recipient).sort(), ['on-boss', 'on-follower', 'on-purchaser', 'on-quoter'])
  assert.equal(sent[0]?.title, '生产单申请暂停生产')

  // Confirm pause with missing purchaser & quoter -> notifies salesperson + boss only
  sent.length = 0
  await notifyProductionStateChange(
    makePool({
      salesperson_union_id: 'on-sales',
      handler_union_id: 'on-follower',
      payload_handler: null,
      workflow_status: '待提交CAD',
      quoter_union_id: null,
      purchaser_union_id: null,
    }, ['on-boss']),
    config,
    { orderId, action: 'confirm_pause', actorUnionId: 'on-follower', actorName: '跟单B', note: '已截图确认', eventId: 'ev-2' },
  )
  assert.deepEqual(sent.map((item) => item.recipient).sort(), ['on-boss', 'on-sales'])
  assert.equal(sent[0]?.title, '生产单已暂停生产')

  // Confirm void -> notifies salesperson, quoter, purchaser, boss
  sent.length = 0
  await notifyProductionStateChange(
    makePool({
      salesperson_union_id: 'on-sales',
      handler_union_id: 'on-follower',
      payload_handler: null,
      workflow_status: '已作废',
      quoter_union_id: 'on-quoter',
      purchaser_union_id: 'on-purchaser',
    }, ['on-boss']),
    config,
    { orderId, action: 'confirm_void', actorUnionId: 'on-follower', actorName: '跟单B', eventId: 'ev-3' },
  )
  assert.deepEqual(sent.map((item) => item.recipient).sort(), ['on-boss', 'on-purchaser', 'on-quoter', 'on-sales'])
  assert.equal(sent[0]?.title, '生产单已作废')
})
