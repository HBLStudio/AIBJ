import assert from 'node:assert/strict'
import test from 'node:test'
import { productionColumnFilterExpressions, productionCreateMethodLabelSql, productionStatusFilterOptions, productionStatusFilterSql } from './production-order-list-query.js'
import {
  PRODUCTION_CATEGORIES,
  exclusiveOrderType,
  inferProductionCreateMethod,
  inferProductionWorkflowStatus,
  mergeInboundWorkflowStatus,
  productionActionReasonRequired,
  productionActionsFor,
  productionCanConfirmCad,
  productionCanConfirmSample,
  productionCanConfirmSupplier,
  productionCanWithdrawSubmission,
  productionCanVoid,
  productionCanSubmitCad,
  productionCanSubmitSamplePhotos,
  productionCanSubmitMoldPhotos,
  productionCreateMethodLabel,
  productionInitialWorkflowStatus,
  productionIsComplete,
  productionIsVoid,
  productionMatchesView,
  productionNextStatus,
  productionStatusAfterContractExport,
  productionStatusDisplayLabel,
  productionViewSql,
  productionViewActions,
  productionWorkspaceVisibleSql,
} from '../../shared/production-order-workflow.js'
import { productionCategorySql } from '../../shared/production-workspace-views.js'

const openCad: Parameters<typeof inferProductionWorkflowStatus>[0] = {
  createMethod: 'quote_system',
  orderType: '样品',
  voidStatus: null,
  cadResult: null,
  sampleResult: null,
  remakeResult: null,
  shipped: '未发货',
  contractExportedAt: null,
  handlerUnionId: 'on_follower',
  orderQuantity: 2,
  hasCadImages: false,
}

test('infers create method from quote, excel origin or manual', () => {
  assert.equal(inferProductionCreateMethod({ quoteId: 'q1' }), 'quote_system')
  assert.equal(inferProductionCreateMethod({ origin: 'design_dev' }), 'excel')
  assert.equal(inferProductionCreateMethod({ origin: 'quoter' }), 'excel')
  assert.equal(inferProductionCreateMethod({ sourceProductionOrderId: 'po-1' }), 'price_increase')
  assert.equal(inferProductionCreateMethod({}), 'manual')
})

test('order type is exclusive 样品 or 大货', () => {
  assert.equal(exclusiveOrderType(['样品']), '样品')
  assert.equal(exclusiveOrderType(['大货']), '大货')
  assert.equal(exclusiveOrderType(['样品', '大货']), '大货')
  assert.equal(exclusiveOrderType({ name: '样品' }), '样品')
  assert.equal(exclusiveOrderType(null), null)
})

test('串珠款 is a supported order type with a dedicated category', () => {
  assert.equal(exclusiveOrderType(['串珠款']), '串珠款')
  assert.equal((PRODUCTION_CATEGORIES as readonly string[]).includes('bead'), true)
  assert.match(productionCategorySql('bead' as never, 'orders'), /orders\.order_type.*串珠款/s)
})

test('new quote/manual orders wait for handler assignment; excel and price increase skip CAD', () => {
  assert.equal(productionInitialWorkflowStatus('manual'), '待指派跟单员')
  assert.equal(productionInitialWorkflowStatus('quote_system'), '待指派跟单员')
  assert.equal(productionInitialWorkflowStatus('excel'), '工费确认中')
  assert.equal(productionInitialWorkflowStatus('price_increase'), '工费确认中')
})

test('infers linear CAD statuses from files and results', () => {
  assert.equal(inferProductionWorkflowStatus(openCad), '待提交CAD')
  assert.equal(inferProductionWorkflowStatus({ ...openCad, hasCadImages: true }), '待确认CAD')
  assert.equal(inferProductionWorkflowStatus({ ...openCad, cadResult: '重画' }), '待提交CAD')
  assert.equal(inferProductionWorkflowStatus({ ...openCad, cadResult: '可生产' }), '待确认供应商')
  assert.equal(inferProductionWorkflowStatus({ ...openCad, cadResult: '可生产', supplier: '军盛纯银' }), '工费确认中')
  assert.equal(inferProductionWorkflowStatus({
    ...openCad,
    cadResult: '可生产',
    supplier: '军盛纯银',
    skipLaborConfirmation: true,
  }), '待合同下单')
  assert.equal(inferProductionWorkflowStatus({ ...openCad, needsCadConfirmation: false }), '待确认供应商')
  assert.equal(productionCreateMethodLabel('manual'), '手动新建')
})

