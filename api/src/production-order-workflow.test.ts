import assert from 'node:assert/strict'
import test from 'node:test'
import {
  exclusiveOrderType,
  inferProductionCreateMethod,
  inferProductionWorkflowStatus,
  mergeInboundWorkflowStatus,
  productionActionReasonRequired,
  productionActionsFor,
  productionCanConfirmCad,
  productionCanConfirmSample,
  productionCanConfirmSupplier,
  productionCanSubmitCad,
  productionCanSubmitSamplePhotos,
  productionCreateMethodLabel,
  productionInitialWorkflowStatus,
  productionIsComplete,
  productionIsVoid,
  productionMatchesView,
  productionNextStatus,
  productionStatusAfterContractExport,
  productionStatusDisplayLabel,
  productionViewSql,
  productionWorkspaceVisibleSql,
} from '../../shared/production-order-workflow.js'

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
  assert.equal(productionCreateMethodLabel('manual'), '手工新建')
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
  assert.equal(productionIsVoid({ voidStatus: '作废', remakeResult: null }), true)
  assert.equal(productionMatchesView('void', { ...openCad, workflowStatus: '已作废' }), true)
  assert.equal(productionMatchesView('all', openCad), true)
  assert.equal(productionMatchesView('all', { ...openCad, createMethod: 'excel' }), false)
})

test('CAD submit/review and supplier actions follow the linear status', () => {
  assert.equal(productionActionReasonRequired('confirm_cad', '重画'), true)
  assert.equal(productionActionReasonRequired('confirm_cad', '作废'), true)
  assert.equal(productionActionReasonRequired('confirm_cad', '可生产'), false)
  assert.equal(productionActionReasonRequired('void'), true)
  assert.equal(productionCanSubmitCad(openCad), true)
  assert.equal(productionCanConfirmCad(openCad), false)
  assert.equal(productionCanConfirmCad({ ...openCad, workflowStatus: '待确认CAD' }), true)
  assert.equal(productionCanConfirmSupplier({ ...openCad, workflowStatus: '待确认供应商' }), true)
  assert.equal(productionCanConfirmSupplier({ ...openCad, cadResult: '可生产' }), true)
  assert.equal(productionCanConfirmSample({
    ...openCad,
    cadResult: '可生产',
    contractExportedAt: '2026-10-09',
    workflowStatus: '待确认样品',
  }), true)
  assert.equal(productionCanSubmitSamplePhotos({ ...openCad, workflowStatus: '待提交样品图' }), true)
  assert.equal(inferProductionWorkflowStatus({ ...openCad, orderType: '大货', cadResult: '可生产', contractExportedAt: '2026-10-09' }), '待寄回样品')
  assert.equal(inferProductionWorkflowStatus({ ...openCad, orderType: '大货', cadResult: '可生产', contractExportedAt: '2026-10-09', sampleReturnedAt: '2026-10-10' }), '待提交样品图')
  assert.equal(productionNextStatus('submit_cad'), '待确认CAD')
  assert.equal(productionNextStatus('confirm_cad', '可生产'), '待确认供应商')
  assert.equal(productionNextStatus('confirm_cad', '重画'), '待提交CAD')
  assert.equal(productionNextStatus('confirm_supplier'), '工费确认中')
  assert.equal(productionNextStatus('confirm_supplier', 'confirm_labor'), '工费确认中')
  assert.equal(productionNextStatus('confirm_supplier', 'skip_labor'), '待合同下单')
  assert.equal(productionNextStatus('confirm_sample', '确认做大货'), '已完成')
  assert.equal(productionStatusAfterContractExport('样品'), '待寄回样品')
  assert.equal(productionStatusAfterContractExport('大货'), '待寄回样品')
  assert.equal(productionStatusDisplayLabel('待寄回样品', '大货'), '待寄回大货')
  assert.equal(productionStatusDisplayLabel('待寄回样品', '样品'), '待寄回样品')
})

test('handler confirmation skips CAD when a new order already has CAD images', () => {
  assert.equal(productionNextStatus('confirm_order', undefined, '样品', false), '待确认供应商')
  assert.equal(productionNextStatus('confirm_order', undefined, '样品', true), '待提交CAD')
})

test('inbound empty CAD result does not send 待确认CAD back to 待提交CAD', () => {
  assert.equal(mergeInboundWorkflowStatus('待确认CAD', '待提交CAD', null), '待确认CAD')
  assert.equal(mergeInboundWorkflowStatus('待确认CAD', '待提交CAD', '重画'), '待提交CAD')
  assert.equal(mergeInboundWorkflowStatus('工费确认中', '待确认供应商', null), '工费确认中')
  assert.equal(mergeInboundWorkflowStatus('待合同下单', '工费确认中', null), '待合同下单')
  assert.equal(mergeInboundWorkflowStatus('待确认供应商', '已作废', '作废'), '已作废')
})

test('sales and follower only see actions for the current node', () => {
  assert.deepEqual(
    productionActionsFor(openCad, { canSales: true, canFollow: false }),
    ['void'],
  )
  assert.deepEqual(
    productionActionsFor(openCad, { canSales: false, canFollow: true }),
    ['submit_cad'],
  )
  assert.deepEqual(
    productionActionsFor({ ...openCad, workflowStatus: '待确认CAD' }, { canSales: true, canFollow: true }),
    ['confirm_cad', 'void'],
  )
})

test('list view SQL uses workflow_status and hides excel rows', () => {
  assert.match(productionWorkspaceVisibleSql(), /create_method <> 'excel'/)
  assert.match(productionWorkspaceVisibleSql(), /payload->>'productionFlow' IS DISTINCT FROM 'feishu'/)
  assert.match(productionWorkspaceVisibleSql('po', true), /payload->>'origin' = 'test'/)
  assert.doesNotMatch(productionWorkspaceVisibleSql('po', false), /payload->>'origin'/)
  assert.match(productionViewSql('cad_submit'), /待提交CAD/)
  assert.match(productionViewSql('cad'), /待确认CAD/)
  assert.match(productionViewSql('supplier'), /待确认供应商/)
  assert.match(productionViewSql('all'), /create_method <> 'excel'/)
  assert.match(productionViewSql('all', 'po', true), /payload->>'origin' = 'test'/)
  assert.match(productionViewSql('follow'), /工费确认中/)
})
