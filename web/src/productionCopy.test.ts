import assert from 'node:assert/strict'
import test from 'node:test'
import { canCopyProduction, productionCopyRow } from './productionCopy'
import type { ProductionDetail } from './productionWorkspaceTypes'

const detail = { id: 'source', status: '待指派跟单员', salesperson: { unionId: 'sales' }, businessSku: 'SKU\n第二行', productionRequirements: '要求\n第二行', orderType: '大货', needsMold: false, needsCadConfirmation: true, orderQuantity: '0', salePrice: { amount: 0, currency: 'USD' }, productImages: [], complete: false, voided: false } as unknown as ProductionDetail
test('copy is limited to the owner sales role at assignment stage', () => {
  assert.equal(canCopyProduction(detail, ['sales'], 'sales'), true)
  assert.equal(canCopyProduction(detail, ['sales'], 'other'), false)
  assert.equal(canCopyProduction(detail, ['order_follower'], 'sales'), false)
  for (const change of [{ status: '待提交CAD' }, { complete: true }, { voided: true }]) assert.equal(canCopyProduction({ ...detail, ...change }, ['sales'], 'sales'), false)
})
test('copy retains multiline values and zero with independent creation identity', async () => {
  const first = await productionCopyRow(detail)
  const second = await productionCopyRow(detail)
  assert.equal(first.sku, 'SKU\n第二行')
  assert.equal(first.productionRequirements, '要求\n第二行')
  assert.equal(first.salePrice, '0')
  assert.equal(first.orderQuantity, '0')
  assert.equal(first.needsMold, false)
  assert.notEqual(first.idempotencyKey, second.idempotencyKey)
  assert.equal(first.ok, undefined)
})

test('copy downloads attachments into new files and rejects a failed download', async () => {
  const original = globalThis.fetch
  try {
    globalThis.fetch = async () => new Response('image', { headers: { 'Content-Type': 'image/png' } })
    const source = { ...detail, productImages: [{ url: '/image', name: '产品.png', fileToken: 'source-token' }] }
    const row = await productionCopyRow(source)
    assert.equal(row.attachments?.[0]?.slot, 'productImages')
    assert.equal(row.attachments?.[0]?.file.name, '产品.png')
    assert.equal(await row.attachments?.[0]?.file.text(), 'image')
    globalThis.fetch = async () => new Response('', { status: 403 })
    await assert.rejects(productionCopyRow(source), /复制附件失败/)
  } finally { globalThis.fetch = original }
})
