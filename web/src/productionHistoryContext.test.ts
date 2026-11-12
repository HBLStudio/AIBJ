import assert from 'node:assert/strict'
import test from 'node:test'
import { ProductionHistoryContext } from './productionHistoryContext'
import type { ProductionListRecord } from './productionWorkspaceTypes'

const record = (id: string, extra = {}) => ({ id, businessSku: '原资料', rowHeight: 80, ...extra }) as ProductionListRecord

test('pages, empty loading states, sorting and row-height changes preserve the editing history', () => {
  const context = new ProductionHistoryContext()
  assert.equal(context.update([record('a'), record('b')], 'same user and access'), false)
  assert.equal(context.update([], 'same user and access'), false)
  assert.equal(context.update([record('c')], 'same user and access'), false)
  assert.equal(context.update([record('b'), record('a', { rowHeight: 160 })], 'same user and access'), false)
})

test('a returning record with changed ownership, business data or permission invalidates old history', () => {
  for (const changed of [{ businessSku: '外部修改' }, { handler: { unionId: 'new', name: '新跟单' } }, { complete: true }, { sameOwnerAccess: { editSalesFields: false } }]) {
    const context = new ProductionHistoryContext()
    context.update([record('a')], 'owner')
    context.update([record('b')], 'owner')
    assert.equal(context.update([record('a', changed)], 'owner'), true)
    assert.equal(context.update([record('a', changed)], 'owner'), false)
  }
})

test('changing identity or access invalidates history even with no visible records', () => {
  const context = new ProductionHistoryContext()
  context.update([record('a')], 'sales')
  assert.equal(context.update([], 'reader'), true)
  assert.equal(context.update([record('a')], 'reader'), false)
})
