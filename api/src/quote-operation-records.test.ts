import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import type { Pool } from 'pg'
import { isMergedSaveAction, isWorkflowSaveAction, mapOperationRecord, mapOperationRecords, operationKind, operationLabel, operationSourceRecordId, operationStatusChange, operationStatusLabel, parseOperationRecordCursor, parseOperationRecordPagination, parseOperationRecordView, publicOperationRecordId, QUOTE_OPERATION_AUDIT_ACTIONS, sliceOperationRecordPage } from './quote-operation-records.js'

test('workflow save records are merged into their approval operation', () => {
  assert.equal(isWorkflowSaveAction('quote.submit_review.save'), true)
  assert.equal(isWorkflowSaveAction('quote.approve.save'), true)
  assert.equal(isWorkflowSaveAction('quote.detail.save'), false)
  assert.equal(isWorkflowSaveAction('quote.create.save'), false)
  assert.equal(isMergedSaveAction('quote.submit_review.save'), true)
  assert.equal(isMergedSaveAction('quote.create.save'), true)
  assert.equal(isMergedSaveAction('quote.detail.save'), false)
  assert.equal(isMergedSaveAction('labor.fields.save'), true)
  assert.equal(isMergedSaveAction('labor.approve.save'), true)
  assert.equal(isMergedSaveAction('labor.detail.save'), false)
  assert.equal(isMergedSaveAction('contract.export.save'), true)
  assert.equal(isMergedSaveAction('contract.export'), false)
})

test('operation records use user-facing labels', () => {
  assert.equal(operationLabel('quote.urgent'), '报价加急')
  assert.equal(QUOTE_OPERATION_AUDIT_ACTIONS.includes('quote.urgent'), true)
  assert.equal(operationLabel('quote.create'), '创建报价')
  assert.equal(operationLabel('quote.legacy_import'), '历史记录导入')
  assert.equal(operationKind('quote.legacy_import'), 'create')
  assert.equal(QUOTE_OPERATION_AUDIT_ACTIONS.includes('quote.legacy_import'), true)
  assert.equal(operationLabel('quote.product.save'), '保存产品信息')
  assert.equal(operationLabel('quote.images.update'), '更新产品图片')
  assert.equal(operationLabel('quote.images.save'), '保存产品图片')
  assert.equal(operationLabel('quote.pricing.save'), '保存报价计价信息')
  assert.equal(operationLabel('quote.sync.apply'), '同步报价')
  assert.equal(operationLabel('quote.cost.reconcile'), '按明细重算采购成本')
  assert.equal(operationLabel('quote.silver_price.backfill'), '更正历史报价银价')
  assert.equal(QUOTE_OPERATION_AUDIT_ACTIONS.includes('quote.silver_price.backfill'), true)
  assert.equal(operationLabel('labor.submit_review'), '提交工费审核')
  assert.equal(operationLabel('labor.urgent'), '工费加急')
  assert.equal(operationLabel('labor.withdraw_review'), '撤回工费审核')
  assert.equal(isMergedSaveAction('labor.withdraw_review.save'), true)
  assert.equal(operationLabel('labor.withdraw_approval'), '撤回工费审核通过')
  assert.equal(isMergedSaveAction('labor.withdraw_approval.save'), true)
  assert.equal(operationLabel('labor.detail.save'), '保存工费明细')
  assert.equal(operationLabel('labor.update_labor'), '更新工费')
  assert.equal(operationLabel('labor.increase_labor'), '涨价工费')
  assert.equal(operationLabel('labor.local_entry.delete'), '删除设计开发工费单')
  assert.equal(operationLabel('local_labor.merge'), '合并本地工费链')
  assert.equal(operationLabel('labor.history_repair.update_labor'), '修正工费历史状态')
  assert.equal(operationLabel('production_quote.history_repair.update_labor'), '修正报价历史状态')
  assert.equal(operationLabel('supplier_contract.history_repair.update_labor'), '修正合同历史状态')
  assert.equal(operationLabel('contract.history_repair.update_labor'), '修正合同历史状态')
  assert.equal(operationLabel('production_order.history_repair.update_labor'), '修正生产流程历史状态')
  assert.equal(operationLabel('quote.export'), '导出报价')
  assert.equal(operationKind('quote.export'), 'save')
  assert.equal(operationKind('local_labor.merge'), 'maintenance')
  assert.equal(operationKind('quote.silver_price.backfill'), 'maintenance')
  assert.equal(operationKind('labor.history_repair.update_labor'), 'maintenance')
  assert.equal(operationKind('production_order.history_repair.update_labor'), 'maintenance')
  assert.equal(operationLabel('production_order.confirm_supplier'), '跟单确认供应商')
  assert.equal(operationKind('production_order.confirm_supplier'), 'approval')
  assert.equal(operationLabel('production_order.fields.save'), '保存生产资料')
  assert.equal(operationKind('production_order.fields.save'), 'save')
  assert.equal(operationLabel('production_order.save_supplier_draft'), '保存供应商资料')
  assert.equal(operationKind('production_order.save_supplier_draft'), 'save')
assert.equal(operationLabel('contract.export'), '导出供应商合同')
assert.equal(operationLabel('contract.export.save'), '导出供应商合同并留档')
  assert.equal(operationKind('contract.export'), 'save')
  assert.equal(operationLabel('labor.reader_export'), '导出工费审核记录')
  assert.equal(operationKind('labor.reader_export'), 'save')
})