test('串珠款 waits only for the follower SKU and then completes', () => {
  const state = {
    ...openCad,
    orderType: '串珠款',
    workflowStatus: '待跟单填写SKU',
    needsCadConfirmation: false,
    needsMold: false,
    hasFollowerSku: false,
  }
  assert.equal(inferProductionWorkflowStatus(state), '待跟单填写SKU')
  assert.equal(inferProductionWorkflowStatus({ ...state, hasFollowerSku: true }), '已完成')
  assert.equal(productionIsComplete(state), false)
  assert.equal(productionIsComplete({ ...state, workflowStatus: '已完成', hasFollowerSku: true }), true)
})

test('uses 手动新建 and 关联生成 consistently in production source labels and filter options', () => {
  assert.match(productionCreateMethodLabelSql, /WHEN 'manual' THEN '手动新建'/)
  assert.match(productionCreateMethodLabelSql, /ELSE '关联生成'/)
  assert.equal(productionCreateMethodLabel('manual'), '手动新建')
  for (const value of ['quote_system', 'excel', 'price_increase', 'sample_to_bulk', null, 'unknown']) {
    assert.equal(productionCreateMethodLabel(value), '关联生成')
  }
  assert.deepEqual(productionColumnFilterExpressions.createMethod.options, ['手动新建', '关联生成'])
})

test('does not expose the ambiguous labor association as a selectable order status', () => {
  assert.deepEqual(productionColumnFilterExpressions.orderStatus.options, ['未下发', '已下发', '已变更', '已撤回'])
})

test('production status column filter separates inbound, returned and void terminal outcomes', () => {
  const sql = productionStatusFilterSql('orders')
  assert.match(sql, /WHEN COALESCE\(orders\.remake_result, ''\) = '确认退货' THEN '退货'/)
  assert.match(sql, /WHEN NOT .*orders\.void_status.* AND .*orders\.shipped.* THEN '入库发货'/s)
  assert.match(sql, /THEN '已转大货' ELSE '流程完成'/)
  assert.match(sql, /WHEN \(\(COALESCE\(orders\.workflow_status, ''\) = '已作废' OR COALESCE\(orders\.void_status, ''\) = '作废'\) AND COALESCE\(orders\.remake_result, ''\) <> '确认退货'\) THEN '作废'/)
  assert.ok(sql.indexOf("THEN '退货'") < sql.indexOf("THEN '入库发货'"), 'return must win over completion')
  assert.ok(!productionStatusFilterOptions.includes('已完成'))
  assert.ok(!productionStatusFilterOptions.includes('已作废'))
  assert.deepEqual(productionColumnFilterExpressions.status.options, productionStatusFilterOptions)
  assert.ok(productionStatusFilterOptions.includes('入库发货'))
  assert.ok(productionStatusFilterOptions.includes('已转大货'))
  assert.ok(productionStatusFilterOptions.includes('流程完成'))
  assert.ok(productionStatusFilterOptions.includes('退货'))
  assert.ok(productionStatusFilterOptions.includes('作废'))
  assert.match(sql, /WHEN COALESCE\(orders\.close_status, ''\) = '待审核' THEN '结单待审核'/)
  assert.ok(productionStatusFilterOptions.includes('结单待审核'))
  assert.ok(productionStatusFilterOptions.includes('已结单'))
})

