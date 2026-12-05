import assert from 'node:assert/strict'
import test from 'node:test'
import { canCopyProduction, productionCopyRow } from './productionCopy'
import type { ProductionDetail } from './productionWorkspaceTypes'

const detail = { id: 'source', status: '待指派跟单员', salesperson: { unionId: 'sales' }, businessSku: 'SKU\n第二行', productionRequirements: '要求\n第二行', orderType: '大货', needsMold: false, needsCadConfirmation: true, orderQuantity: '0', salePrice: { amount: 0, currency: 'USD' }, productImages: [], complete: false, voided: false } as unknown as ProductionDetail
test('copy is limited to owner sales but allows all workflow and terminal states', () => {
  assert.equal(canCopyProduction(detail, ['sales'], 'sales'), true)
  assert.equal(canCopyProduction(detail, ['sales'], 'other'), false)
  assert.equal(canCopyProduction(detail, ['order_follower'], 'sales'), false)
  for (const change of [{ status: '待提交CAD' }, { complete: true }, { voided: true }]) assert.equal(canCopyProduction({ ...detail, ...change }, ['sales'], 'sales'), true)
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

test('copy keeps an explicit product images choice and leaves older orders unselected', async () => {
  assert.equal((await productionCopyRow(detail)).needsProductImages, null)
  assert.equal((await productionCopyRow({ ...detail, needsProductImages: false })).needsProductImages, false)
  assert.equal((await productionCopyRow({ ...detail, needsProductImages: true })).needsProductImages, true)
  assert.equal((await productionCopyRow({ ...detail, orderType: '串珠款' })).needsProductImages, false)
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

test('copy retains saved mabang number from payload and supports list and legacy fields', async () => {
  for (const [source, expected] of [
    [{ payload: { mabangOrder: 'MB-latest' }, mabangOrder: 'MB-old' }, 'MB-latest'],
    [{ mabangOrder: 'MB-list' }, 'MB-list'],
    [{ payload: { fields: { 马帮订单: 'MB-legacy' } } }, 'MB-legacy'],
    [{ payload: null }, ''],
  ] as const) {
    assert.equal((await productionCopyRow({ ...detail, ...source } as ProductionDetail)).mabangOrder, expected)
  }
})


test('later workflow fields and attachments are excluded from the new business draft', async () => {
  const source = { ...detail, status: '入库发货', complete: true, businessSku: 'BUSINESS', followerSku: 'FOLLOWER', businessRequirements: '业务要求', followerRequirements: '跟单要求', supplier: '后续供应商', confirmedLaborFee: '100', cadResult: '已确认', contractStatus: '已下发', payload: { supplier: '供应商', confirmedLaborFee: '100', mabangOrder: 'MB-1' }, cadImages: [{ url: '/must-not-download' }], packagingImages: [{ url: '/must-not-download' }], sampleImages: [{ url: '/must-not-download' }], moldImages: [{ url: '/must-not-download' }], finalConfirmationImages: [{ url: '/must-not-download' }] } as unknown as ProductionDetail
  const row = await productionCopyRow(source)
  assert.equal(row.sku, 'BUSINESS')
  assert.equal(row.productionRequirements, '业务要求')
  assert.equal(row.mabangOrder, 'MB-1')
  assert.equal(row.supplier, '')
  assert.equal(row.confirmedLaborFee, '')
  assert.deepEqual(row.attachments, [])
  for (const key of ['status', 'complete', 'voided', 'payload', 'followerSku', 'followerRequirements', 'cadResult', 'contractStatus', 'id']) assert.equal(key in row, false)
})
