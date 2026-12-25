import assert from 'node:assert/strict'
import test from 'node:test'
import { productionWorkflowSummaryState } from './productionWorkflowSummaryModel.js'

test('contract waiting copy distinguishes skipped labor from approved labor', () => {
  const skipped = productionWorkflowSummaryState('待合同下单', { skipLaborConfirmation: true })
  assert.doesNotMatch(skipped.message, /审核已完成|已通过/)
  assert.match(skipped.message, /跳过/)
  assert.equal(skipped.role, '采购员')
  assert.equal(productionWorkflowSummaryState('待合同下单').message, '工费审核已完成。')
})

test('production workflow summary names the responsible role for each active status', () => {
  const cases = [
    ['待提交CAD', '跟单员', 'handler'],
    ['待确认CAD', '业务员', 'salesperson'],
    ['待确认供应商', '跟单员', 'handler'],
    ['工费确认中', '报价员', 'quoter'],
    ['待合同下单', '采购员', 'purchaser'],
    ['待提交模具影像', '跟单员', 'handler'],
    ['待确认模具影像', '业务员', 'salesperson'],
    ['待提交样品图', '跟单员', 'handler'],
    ['待确认样品', '业务员', 'salesperson'],
    ['待重新做判断', '跟单员', 'handler'],
    ['待确认作废', '跟单员', 'handler'],
  ] as const

  for (const [status, role, assignee] of cases) {
    assert.deepEqual(productionWorkflowSummaryState(status), {
      message: status === '工费确认中' ? '工费审核完成后进入合同下单。' : status === '待合同下单' ? '工费审核已完成。' : '等待处理。',
      role,
      assignee,
    })
  }
})

test('completed and voided production orders have no waiting assignee', () => {
  assert.deepEqual(productionWorkflowSummaryState('已完成'), { message: '生产流程已完成，无需继续处理。', role: null, assignee: null })
  assert.deepEqual(productionWorkflowSummaryState('已作废'), { message: '该生产单已作废，流程不再继续。', role: null, assignee: null })
  assert.deepEqual(productionWorkflowSummaryState('已作废', { remakeResult: '确认退货' }), { message: '该生产单已确认退货，流程不再继续。', role: null, assignee: null })
})
