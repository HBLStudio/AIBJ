import assert from 'node:assert/strict'
import test from 'node:test'
import { changeProductionFilterScope, productionFilterScopes } from './productionFilterScopes'

test('saved workflow category and search are visible without merging them into ordinary OR conditions', () => {
  assert.deepEqual(productionFilterScopes({ view: 'product_media', category: 'system', query: ' MOR 戒指 ' }), [
    { key: 'view', label: '流程范围', value: 'product_media', valueLabel: '跟单提交产品影像' },
    { key: 'category', label: '分类', value: 'system', valueLabel: '系统创建' },
    { key: 'query', label: '搜索', value: ' MOR 戒指 ', valueLabel: ' MOR 戒指 ' },
  ])
  assert.deepEqual(productionFilterScopes({ view: 'all', category: '', query: ' \n ' }), [])
})

test('removing or changing each scope preserves the others and invalid scope choices are ignored', () => {
  const scope = { view: 'product_media' as const, category: 'bulk' as const, query: 'MOR' }
  assert.deepEqual(changeProductionFilterScope(scope, 'view', ''), { view: 'all', category: 'bulk', query: 'MOR' })
  assert.deepEqual(changeProductionFilterScope(scope, 'category', ''), { view: 'product_media', category: '', query: 'MOR' })
  assert.deepEqual(changeProductionFilterScope(scope, 'query', ''), { view: 'product_media', category: 'bulk', query: '' })
  assert.deepEqual(changeProductionFilterScope(scope, 'view', 'mold_media'), { view: 'mold_media', category: 'bulk', query: 'MOR' })
  assert.deepEqual(changeProductionFilterScope(scope, 'category', 'manual'), { view: 'product_media', category: 'manual', query: 'MOR' })
  assert.deepEqual(changeProductionFilterScope(scope, 'query', ' 0 '), { view: 'product_media', category: 'bulk', query: ' 0 ' })
  assert.deepEqual(changeProductionFilterScope(scope, 'view', 'unknown'), scope)
  assert.deepEqual(changeProductionFilterScope(scope, 'category', 'unknown'), scope)
})

test('compound completion and return scopes retain their business meanings instead of becoming a single status filter', () => {
  assert.deepEqual(productionFilterScopes({ view: 'inbound', category: 'bead', query: '' }), [
    { key: 'view', label: '流程范围', value: 'inbound', valueLabel: '入库发货' },
    { key: 'category', label: '分类', value: 'bead', valueLabel: '串珠款' },
  ])
  assert.equal(productionFilterScopes({ view: 'returned', category: '', query: '' })[0]?.valueLabel, '退货')
  assert.equal(productionFilterScopes({ view: 'follow', category: '', query: '' })[0]?.valueLabel, '工费审核/合同下单')
})
