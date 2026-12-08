import assert from 'node:assert/strict'
import test from 'node:test'
import { mapProductionHistoryEntry } from './production-order-history.js'
import { assignmentDetailsKeys } from '../../shared/production-assignment-details.js'

const entry = (before: unknown, after: unknown, action = 'production_order.fields.save') => ({
  id: 'event-1', action, actor_name: '测试业务员', created_at: '2026-10-29T10:00:00.000Z', before_value: before, after_value: after,
})
const access = { canSeeSupplier: true, canSeeFollowerSku: true }

test('first-step final void history is confirmation and resubmission is a new action', () => {
  assert.equal(mapProductionHistoryEntry(entry({ status: '待确认供应商' }, { workflow_status: '已作废' }, 'production_order.void'), access).label, '确认作废')
  assert.equal(mapProductionHistoryEntry(entry({}, {}, 'production_order.resubmit'), access).label, '作废单再次提交')
})

test('assignment time backfill is an explicit change with Beijing time and reason, never a workflow replay', () => {
  const row = entry({ assignedAt: null }, { assignedAt: '2026-11-01T01:02:03.123456+08:00', reason: '按用户要求使用创建时间补录', workflow_status: '待确认供应商' }, 'production_order.assignment_time_backfill')
  const result = mapProductionHistoryEntry(row, access)
  assert.equal(result.kind, 'change')
  assert.equal(result.label, '补录业务指派跟单时间')
  assert.equal(result.createdAt, row.created_at)
  assert.equal(result.reason, '按用户要求使用创建时间补录')
  assert.deepEqual(result.changes, [{ label: '业务指派跟单时间', before: '未填写', after: '2026-11-01 01:02:03' }])
})

test('mold submission history preserves old sales submissions and recognizes the new confirmation step', () => {
  const action = 'production_order.submit_mold_photos'
  const old = mapProductionHistoryEntry(entry({ status: '待提交模具影像' }, { workflow_status: '待确认样品' }, action), access)
  assert.equal(old.label, '业务提交版种影像')
  const current = mapProductionHistoryEntry(entry({ status: '待提交模具影像' }, { workflow_status: '待确认模具影像' }, action), access)
  assert.equal(current.label, '跟单提交版种影像')
  const nested = mapProductionHistoryEntry(entry(null, { payload: { workflow_status: '待确认模具影像' } }, action), access)
  assert.equal(nested.label, '跟单提交版种影像')
  for (const after of [null, {}, { workflow_status: '其他状态' }]) {
    assert.equal(mapProductionHistoryEntry(entry(null, after, action), access).label, '提交版种影像（历史记录）')
  }
})

test('mold confirmation history records the business confirmation and next product media step', () => {
  const result = mapProductionHistoryEntry(entry({ workflow_status: '待确认模具影像' }, { workflow_status: '待提交样品图' }, 'production_order.confirm_mold'), access)
  assert.equal(result.label, '业务确认版种影像')
  assert.equal(result.kind, 'workflow')
  assert.deepEqual(result.changes, [{ label: '流程状态', before: '待确认版种影像', after: '待提交样品图' }])
})

test('no-media follower product submission history labels bulk direct inbound and sample submission clearly', () => {
  const bulk = mapProductionHistoryEntry(entry({ workflow_status: '待提交样品图' }, { workflow_status: '已完成', sample_result: '入库发货', shipped: '已发货', needsProductImages: false }, 'production_order.submit_sample_photos'), access)
  assert.equal(bulk.label, '跟单直接入库（免影像）')
  const sample = mapProductionHistoryEntry(entry({ workflow_status: '待提交样品图' }, { workflow_status: '待确认样品', needsProductImages: false }, 'production_order.submit_sample_photos'), access)
  assert.equal(sample.label, '跟单免影像提交确认')
  const normal = mapProductionHistoryEntry(entry({ workflow_status: '待提交样品图' }, { workflow_status: '待确认样品', needsProductImages: true }, 'production_order.submit_sample_photos'), access)
  assert.equal(normal.label, '跟单提交样品/大货影像')
})