test('operation records reject actions without an explicit business label', () => {
  assert.throws(() => operationLabel('unrecognized.action'), /操作记录未登记业务动作：unrecognized\.action/)
  assert.throws(() => operationKind('unrecognized.action'), /操作记录未登记业务动作：unrecognized\.action/)
  assert.throws(() => mapOperationRecord({
    id: 'unknown-operation',
    action: 'unrecognized.action',
    actor_name: null,
    actor_union_id: null,
    before_value: null,
    after_value: null,
    created_at: '2026-11-18T08:00:00.000Z',
  }), /操作记录未登记业务动作：unrecognized\.action/)
})

test('contract history distinguishes actual issue from earlier downloads', () => {
  for (const [before, label] of [['未下发', '下发供应商（导出文件）'], ['已变更', '下发供应商（导出文件）'], ['已下发', '导出供应商合同']]) {
    const record = mapOperationRecord({ id: 'contract-operation', action: 'contract.export', actor_name: '采购员', actor_union_id: null,
      before_value: { status: before }, after_value: { status: '已下发' }, created_at: '2026-11-30T08:00:00.000Z' })
    assert.equal(record.label, label)
  }
})

test('quote ownership and scope corrections remain readable as maintenance records', () => {
  const actions = [
    ['quote.salesperson.reassign', '转交报价业务员'],
    ['quote.scope.correct', '更正报价范围'],
    ['quote.assignment_scope.correct', '转交业务员并更正报价范围'],
  ] as const
  for (const [action, label] of actions) {
    assert.equal(operationLabel(action), label)
    assert.equal(operationKind(action), 'maintenance')
    const record = mapOperationRecord({
      id: action,
      action,
      actor_name: '管理员',
      actor_union_id: 'on_admin',
      before_value: {},
      after_value: {},
      created_at: '2026-11-26T00:00:00.000Z',
    })
    assert.equal(record.label, label)
    assert.equal(record.kind, 'maintenance')
  }
})

test('maintenance actions override a generic saved-record kind', () => {
  const record = mapOperationRecord({
    id: 'maintenance-saved-row',
    kind: 'save',
    action: 'labor.history_repair.update_labor',
    actor_name: null,
    actor_union_id: null,
    before_value: null,
    after_value: null,
    created_at: '2026-11-18T08:00:00.000Z',
  })
  assert.equal(record.label, '修正工费历史状态')
  assert.equal(record.kind, 'maintenance')
})