test('close requests leave the original workflow until approval and then close the order', () => {
  const complete = { ...openCad, workflowStatus: '已完成' as const }
  assert.equal(productionIsComplete({ ...complete, workflowStatus: '已结单' }), true)
  assert.equal(productionIsComplete({ ...complete, workflowStatus: '已完成' }), true)
  assert.deepEqual(
    productionActionsFor(complete, { canSales: true, canFollow: true, canRequestClose: true }),
    ['request_close'],
  )
  assert.deepEqual(
    productionActionsFor({ ...complete, closeStatus: '待审核' }, { canSales: true, canFollow: true, canReviewClose: true }),
    ['approve_close', 'reject_close'],
  )
  assert.deepEqual(
    productionActionsFor({ ...complete, closeStatus: '待审核' }, { canSales: true, canFollow: true }),
    [],
  )
  assert.deepEqual(
    productionActionsFor({ ...complete, workflowStatus: '已结单', closeStatus: '已通过' }, { canSales: true, canFollow: true, canRequestClose: true, canReviewClose: true }),
    [],
  )
  assert.deepEqual(
    productionActionsFor({ ...openCad, workflowStatus: '工费确认中', closeStatus: '已拒绝' }, { canSales: false, canFollow: true, canRequestClose: true }),
    ['request_close'],
  )
  assert.equal(
    productionActionsFor({ ...openCad, workflowStatus: '已作废' }, { canSales: true, canFollow: true, canRequestClose: true }).includes('request_close'),
    false,
  )
  assert.equal(
    productionActionsFor({ ...openCad, workflowStatus: '待确认作废' }, { canSales: true, canFollow: true, canRequestClose: true }).includes('request_close'),
    false,
  )
})

test('closed production orders leave done and inbound views and appear in the close views', () => {
  const closed = { ...openCad, orderType: '大货' as const, workflowStatus: '已结单' as const, closeStatus: '已通过' }
  assert.equal(productionMatchesView('closed', closed), true)
  assert.equal(productionMatchesView('done', closed), false)
  assert.equal(productionMatchesView('inbound', closed), false)
  assert.equal(productionMatchesView('close_pending', closed), false)
  const pending = { ...openCad, workflowStatus: '已完成' as const, closeStatus: '待审核' }
  assert.equal(productionMatchesView('close_pending', pending), true)
  assert.equal(productionMatchesView('closed', pending), false)
  assert.equal(productionMatchesView('done', pending), true)
})

test('complete and void views use workflow status first', () => {
  const cadOk = { ...openCad, cadResult: '可生产' as const, workflowStatus: '待确认供应商' }
  assert.equal(productionIsComplete(cadOk), false)
  assert.equal(productionMatchesView('cad_submit', openCad), true)
  assert.equal(productionMatchesView('cad', { ...openCad, hasCadImages: true }), true)
  assert.equal(productionMatchesView('supplier', cadOk), true)
  assert.equal(productionIsComplete({ ...cadOk, orderType: '大货', contractExportedAt: '2026-10-09' }), false)
  assert.equal(productionIsComplete({ ...cadOk, orderType: '大货', contractExportedAt: '2026-10-09', shipped: '已发货' }), true)
  assert.equal(productionMatchesView('done', { ...cadOk, orderType: '大货', workflowStatus: '已完成', contractExportedAt: '2026-10-09' }), true)
  const inbound = { ...cadOk, orderType: '大货', workflowStatus: '已完成', contractExportedAt: '2026-10-09', shipped: '已发货' }
  assert.equal(productionMatchesView('inbound', inbound), true)
  const converted = { ...inbound, orderType: '样品', sampleResult: '确认做大货' }
  assert.equal(productionMatchesView('done', converted), true)
  assert.equal(productionMatchesView('inbound', converted), false)
  const bead = { ...inbound, orderType: '串珠款', shipped: null }
  assert.equal(productionMatchesView('done', bead), true)
  assert.equal(productionMatchesView('inbound', bead), false)
  assert.equal(productionMatchesView('returned', { ...cadOk, workflowStatus: '已作废', remakeResult: '确认退货' }), true)
  assert.equal(productionMatchesView('void', { ...cadOk, workflowStatus: '已作废', remakeResult: '确认退货' }), false)
  assert.equal(productionMatchesView('void', { ...cadOk, workflowStatus: '已作废' }), true)
  assert.equal(productionMatchesView('void', { ...cadOk, workflowStatus: '待确认作废' }), false)
  assert.equal(productionMatchesView('void_pending', { ...cadOk, workflowStatus: '待确认作废' }), true)
  assert.equal(productionMatchesView('all', { ...cadOk, workflowStatus: '待确认作废' }), true)
  assert.equal(productionMatchesView('all', { ...cadOk, workflowStatus: '已作废' }), false)
  assert.equal(productionMatchesView('all', { ...cadOk, voidStatus: '作废' }), false)
  assert.equal(productionMatchesView('supplier', { ...cadOk, voidStatus: '作废' }), false)
  assert.equal(productionMatchesView('inbound', { ...inbound, remakeResult: '确认退货' }), false)
  assert.equal(productionIsVoid({ voidStatus: '作废', remakeResult: null }), true)
  assert.equal(productionIsVoid({ voidStatus: null, remakeResult: null, workflowStatus: '待确认作废' }), false)
  assert.equal(productionIsVoid({ voidStatus: null, remakeResult: null, workflowStatus: '已作废' }), true)
  assert.equal(productionMatchesView('void', { ...openCad, workflowStatus: '已作废' }), true)
  assert.equal(productionMatchesView('all', openCad), true)
  assert.equal(productionMatchesView('all', { ...openCad, createMethod: 'excel' }), false)
})

