import assert from 'node:assert/strict'
import test from 'node:test'
import { jobErrorLabel } from '../../shared/job-labels.js'
import { keepPendingQuoteProductFields, quoteCreationOriginId } from './quote-creation-inbound-link.js'

test('creation origin accepts exact local UUIDs including rich text and rejects unrelated identifiers', () => {
  const id = '81cfa785-7862-4fc4-8fad-c3c1fc65146a'
  assert.equal(quoteCreationOriginId({ 报价ID: ` ${id.toUpperCase()} ` }), id)
  assert.equal(quoteCreationOriginId({ 报价ID: [{ type: 'text', text: id.slice(0, 20) }, { type: 'text', text: id.slice(20) }] }), id)
  for (const value of [undefined, null, '', 'rec-external', 'BJ202611110067', `x${id}`, `${id}x`, { arbitrary: id }]) {
    assert.equal(quoteCreationOriginId({ 报价ID: value }), null)
  }
})

test('a queued product write keeps exact local clearing, zero and image drafts without suppressing recognition', () => {
  const incoming: Record<string, unknown> = {
    产品描述: '旧要求', 材质: '旧材质', 客户名称: '旧客户', SKU: '旧SKU',
    产品图片: [{ file_token: 'old-image' }], CAD图: [{ file_token: 'old-cad' }],
    识别状态: '识别成功', 识别结果: '新的识别结果', 款式: '耳钉',
  }
  const local = {
    产品描述: '新的要求', 材质: '铜', 客户名称: '', SKU: '0',
    产品图片: [{ asset_id: 'local-image' }], CAD图: [],
  }
  keepPendingQuoteProductFields(incoming, local)
  assert.equal(incoming.产品描述, '新的要求')
  assert.equal(incoming.材质, '铜')
  assert.equal(incoming.客户名称, '')
  assert.equal(incoming.SKU, '0')
  assert.deepEqual(incoming.产品图片, [{ asset_id: 'local-image' }])
  assert.deepEqual(incoming.CAD图, [])
  assert.equal(incoming.款式, '耳钉')
  assert.equal(incoming.识别状态, '识别成功')
  assert.equal(incoming.识别结果, '新的识别结果')
})

test('an explicit creation association conflict has an actionable business error', () => {
  const message = jobErrorLabel('quote_creation_record_conflict')
  assert.match(message, /报价.*关联.*冲突/)
  assert.match(message, /核对/)
  assert.doesNotMatch(message, /quote_creation/)
})