test('operation records label every persisted cross-workspace action explicitly', () => {
  const labels: Record<string, string> = {
    'quote.product.update': '更新报价产品资料',
    'quote.detail.auto_repair': '自动修复报价明细',
    'quote.detail.reference.restore': '恢复报价明细参考关联',
    'quote.status.sync': '同步报价状态',
    'quote.sync.repair_create_enqueue': '修复报价同步任务',
    'labor.create': '创建工费确认记录',
    'labor.fields.batch_save': '批量保存工费审核记录',
    'labor.related_quote.link': '关联报价',
    'labor.requirements.restore': '恢复生产要求',
    'labor.legacy_product_backfill': '补齐历史工费产品资料',
    'labor.legacy_final_price.restore': '修正旧确认工费最终价格',
    'contract.fields.save': '保存供应商合同资料',
    'contract.legacy_approval_repair': '补建历史供应商合同',
    'contract.legacy_backfill': '补建历史供应商合同',
    'production_order.assignment_time_backfill': '补录业务指派跟单时间',
    'production_order.submit_mold_photos': '提交版种影像',
    'production_order.restore_automatic_reminder': '恢复生产单自动提醒',
    'ops.record.test_scope': '标记测试记录范围',
    'ops.contract.clear_unassigned': '清理未分配采购员合同',
  }
  for (const [action, label] of Object.entries(labels)) assert.equal(operationLabel(action), label, action)
})

test('historical workspace clearing is maintenance rather than quote saving or approval', () => {
  const row = {
    id: 'audit-workspace-clear',
    action: 'ops.production_workspace.clear',
    actor_name: null,
    actor_union_id: null,
    before_value: { status: 'created', deletedAt: null, workflowStatus: '待提交CAD' },
    after_value: { reason: 'user_confirmed_workbench_clear', deletedAt: 'now' },
    created_at: '2026-10-24T11:25:41.518Z',
  }
  const original = structuredClone(row)
  const record = mapOperationRecord(row)
  assert.equal(operationKind(row.action), 'maintenance')
  assert.equal(record.kind, 'maintenance')
  assert.equal(record.label, '清理生产工作台')
  assert.equal(record.actorName, '系统')
  assert.equal(record.actorUnionId, null)
  assert.equal(record.reason, '历史生产单已从工作台清理，保留审计记录。')
  assert.equal(record.beforeStatus, null)
  assert.equal(record.afterStatus, null)
  assert.equal(record.createdAt, row.created_at)
  assert.deepEqual(row, original)
})

test('maintenance reason translation is scoped and preserves other audit reasons', () => {
  const row = {
    id: 'audit-reason',
    action: 'ops.production_workspace.clear',
    actor_name: '维护人员',
    actor_union_id: 'union-maintainer',
    before_value: null,
    created_at: '2026-10-24T11:25:41.518Z',
  }
  for (const afterValue of [null, {}, { reason: null }, { reason: 12 }]) {
    assert.equal(mapOperationRecord({ ...row, after_value: afterValue }).reason, null)
  }
  assert.equal(mapOperationRecord({ ...row, after_value: { reason: '保留人工填写的原因' } }).reason, '保留人工填写的原因')
  assert.equal(mapOperationRecord({ ...row, action: 'labor.return', after_value: { reason: 'user_confirmed_workbench_clear' } }).reason, 'user_confirmed_workbench_clear')
  const returned = mapOperationRecord({ ...row, action: 'labor.return', after_value: { reason: '请补充供应商报价' } })
  assert.equal(returned.kind, 'approval')
  assert.equal(returned.reason, '请补充供应商报价')
  assert.equal(returned.actorName, '维护人员')
})

test('operation records map internal status keys to Chinese labels', () => {
  assert.equal(operationStatusLabel('business_confirmation'), '报价待业务确认')
  assert.equal(operationStatusLabel('quote_review'), '报价审核')
  assert.equal(operationStatusLabel('approved'), '报价审核通过')
  assert.equal(operationStatusLabel('returned'), '报价退回业务')
  assert.equal(operationStatusLabel('报价处理'), '报价处理')
  assert.equal(operationStatusLabel(null), null)
})