test('orders skipping CAD match only the effective supplier view, never every view', () => {
  for (const workflowStatus of ['待提交CAD', '待确认CAD']) {
    const state = { ...openCad, needsCadConfirmation: false, workflowStatus }
    assert.equal(productionMatchesView('supplier', state), true)
    for (const view of ['cad_submit', 'cad', 'done', 'void'] as const) {
      assert.equal(productionMatchesView(view, state), false, workflowStatus + ': ' + view)
    }
  }
})

test('CAD submit/review and supplier actions follow the linear status', () => {
  assert.equal(productionActionReasonRequired('confirm_cad', '重画'), true)
  assert.equal(productionActionReasonRequired('confirm_cad', '作废'), true)
  assert.equal(productionActionReasonRequired('confirm_remake', '确认退货'), true)
  assert.equal(productionActionReasonRequired('confirm_remake', '可以重新提供样品'), false)
  assert.equal(productionActionReasonRequired('confirm_sample', '退回重交影像'), true)
  assert.equal(productionActionReasonRequired('confirm_sample', '入库发货'), false)
  assert.equal(productionActionReasonRequired('confirm_cad', '可生产'), false)
  assert.equal(productionActionReasonRequired('void'), true)
  assert.equal(productionCanSubmitCad(openCad), true)
  assert.equal(productionCanSubmitCad({ ...openCad, needsCadConfirmation: false, workflowStatus: '待提交CAD' }), false)
  assert.equal(productionCanSubmitCad({ ...openCad, workflowStatus: '待确认供应商' }), true)
  assert.equal(productionCanConfirmCad(openCad), false)
  assert.equal(productionCanConfirmCad({ ...openCad, workflowStatus: '待确认CAD' }), true)
  assert.equal(productionCanConfirmCad({ ...openCad, needsCadConfirmation: false, workflowStatus: '待确认CAD' }), false)
  assert.equal(productionCanVoid(openCad), true)
  assert.equal(productionCanVoid({ ...openCad, workflowStatus: '待确认CAD' }), true)
  assert.equal(productionCanVoid({ ...openCad, cadResult: '可生产', workflowStatus: '待确认供应商' }), true)
  assert.equal(productionCanVoid({ ...openCad, cadResult: '可生产', workflowStatus: '待确认作废' }), false)
  assert.equal(productionCanVoid({ ...openCad, cadResult: '可生产', workflowStatus: '已作废' }), false)
  assert.equal(productionCanConfirmSupplier({ ...openCad, workflowStatus: '待确认供应商' }), false)
  assert.equal(productionCanConfirmSupplier({ ...openCad, createMethod: 'sample_to_bulk', workflowStatus: '待确认供应商' }), true)
  assert.equal(productionCanConfirmSupplier({ ...openCad, cadResult: '可生产' }), true)
  assert.equal(productionCanConfirmSample({
    ...openCad,
    cadResult: '可生产',
    contractExportedAt: '2026-10-09',
    workflowStatus: '待确认样品',
  }), true)
  assert.equal(productionCanSubmitSamplePhotos({ ...openCad, workflowStatus: '待提交样品图' }), true)
  assert.equal(productionCanSubmitSamplePhotos({ ...openCad, needsProductImages: false, workflowStatus: '待提交样品图' }), true)
  assert.equal(productionCanSubmitMoldPhotos({ ...openCad, orderType: '大货', needsMold: true, workflowStatus: '待提交模具影像' }), true)
  assert.equal(productionStatusAfterContractExport('大货', true), '待提交模具影像')
  assert.equal(productionStatusAfterContractExport('大货', false), '待提交样品图')
  assert.equal(productionStatusAfterContractExport('大货', false, false), '待提交样品图')
  assert.equal(productionStatusAfterContractExport('样品', false, false), '待提交样品图')
  assert.equal(productionStatusAfterContractExport('大货', true, false), '待提交模具影像')
  assert.equal(inferProductionWorkflowStatus({ ...openCad, orderType: '大货', needsMold: true, cadResult: '可生产', contractExportedAt: '2026-10-09' }), '待提交模具影像')
  assert.equal(inferProductionWorkflowStatus({ ...openCad, orderType: '大货', cadResult: '可生产', contractExportedAt: '2026-10-09' }), '待提交样品图')
  assert.equal(inferProductionWorkflowStatus({ ...openCad, orderType: '大货', needsProductImages: false, cadResult: '可生产', contractExportedAt: '2026-10-09' }), '待提交样品图')
  assert.equal(inferProductionWorkflowStatus({ ...openCad, orderType: '样品', needsProductImages: false, cadResult: '可生产', contractExportedAt: '2026-10-09' }), '待提交样品图')
  assert.equal(inferProductionWorkflowStatus({ ...openCad, orderType: '样品', needsProductImages: false, cadResult: '可生产', contractExportedAt: '2026-10-09', sampleResult: '入库发货', shipped: '已发货' }), '已完成')
  assert.equal(inferProductionWorkflowStatus({ ...openCad, orderType: '大货', cadResult: '可生产', contractExportedAt: '2026-10-09', sampleReturnedAt: '2026-10-10' }), '待提交样品图')
  assert.equal(productionNextStatus('submit_cad'), '待确认CAD')
  assert.equal(productionNextStatus('confirm_cad', '可生产'), '待确认供应商')
  assert.equal(productionNextStatus('confirm_cad', '重画'), '待提交CAD')
  assert.equal(productionNextStatus('confirm_cad', '作废'), '待确认作废')
  assert.equal(productionNextStatus('confirm_supplier'), '工费确认中')
  assert.equal(productionNextStatus('confirm_supplier', 'confirm_labor'), '工费确认中')
  assert.equal(productionNextStatus('confirm_supplier', 'skip_labor'), '待合同下单')
  assert.equal(productionNextStatus('submit_sample_photos', undefined, '大货', false, true, true), '待确认样品')
  assert.equal(productionNextStatus('submit_sample_photos', undefined, '大货', false, true, false), '已完成')
  assert.equal(productionNextStatus('submit_sample_photos', undefined, '样品', false, true, false), '已完成')
  assert.equal(productionNextStatus('confirm_sample', '确认做大货'), '已完成')
  assert.equal(productionNextStatus('confirm_sample', '退回重交影像'), '待提交样品图')
  assert.equal(productionNextStatus('confirm_sample', '退回重交影像', '大货', true, true, false), null)
  assert.equal(productionStatusAfterContractExport('样品'), '待提交样品图')
  assert.equal(productionStatusAfterContractExport('大货'), '待提交样品图')
  assert.equal(productionNextStatus('confirm_mold', undefined, '大货', false, true, false), '待提交样品图')
  assert.equal(productionNextStatus('confirm_remake', '可以重新提供样品', '样品', false, true, false), '待提交样品图')
  assert.equal(productionStatusDisplayLabel('待寄回样品', '大货'), '跟单提交产品影像')
  assert.equal(productionStatusDisplayLabel('待寄回样品', '样品'), '跟单提交产品影像')
})

