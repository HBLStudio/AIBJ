import assert from 'node:assert/strict'
import test from 'node:test'
import { productionBatchVoidPlan, productionBatchVoidInput, assertProductionBatchVoidLatest } from './productionBatchVoid'
import type { ProductionDetail } from './productionWorkspaceTypes'

const detail = { id: 'one', status: '待指派跟单员', actions: ['void'], salesperson: { unionId: 'sales' }, handler: null } as ProductionDetail

test('batch void distinguishes direct void before supplier confirmation and request after supplier confirmation', () => {
  const direct = productionBatchVoidPlan(detail)
  assert.equal(direct.mode, 'direct')
  assert.equal(direct.requiresReason, false)
  assert.deepEqual(productionBatchVoidInput(direct, ''), { action: 'void', expectedVoidMode: 'direct' })
  const preSupplier = productionBatchVoidPlan({ ...detail, status: '待确认CAD' })
  assert.equal(preSupplier.mode, 'direct')
  assert.equal(preSupplier.requiresReason, true)
  assert.throws(() => productionBatchVoidInput(preSupplier, '  '), /作废原因/)
  assert.equal(productionBatchVoidInput(preSupplier, ' 客户取消 ').reason, '客户取消')
  const postSupplier = productionBatchVoidPlan({ ...detail, status: '工费确认中' })
  assert.equal(postSupplier.mode, 'request')
  assert.throws(() => productionBatchVoidInput(postSupplier, '  '), /作废原因/)
  assert.deepEqual(productionBatchVoidInput(postSupplier, ' 客户取消 '), { action: 'void', expectedVoidMode: 'request', reason: '客户取消' })
  assert.throws(() => productionBatchVoidPlan({ ...detail, status: '待确认作废', actions: ['confirm_void'] }), /供应商确认截图/)
})

test('batch void rejects terminal records and missing permissions', () => {
  for (const change of [{ actions: [] }, { status: '已完成' }, { status: '已作废' }, { voided: true }, { complete: true }, { status: '待确认作废', actions: ['void'] }]) {
    assert.throws(() => productionBatchVoidPlan({ ...detail, ...change }), /不能作废/)
  }
})

test('design developer void follows pre-supplier direct void and post-supplier request rules', () => {
  const preSupplier = productionBatchVoidPlan({ ...detail, status: '待确认供应商', designSalesperson: true })
  assert.equal(preSupplier.mode, 'direct')
  assert.throws(() => productionBatchVoidInput(preSupplier, ''), /作废原因/)
  assert.deepEqual(productionBatchVoidInput(preSupplier, '停止开发'), { action: 'void', expectedVoidMode: 'direct', reason: '停止开发' })
  const postSupplier = productionBatchVoidPlan({ ...detail, status: '工费确认中', designSalesperson: true })
  assert.equal(postSupplier.mode, 'request')
  assert.throws(() => assertProductionBatchVoidLatest(postSupplier, detail), /变化/)
})

test('batch void refuses changed stages, ownership and permissions before retry', () => {
  const plan = productionBatchVoidPlan(detail)
  assert.doesNotThrow(() => assertProductionBatchVoidLatest(plan, structuredClone(detail)))
  for (const change of [{ status: '待确认CAD' }, { salesperson: { unionId: 'other' } }, { handler: { unionId: 'new' } }, { actions: [] }]) {
    assert.throws(() => assertProductionBatchVoidLatest(plan, { ...detail, ...change } as ProductionDetail), /变化|不能作废/)
  }
})
