import assert from 'node:assert/strict'
import test from 'node:test'
import { applyProductionAction } from './production-order-actions.js'
import { productionListActions } from './production-list-actions.js'
import { canExportProductionInventory } from '../../shared/production-inventory-export.js'
import type { ProductionAction } from '../../shared/production-order-workflow.js'

const media = [{ name: 'photo.jpg', content_type: 'image/jpeg' }, { name: 'video.mp4', content_type: 'video/mp4' }]
function fixture(status: string, input: { handler?: string; owner?: string; gray?: boolean; denied?: boolean } = {}) {
  const calls: Array<{ sql: string; values?: unknown[] }> = []
  const row = {
    id: 'design-order', feishu_record_id: null, create_method: 'manual', order_type: '大货',
    handler_union_id: input.handler ?? 'design', salesperson_union_id: input.owner ?? 'other-sales',
    workflow_status: status, void_status: null, cad_result: '可生产', sample_result: null,
    remake_result: null, shipped: null, contract_exported_at: null, labor_status: '报价处理',
    payload: { needsCadConfirmation: true, followerSku: 'SKU-1', followerRequirements: '按图生产', cadImages: media, moldImages: media, sampleImages: media },
  }
  const query = async (sql: string, values?: unknown[]) => {
    calls.push({ sql, values })
    if (sql.includes('SELECT DISTINCT r.code')) return { rows: input.denied && values?.[2] !== 'workspace.access' ? [] : [{ code: 'design_dev' }] }
    if (sql.includes('FOR UPDATE OF po')) return { rows: [row] }
    if (sql.includes('INSERT INTO audit_logs')) return { rows: [{ id: 'audit' }] }
    return { rows: [] }
  }
  const pool = { query, connect: async () => ({ query, release() {} }) } as never
  return { calls, row, run: (action: ProductionAction, body = {}) => applyProductionAction(pool, row.id,
    { userId: 'design-user', unionId: 'design', grayEnabled: input.gray ?? true }, action, body, false,
    { PUBLIC_BASE_URL: 'https://example.test', WEB_BASE_URL: 'https://example.test' }) }
}

for (const [status, action, body, next] of [
  ['待提交CAD', 'submit_cad', {}, '待确认CAD'],
  ['待确认作废', 'confirm_void', {}, '已作废'],
  ['待重新做判断', 'confirm_remake', { remakeResult: '可以重新提供样品' }, '待提交样品图'],
  ['待提交模具影像', 'submit_mold_photos', {}, '待确认模具影像'],
  ['待提交样品图', 'submit_sample_photos', {}, '待确认样品'],
] as const) {
  test(`assigned design developer handles ${action} and commits normal transition`, async () => {
    const f = fixture(status)
    if (action === 'confirm_void') {
      const fs = await import('node:fs/promises')
      const os = await import('node:os')
      const path = await import('node:path')
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-design-void-'))
      const filepath = path.join(dir, 'confirm.png')
      await fs.writeFile(filepath, Buffer.from([0x89, 0x50, 0x4e, 0x47]))
      try {
        const res = await applyProductionAction(
          { query: async (sql: string, params?: unknown[]) => { f.calls.push({ sql, params }); if (sql.includes('SELECT DISTINCT r.code')) return { rows: [{ code: 'design_dev' }] }; if (sql.includes('SELECT po.id, po.feishu_record_id')) return { rows: [f.row] }; return { rows: [{ allowed: true }] } }, connect: async () => ({ query: async (sql: string, params?: unknown[]) => { f.calls.push({ sql, params }); if (sql.includes('SELECT DISTINCT r.code')) return { rows: [{ code: 'design_dev' }] }; if (sql.includes('SELECT po.id, po.feishu_record_id')) return { rows: [f.row] }; return { rows: [{ allowed: true }] } }, release() {} }) } as never,
          f.row.id,
          { userId: 'design-user', unionId: 'design', grayEnabled: true },
          action,
          { confirmationFiles: [{ filename: 'confirm.png', mimetype: 'image/png', filepath }] },
          false,
          { PUBLIC_BASE_URL: 'https://example.test', WEB_BASE_URL: 'https://example.test', BUSINESS_DATA_DIR: dir },
        )
        assert.equal(res.workflow_status, next)
      } finally {
        await fs.rm(dir, { recursive: true, force: true })
      }
    } else {
      assert.equal((await f.run(action, body)).workflow_status, next)
    }
    assert.ok(f.calls.some(({ sql }) => sql === 'COMMIT'))
    assert.ok(f.calls.some(({ sql }) => sql.includes('INSERT INTO audit_logs')))
  })
  test(`design owner cannot handle someone else's follower action ${action}`, async () => {
    const f = fixture(status, { handler: 'other-follower', owner: 'design' })
    await assert.rejects(f.run(action, body), { statusCode: 403 })
    assert.ok(!f.calls.some(({ sql }) => sql.startsWith('UPDATE production_orders')))
  })
}

for (const [status, action] of [['待确认供应商', 'confirm_supplier'], ['工费确认中', 'withdraw_submission']] as const) {
  test(`design owner cannot invoke another follower's ${action} even with a policy grant`, async () => {
    const f = fixture(status, { handler: 'other-follower', owner: 'design' })
    await assert.rejects(f.run(action, { reason: '更正供应商', supplier: '供应商', quoterUnionId: 'quoter' }), { statusCode: 403 })
    assert.ok(!f.calls.some(({ sql }) => sql.startsWith('UPDATE production_orders')))
  })
}

test('design following remains subject to policies, record ownership and workflow', async () => {
  for (const [options, statusCode] of [[{ denied: true }, 403], [{ handler: 'other' }, 404]] as const) {
    const f = fixture('待提交CAD', options)
    await assert.rejects(f.run('submit_cad'), { statusCode })
    assert.ok(!f.calls.some(({ sql }) => sql.startsWith('UPDATE production_orders')))
  }
  for (const status of ['待指派跟单员', '工费确认中', '已完成']) {
    const f = fixture(status, { owner: 'design' })
    await assert.rejects(f.run('submit_cad'), (error: unknown) => [403, 409].includes((error as { statusCode: number }).statusCode))
  }
})

test('design list action capabilities combine independent business and follower ownership', () => {
  const state = { createMethod: 'manual', orderType: '大货', workflowStatus: '待提交CAD', handlerUnionId: 'design' }
  const actor = { roles: new Set(['design_dev']), unionId: 'design', salespersonUnionId: 'other-sales', actionKeys: new Set(['production.submit_cad', 'production.void']) }
  assert.deepEqual(productionListActions(state, actor), ['submit_cad'])
  assert.deepEqual(productionListActions({ ...state, handlerUnionId: 'other' }, actor), [])
  assert.deepEqual(productionListActions(state, { ...actor, salespersonUnionId: 'design' }), ['void'])
  assert.deepEqual(productionListActions(state, { ...actor, salespersonUnionId: 'design', actionKeys: new Set(['production.confirm_supplier', 'production.void']) }), ['confirm_supplier', 'void'])
  assert.deepEqual(productionListActions(state, { ...actor, actionKeys: new Set() }), [])
})

test('design-only role retains the follower inventory export with its sales-data boundary', () => {
  assert.equal(canExportProductionInventory(['design_dev']), true)
  assert.equal(canExportProductionInventory(['sales', 'design_dev']), false)
  assert.equal(canExportProductionInventory(['design_dev', 'order_follower']), true)
})