test('history hides creation labor fee for non-quoter roles even when other supplier fields are visible', () => {
  const row = entry({ confirmedLaborFee: 1, supplier: '甲' }, { confirmedLaborFee: 9, supplier: '乙' })
  assert.deepEqual(mapProductionHistoryEntry(row, { ...access, canSeeConfirmedLaborFee: false }).changes.map(({ label }) => label), ['供应商'])
  assert.equal(mapProductionHistoryEntry(row, { ...access, canSeeConfirmedLaborFee: true }).changes.some(({ label }) => label === '确认工费'), true)
})

test('row history shows changed fields with zero and false preserved and no arbitrary payloads', () => {
  const result = mapProductionHistoryEntry(entry({ sku: 'OLD', orderQuantity: 3, needsMold: true }, { sku: 'NEW', orderQuantity: 0, needsMold: false, secret: 'DO-NOT-EXPOSE' }), access)
  assert.deepEqual(result.changes.map((change) => [change.label, change.before, change.after]), [
    ['业务 SKU', 'OLD', 'NEW'], ['下单数量', '3', '0'], ['是否需要版种', '是', '否'],
  ])
  assert.ok(!JSON.stringify(result).includes('DO-NOT-EXPOSE'))
  assert.equal(result.actorName, '测试业务员')
  assert.equal(result.kind, 'change')
})

test('row history never exposes supplier or premature follower SKU through saved snapshots', () => {
  const result = mapProductionHistoryEntry(entry({ supplier: 'SECRET-OLD', followerSku: 'HIDDEN-OLD' }, { supplier: 'SECRET-NEW', followerSku: 'HIDDEN-NEW', remark: '可见备注' }), { canSeeSupplier: false, canSeeFollowerSku: false })
  assert.deepEqual(result.changes.map((change) => change.label), ['生产单业务备注'])
  assert.ok(!JSON.stringify(result).includes('SECRET'))
  assert.ok(!JSON.stringify(result).includes('HIDDEN'))
})

test('legacy audit missing original values distinguishes unrecorded from an empty original', () => {
  const result = mapProductionHistoryEntry(entry({ sku: 'OLD' }, { productionRequirements: '新要求', remark: '' }), access)
  assert.equal(result.changes.find((change) => change.label === '业务生产要求')?.before, '未记录')
  assert.equal(result.changes.find((change) => change.label === '生产单业务备注')?.after, '未填写')
})

test('business users retain history for all editable assignment details and the visible labor path', () => {
  const role = { canSeeSupplier: false, canSeeFollowerSku: false }
  for (const key of assignmentDetailsKeys) {
    const result = mapProductionHistoryEntry(entry({ [key]: '原值' }, { [key]: '新值' }), role)
    assert.equal(result.changes.length, 1, key)
  }
  const path = mapProductionHistoryEntry(entry({ skipLaborConfirmation: false }, { skipLaborConfirmation: true }), role)
  assert.deepEqual(path.changes, [{ label: '是否需要工费审核', before: '是', after: '否' }])
})

test('workflow history translates actions, records status and reason, and omits unrelated fields', () => {
  const result = mapProductionHistoryEntry(entry({ status: '待确认CAD' }, { workflow_status: '待确认供应商', cad_result: '通过', reason: '确认无误', supplier: 'SECRET' }, 'production_order.confirm_cad'), { canSeeSupplier: false, canSeeFollowerSku: false })
  assert.equal(result.kind, 'workflow')
  assert.equal(result.label, '业务确认CAD图')
  assert.equal(result.reason, '确认无误')
  assert.ok(result.changes.some((change) => change.label === '流程状态' && change.before === '待确认CAD图' && change.after === '待确认供应商'))
  assert.ok(!JSON.stringify(result).includes('SECRET'))
})

test('return history shows the prior node, target and reason', () => {
  const returned = mapProductionHistoryEntry(entry({ status: '待提交样品图' }, { workflow_status: '待确认CAD', reason: '核对图纸' }, 'production_order.return_to_step'), access)
  assert.equal(returned.kind, 'workflow')
  assert.equal(returned.label, '退回前置节点')
  assert.equal(returned.reason, '核对图纸')
  assert.ok(returned.changes.some((change) => change.label === '流程状态' && change.before === '待提交样品图' && change.after === '待确认CAD图'))
})

