import assert from 'node:assert/strict'
import test from 'node:test'
import { productionBatchVoidPlan, productionBatchVoidInput, assertProductionBatchVoidLatest } from './productionBatchVoid'
import type { ProductionDetail } from './productionWorkspaceTypes'

const detail = { id: 'one', status: '待指派跟单员', actions: ['void'], salesperson: { unionId: 'sales' }, handler: null } as ProductionDetail

test('batch void distinguishes direct deletion, application and follower confirmation', () => {
  const direct = productionBatchVoidPlan(detail)
  assert.equal(direct.mode, 'direct')
  assert.deepEqual(productionBatchVoidInput(direct, ''), { action: 'void', expectedVoidMode: 'direct' })
  const request = productionBatchVoidPlan({ ...detail, status: '待确认CAD' })
  assert.throws(() => productionBatchVoidInput(request, '  '), /作废原因/)
  assert.equal(productionBatchVoidInput(request, ' 客户取消 ').reason, '客户取消')
  const confirm = productionBatchVoidPlan({ ...detail, status: '待确认作废', actions: ['confirm_void'] })
  assert.deepEqual(productionBatchVoidInput(confirm, ''), { action: 'confirm_void', expectedVoidMode: 'confirm' })
})

test('batch void rejects terminal records and missing permissions', () => {
  for (const change of [{ actions: [] }, { status: '已完成' }, { status: '已作废' }, { voided: true }, { complete: true }, { status: '待确认作废', actions: ['void'] }]) {
    assert.throws(() => productionBatchVoidPlan({ ...detail, ...change }), /不能作废/)
  }
})

test('design developer void requires a reason and preserves the original order', () => {
  const plan = productionBatchVoidPlan({ ...detail, designSalesperson: true })
  assert.equal(plan.mode, 'design')
  assert.throws(() => productionBatchVoidInput(plan, ''), /作废原因/)
  assert.deepEqual(productionBatchVoidInput(plan, '停止开发'), { action: 'void', expectedVoidMode: 'design', reason: '停止开发' })
  assert.throws(() => assertProductionBatchVoidLatest(plan, detail), /变化/)
})

test('batch void refuses changed stages, ownership and permissions before retry', () => {
  const plan = productionBatchVoidPlan(detail)
  assert.doesNotThrow(() => assertProductionBatchVoidLatest(plan, structuredClone(detail)))
  for (const change of [{ status: '待确认CAD' }, { salesperson: { unionId: 'other' } }, { handler: { unionId: 'new' } }, { actions: [] }]) {
    assert.throws(() => assertProductionBatchVoidLatest(plan, { ...detail, ...change } as ProductionDetail), /变化|不能作废/)
  }
})