test('operation record mapping never returns internal quote status keys', () => {
  const submitted = mapOperationRecord({
    id: 'audit-1',
    action: 'quote.submit_review',
    actor_name: '黄彬琳',
    actor_union_id: 'on_test',
    before_value: { status: 'business_confirmation' },
    after_value: { status: 'quote_review' },
    created_at: '2026-08-26T07:07:44.000Z',
  })
  assert.equal(submitted.kind, 'approval')
  assert.equal(submitted.label, '提交报价审核')
  assert.equal(submitted.beforeStatus, '报价待业务确认')
  assert.equal(submitted.afterStatus, '报价审核')

  const approved = mapOperationRecord({
    id: 'audit-2',
    action: 'quote.approve',
    actor_name: '黄彬琳',
    actor_union_id: 'on_test',
    before_value: { status: 'quote_review' },
    after_value: { status: 'approved' },
    created_at: '2026-08-26T07:07:54.000Z',
  })
  assert.equal(approved.label, '报价审核通过')
  assert.equal(approved.beforeStatus, '报价审核')
  assert.equal(approved.afterStatus, '报价审核通过')
  assert.equal(operationKind('quote.create'), 'create')
  assert.equal(operationKind('quote.legacy_import'), 'create')
  assert.equal(operationKind('quote.approve'), 'approval')
  assert.equal(operationKind('labor.fields.save'), 'save')

  const exported = mapOperationRecord({
    id: 'audit-export',
    action: 'labor.reader_export',
    actor_name: '邝春丽',
    actor_union_id: 'on_reader',
    before_value: { status: '审核通过' },
    after_value: { status: '审核通过', fileName: '确认工费.xlsx', recordCount: 2 },
    created_at: '2026-09-21T08:06:52.000Z',
  })
  assert.equal(exported.kind, 'save')
  assert.equal(exported.label, '导出工费审核记录')
  assert.equal(exported.actorName, '邝春丽')
  assert.equal(exported.beforeStatus, null)
  assert.equal(exported.afterStatus, null)
})

test('operation records hide unchanged status so it is not shown as a role', () => {
  assert.deepEqual(operationStatusChange('审核通过', '审核通过'), { beforeStatus: null, afterStatus: null })
  assert.deepEqual(operationStatusChange('approved', 'approved'), { beforeStatus: null, afterStatus: null })
  assert.deepEqual(operationStatusChange('老板审核', '审核通过'), { beforeStatus: '老板审核', afterStatus: '审核通过' })
  assert.deepEqual(operationStatusChange(null, '审核通过'), { beforeStatus: null, afterStatus: null })
})

test('legacy import operation records use the importer and created time without a status change', () => {
  const imported = mapOperationRecord({
    id: 'audit-legacy',
    kind: 'create',
    action: 'quote.legacy_import',
    actor_name: '黄彬琳',
    actor_union_id: 'on_admin',
    before_value: {},
    after_value: { legacyRecordId: 'recvulnLIjdCbN', importer: '黄彬琳', salesperson: '林雪君' },
    created_at: '2026-09-09T09:45:12.000Z',
  })
  assert.equal(imported.kind, 'create')
  assert.equal(imported.label, '历史记录导入')
  assert.equal(imported.actorName, '黄彬琳')
  assert.equal(imported.beforeStatus, null)
  assert.equal(imported.afterStatus, null)
  assert.equal(imported.sourceRecordId, null)
})