test('handler assignment starts the CAD path only when CAD confirmation is required', () => {
  assert.equal(productionNextStatus('confirm_order', undefined, '样品', false), '待提交CAD')
  assert.equal(productionNextStatus('confirm_order', undefined, '样品', true), '待提交CAD')
  assert.equal(productionNextStatus('confirm_order', undefined, '样品', false, false), '待确认供应商')
})

test('inbound empty CAD result does not send 待确认CAD back to 待提交CAD', () => {
  assert.equal(mergeInboundWorkflowStatus('待确认CAD', '待提交CAD', null), '待确认CAD')
  assert.equal(mergeInboundWorkflowStatus('待确认CAD', '待提交CAD', '重画'), '待提交CAD')
  assert.equal(mergeInboundWorkflowStatus('工费确认中', '待确认供应商', null), '工费确认中')
  assert.equal(mergeInboundWorkflowStatus('待合同下单', '工费确认中', null), '待合同下单')
  assert.equal(mergeInboundWorkflowStatus('待确认供应商', '已作废', '作废'), '已作废')
  assert.equal(mergeInboundWorkflowStatus('待确认作废', '待合同下单', '可生产'), '待确认作废')
  assert.equal(mergeInboundWorkflowStatus('待确认作废', '已完成', '可生产'), '待确认作废')
  assert.equal(mergeInboundWorkflowStatus('已作废', '已完成', '可生产'), '已作废')
})