test('row history safely handles null snapshots and unknown historical actions', () => {
  const result = mapProductionHistoryEntry({ ...entry(null, null, 'production_order.legacy_action'), actor_name: null }, access)
  assert.equal(result.actorName, '系统或未知用户')
  assert.deepEqual(result.changes, [])
  assert.equal(result.reason, null)
})

test('history reads legacy attachments and records same name replacements without leaking tokens', () => {
  const legacy = mapProductionHistoryEntry(entry({ fields: { 产品图片: [{ file_token: 'SECRET-OLD', name: '同名.png' }] } }, { productImages: [{ asset_id: 'SECRET-NEW', name: '同名.png' }] }), access)
  assert.deepEqual(legacy.changes, [{ label: '产品图片', before: '同名.png', after: '同名.png（附件已更新）' }])
  assert.ok(!JSON.stringify(legacy).includes('SECRET'))
})

test('personnel changes use union keyed names and preserve the change when identities are missing', () => {
  const result = mapProductionHistoryEntry(entry({ handler_union_id: 'union-old' }, { handlerId: 'union-new' }, 'production_order.save_handler'), access, new Map([['union-old', '原跟单'], ['union-new', '新跟单']]))
  assert.deepEqual(result.changes, [{ label: '跟单员', before: '原跟单', after: '新跟单' }])
})

test('history supplies scoped attachment references for both snapshots without exposing raw locations', () => {
  const row = entry({ cadImages: [{ asset_id: 'local-secret', name: '原图.png', content_type: 'image/png', url: 'https://untrusted.invalid/secret' }] }, { cadImages: [{ file_token: 'remote-secret', name: '新版.pdf', type: 'application/pdf' }, { name: '遗留文件.dxf' }] })
  const result = mapProductionHistoryEntry(row, access, new Map(), 'order-1')
  assert.deepEqual(result.changes, [{
    label: 'CAD图', before: '原图.png', after: '新版.pdf、遗留文件.dxf',
    beforeAttachments: [{ name: '原图.png', contentType: 'image/png', url: '/api/production-workspace/order-1/history/event-1/attachments/cadImages/before/0' }],
    afterAttachments: [{ name: '新版.pdf', contentType: 'application/pdf', url: '/api/production-workspace/order-1/history/event-1/attachments/cadImages/after/0' }, { name: '遗留文件.dxf' }],
  }])
  assert.ok(!JSON.stringify(result).includes('secret'))
  assert.ok(!JSON.stringify(result).includes('untrusted.invalid'))
})

test('filename-only historical attachments remain readable without fabricated download links', () => {
  const result = mapProductionHistoryEntry(entry({ cadImages: '旧图.png' }, { cadImages: ['另一图.png', { original_name: '图纸.pdf' }] }), access, new Map(), 'order-1')
  assert.deepEqual(result.changes, [{ label: 'CAD图', before: '旧图.png', after: '另一图.png、图纸.pdf', beforeAttachments: [{ name: '旧图.png' }], afterAttachments: [{ name: '另一图.png' }, { name: '图纸.pdf' }] }])
})

test('linked approvals show the actual approval and contract states without exposing fee snapshots', () => {
  const result = mapProductionHistoryEntry(entry({ status: '审核通过', contractStatus: '已下发', laborType: '旧类型' }, { status: '老板审核', contractStatus: '已撤回', laborType: '新类型', reason: '重新审核', supplier: 'SECRET', finalPrice: 999 }, 'labor.withdraw_approval'), { canSeeSupplier: false, canSeeFollowerSku: false })
  assert.equal(result.label, '撤回工费审核通过')
  assert.equal(result.reason, '重新审核')
  assert.deepEqual(result.changes, [{ label: '工费审核状态', before: '审核通过', after: '老板审核' }, { label: '合同状态', before: '已下发', after: '已撤回' }])
  const exported = mapProductionHistoryEntry(entry({ status: '待下发' }, { status: '已下发', exportId: 'SECRET' }, 'contract.export'), access)
  assert.deepEqual(exported.changes, [{ label: '合同状态', before: '待下发', after: '已下发' }])
  for (const action of ['submit_review', 'withdraw_review', 'approve', 'withdraw_approval', 'return', 'return_to_follower', 'urgent', 'update_labor', 'increase_labor']) {
    assert.notEqual(mapProductionHistoryEntry(entry(null, null, 'labor.' + action), access).label, '历史操作')
  }
})