test('quote operation record SQL treats legacy import as a create audit', () => {
  const source = fs.readFileSync(new URL('./quote-operation-records.ts', import.meta.url), 'utf8')
  assert.match(source, /a\.action IN \('quote\.create', 'quote\.legacy_import'\)/)
  assert.match(source, /QUOTE_OPERATION_AUDIT_ACTIONS/)
  assert.doesNotMatch(source, /\['quote\.create', 'quote\.submit_review'/)
})

test('copy operation records expose the source Feishu record id and never a local UUID', () => {
  assert.equal(publicOperationRecordId('recvvyxxP1ejtJ'), 'recvvyxxP1ejtJ')
  assert.equal(publicOperationRecordId('11111111-1111-4111-8111-111111111111'), null)
  assert.equal(operationSourceRecordId({ sourceFeishuRecordId: 'recvSourceQuote', sourceQuoteId: '11111111-1111-4111-8111-111111111111' }), 'recvSourceQuote')
  assert.equal(operationSourceRecordId({ sourceQuoteId: 'recvSourceQuote' }), 'recvSourceQuote')
  assert.equal(operationSourceRecordId({ sourceQuoteId: '11111111-1111-4111-8111-111111111111' }), null)

  const copied = mapOperationRecord({
    id: 'save-copy',
    kind: 'save',
    action: 'quote.copy.save',
    actor_name: '邹小红',
    actor_union_id: 'on_sales',
    before_value: {},
    after_value: { sourceQuoteId: '11111111-1111-4111-8111-111111111111', sourceFeishuRecordId: 'recvSourceQuote' },
    created_at: '2026-09-18T07:50:03.000Z',
  })
  assert.equal(copied.label, '复制报价')
  assert.equal(copied.sourceRecordId, 'recvSourceQuote')
})

test('historical copy archives resolve a UUID sourceQuoteId to the Feishu record id', async () => {
  const sourceQuoteId = '11111111-1111-4111-8111-111111111111'
  const queries: string[] = []
  const pool = {
    query: async (sql: string, params?: unknown[]) => {
      queries.push(sql)
      assert.deepEqual(params, [[sourceQuoteId]])
      return { rows: [{ id: sourceQuoteId, feishu_record_id: 'recvSourceQuote' }], rowCount: 1 }
    },
  } as unknown as Pool
  const mapped = await mapOperationRecords(pool, [{
    id: 'save-copy',
    action: 'quote.copy.save',
    actor_name: '邹小红',
    actor_union_id: 'on_sales',
    before_value: {},
    after_value: { sourceQuoteId },
    created_at: '2026-09-18T07:50:03.000Z',
  }])
  assert.equal(mapped[0]?.sourceRecordId, 'recvSourceQuote')
  assert.equal(queries.length, 1)

  const alreadyPublic = await mapOperationRecords(pool, [{
    id: 'save-copy-2',
    action: 'quote.copy.save',
    actor_name: '邹小红',
    actor_union_id: 'on_sales',
    before_value: {},
    after_value: { sourceQuoteId, sourceFeishuRecordId: 'recvAlreadyPublic' },
    created_at: '2026-09-18T07:50:03.000Z',
  }])
  assert.equal(alreadyPublic[0]?.sourceRecordId, 'recvAlreadyPublic')
  assert.equal(queries.length, 1)
})

test('operation record pagination is bounded and normalized', () => {
  assert.deepEqual(parseOperationRecordPagination('3', '40'), { page: 3, pageSize: 40, offset: 80 })
  assert.deepEqual(parseOperationRecordPagination('-1', '999'), { page: 1, pageSize: 50, offset: 0 })
  assert.deepEqual(parseOperationRecordPagination('not-a-number', '0'), { page: 1, pageSize: 20, offset: 0 })
})

test('operation record view only accepts the summary mode explicitly', () => {
  assert.equal(parseOperationRecordView('summary'), 'summary')
  assert.equal(parseOperationRecordView('page'), 'page')
  assert.equal(parseOperationRecordView('unknown'), 'page')
})

test('operation record cursor requires both timestamp and uuid', () => {
  assert.equal(parseOperationRecordCursor(), null)
  assert.equal(parseOperationRecordCursor('2026-09-17T01:00:00.000Z'), null)
  assert.equal(parseOperationRecordCursor(undefined, '11111111-1111-4111-8111-111111111111'), null)
  assert.equal(parseOperationRecordCursor('not-a-date', '11111111-1111-4111-8111-111111111111'), null)
  assert.equal(parseOperationRecordCursor('2026-09-17T01:00:00.000Z', 'not-a-uuid'), null)
  assert.deepEqual(parseOperationRecordCursor('2026-09-17T01:00:00.000Z', '11111111-1111-4111-8111-111111111111'), {
    afterCreatedAt: '2026-09-17T01:00:00.000Z',
    afterId: '11111111-1111-4111-8111-111111111111',
  })
})

test('operation record keyset page exposes nextCursor only when more rows exist', () => {
  const rows = [
    { id: '11111111-1111-4111-8111-111111111111', created_at: '2026-09-17T01:00:00.000Z' },
    { id: '22222222-2222-4222-8222-222222222222', created_at: '2026-09-17T02:00:00.000Z' },
    { id: '33333333-3333-4333-8333-333333333333', created_at: '2026-09-17T03:00:00.000Z' },
  ]
  assert.deepEqual(sliceOperationRecordPage(rows, 4, true), { rows, nextCursor: null })
  assert.deepEqual(sliceOperationRecordPage(rows, 3, false), { rows, nextCursor: null })
  assert.deepEqual(sliceOperationRecordPage(rows, 2, false), {
    rows: rows.slice(0, 2),
    nextCursor: { afterCreatedAt: '2026-09-17T02:00:00.000Z', afterId: '22222222-2222-4222-8222-222222222222' },
  })
})