test('workflow actions include the current node and permitted return, pause or void actions', () => {
  assert.deepEqual(
    productionActionsFor(openCad, { canSales: true, canFollow: false }),
    ['return_to_step', 'request_pause', 'void'],
  )
  assert.deepEqual(
    productionActionsFor(openCad, { canSales: false, canFollow: true }),
    ['submit_cad', 'return_to_step'],
  )
  assert.deepEqual(
    productionActionsFor({ ...openCad, workflowStatus: '待确认CAD' }, { canSales: true, canFollow: true }),
    ['confirm_cad', 'request_pause', 'void'],
  )
  assert.deepEqual(
    productionActionsFor({ ...openCad, cadResult: '可生产', workflowStatus: '待确认供应商' }, { canSales: true, canFollow: false }),
    ['request_pause', 'void'],
  )
})

test('list view SQL uses workflow_status and hides excel rows', () => {
  assert.match(productionWorkspaceVisibleSql(), /create_method <> 'excel'/)
  assert.match(productionWorkspaceVisibleSql(), /payload->>'productionFlow' IS DISTINCT FROM 'feishu'/)
  assert.match(productionWorkspaceVisibleSql('po', true), /payload->>'origin' = 'test'/)
  assert.doesNotMatch(productionWorkspaceVisibleSql('po', false), /payload->>'origin'/)
  assert.match(productionViewSql('cad_submit'), /待提交CAD/)
  assert.match(productionViewSql('assign'), /待指派跟单员/)
  assert.match(productionViewSql('cad'), /待确认CAD/)
  assert.match(productionViewSql('supplier'), /待确认供应商/)
  assert.match(productionViewSql('all'), /create_method <> 'excel'/)
  assert.match(productionViewSql('all', 'po', true), /payload->>'origin' = 'test'/)
  assert.match(productionViewSql('follow'), /工费确认中/)
  assert.match(productionViewSql('inbound'), /shipped, ''\) = '已发货'/)
  assert.match(productionViewSql('inbound'), /remake_result, ''\) = '确认退货'/)
  assert.doesNotMatch(productionViewSql('done'), /contract_status/)
  assert.match(productionViewSql('returned'), /remake_result, ''\) = '确认退货'/)
  assert.match(productionViewSql('void'), /remake_result, ''\) <> '确认退货'/)
})

test('split follow-up cards partition statuses consistently with SQL and role actions', () => {
  const groups = {
    follow: ['工费确认中', '待合同下单'],
    product_media: ['待提交样品图', '待寄回样品'],
    remake: ['待重新做判断'],
  } as const
  for (const [view, statuses] of Object.entries(groups)) {
    const key = view as keyof typeof groups
    const sql = productionViewSql(key, 'orders', true)
    assert.match(sql, /orders\.payload->>'origin' = 'test'/)
    for (const status of Object.values(groups).flat()) {
      const included = (statuses as readonly string[]).includes(status)
      assert.equal(productionMatchesView(key, { ...openCad, workflowStatus: status }), included, `${view}: ${status}`)
      assert.equal(sql.includes(`'${status}'`), included, `${view} SQL: ${status}`)
    }
  }
  const follower = { canSales: false, canFollow: true }
  assert.ok(productionViewActions('assign', { canSales: true, canFollow: false }).includes('confirm_order'))
  assert.equal(productionMatchesView('assign', { ...openCad, workflowStatus: '待指派跟单员' }), true)
  assert.deepEqual(productionViewActions('follow', follower), [])
  assert.deepEqual(productionViewActions('product_media', follower), []) // Media submission remains mobile-only.
  assert.deepEqual(productionViewActions('remake', follower), ['confirm_remake'])
  assert.deepEqual(productionViewActions('remake', { canSales: true, canFollow: false }), ['void'])
  assert.deepEqual(productionViewActions('cad', { canSales: true, canFollow: false }), ['void', 'confirm_cad'])
})

test('follower can withdraw only before the labor review is submitted to the boss', () => {
  const labor = { ...openCad, isLocalProduction: true, workflowStatus: '工费确认中', laborStatus: '报价处理', laborReviewSubmitted: false, contractPreviouslyIssued: false }
  const contract = { ...labor, workflowStatus: '待合同下单' }
  assert.equal(productionCanWithdrawSubmission(labor), true)
  assert.equal(productionCanWithdrawSubmission(contract), false)
  assert.equal(productionCanWithdrawSubmission({ ...labor, laborReviewSubmitted: true }), true)
  assert.equal(productionCanWithdrawSubmission({ ...labor, laborStatus: '退回报价' }), false)
  assert.equal(productionCanWithdrawSubmission({ ...labor, laborStatus: '老板审核' }), false)
  assert.equal(productionCanWithdrawSubmission({ ...labor, laborStatus: '审核通过' }), false)
  assert.equal(productionCanWithdrawSubmission({ ...labor, laborStatus: null }), false)
  assert.equal(productionCanWithdrawSubmission({ ...labor, contractExportedAt: '2026-10-28T00:00:00Z' }), false)
  assert.equal(productionCanWithdrawSubmission({ ...contract, contractPreviouslyIssued: true }), false)
  assert.equal(productionCanWithdrawSubmission({ ...labor, isLocalProduction: false }), false)
  assert.equal(productionCanWithdrawSubmission({ ...labor, workflowStatus: '待确认供应商' }), false)
  assert.equal(productionCanWithdrawSubmission({ ...labor, relatedQuoteAmbiguous: true }), false)
})

test('production display labels name the responsible role without changing stored values', () => {
  const labels = {
    待指派跟单员: '业务指派跟单', 待提交CAD: '跟单提交CAD图', 待确认CAD: '业务确认CAD图',
    待确认供应商: '跟单确认供应商', 工费确认中: '工费核算中', 待合同下单: '待下发合同',
    待重新做判断: '跟单确认是否重做', 待确认作废: '跟单确认是否作废',
  }
  for (const [status, label] of Object.entries(labels)) assert.equal(productionStatusDisplayLabel(status, null), label)
  assert.equal(productionStatusDisplayLabel('待提交样品图', '大货'), '跟单提交产品影像')
  assert.equal(productionStatusDisplayLabel('待确认样品', '样品'), '业务确认样品')
  assert.equal(productionStatusDisplayLabel('待确认样品'), '业务确认产品')
  assert.equal(productionStatusDisplayLabel('未知状态'), '未知状态')
  assert.equal(productionStatusDisplayLabel('工费确认中', null, '报价处理'), '工费核算中')
  assert.equal(productionStatusDisplayLabel('工费确认中', null, '退回报价'), '工费核算中')
  assert.equal(productionStatusDisplayLabel('工费确认中', null, '老板审核'), '工费终审中')
  assert.equal(productionStatusDisplayLabel('工费确认中', null, '审核通过'), '工费核算中')
})
