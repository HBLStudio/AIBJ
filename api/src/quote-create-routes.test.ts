import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { parseProductsInput, quoteCreationFingerprint } from './quote-create-routes.js'
import { multipartLimitError } from '../../shared/upload-limits.js'

test('supplier note is optional, bounded and part of idempotency', () => {
  assert.equal(parseProductsInput(JSON.stringify([{ supplierNote: '  保留\n银胚  ' }]))?.[0].supplierNote, '保留\n银胚')
  assert.equal(parseProductsInput(JSON.stringify([{ supplierNote: 'x'.repeat(2001) }])), null)
  const base = { description: '描述', material: 'S925', style: '戒指', customer: '客户', images: [] }
  assert.equal(quoteCreationFingerprint([base]), quoteCreationFingerprint([{ ...base, supplierNote: '' }]))
  assert.notEqual(quoteCreationFingerprint([base]), quoteCreationFingerprint([{ ...base, supplierNote: '备注' }]))
})

test('parses bounded multipart product JSON', () => {
  assert.deepEqual(parseProductsInput(JSON.stringify([{ description: '戒指', material: 'S925', style: '素圈', customer: '客户A', imageFields: ['image-1'] }])), [
    { description: '戒指', material: 'S925', style: '素圈', customer: '客户A', sku: '', imageFields: ['image-1'], cadImageFields: [] },
  ])
  assert.deepEqual(parseProductsInput(JSON.stringify([{ description: '戒指', material: 'S925', style: '素圈', customer: '客户A', sku: '  SKU-1  ', imageFields: ['image-1'] }])), [
    { description: '戒指', material: 'S925', style: '素圈', customer: '客户A', sku: 'SKU-1', imageFields: ['image-1'], cadImageFields: [] },
  ])
  assert.equal(parseProductsInput('{bad json'), null)
  assert.equal(parseProductsInput(JSON.stringify([{ description: 'x'.repeat(2_001) }])), null)
  assert.equal(parseProductsInput('x'.repeat(500_001)), null)
  assert.equal(parseProductsInput(['not', 'a', 'string']), null)
  const fiveImages = ['image-1', 'image-2', 'image-3', 'image-4', 'image-5']
  assert.deepEqual(parseProductsInput(JSON.stringify([{ description: '戒指', material: 'S925', style: '素圈', customer: '客户A', imageFields: fiveImages }])), [
    { description: '戒指', material: 'S925', style: '素圈', customer: '客户A', sku: '', imageFields: fiveImages, cadImageFields: [] },
  ])
  assert.equal(parseProductsInput(JSON.stringify([{ description: '戒指', material: 'S925', style: '素圈', customer: '客户A', imageFields: Array.from({ length: 401 }, (_, index) => `image-${index}`) }])), null)
})

test('maps multipart file-count limit to image_too_many', () => {
  assert.equal(multipartLimitError({ code: 'FST_FILES_LIMIT' }), 'image_too_many')
  assert.equal(multipartLimitError({ code: 'FST_REQ_FILE_TOO_LARGE' }), 'image_too_large')
  assert.equal(multipartLimitError({ code: 'ERR_STREAM_PREMATURE_CLOSE' }), null)
  const source = fs.readFileSync(new URL('./quote-create-routes.ts', import.meta.url), 'utf8')
  assert.match(source, /multipartLimitError/)
  assert.match(source, /image_too_many/)
})

test('CAD is optional, bounded and included in the creation fingerprint', () => {
  const product = { description: '戒指', material: 'S925', style: '戒指', customer: '客户', imageFields: ['product'], cadImageFields: ['cad'] }
  assert.deepEqual(parseProductsInput(JSON.stringify([product]))?.[0].cadImageFields, ['cad'])
  assert.equal(parseProductsInput(JSON.stringify([{ ...product, cadImageFields: Array(11).fill('cad') }])), null)
  const image = { filename: 'product.png', mimetype: 'image/png', buffer: Buffer.from('product') }
  const base = { ...product, images: [image] }
  assert.equal(quoteCreationFingerprint([base]), quoteCreationFingerprint([{ ...base, cadImages: [] }]))
  assert.notEqual(quoteCreationFingerprint([base]), quoteCreationFingerprint([{ ...base, cadImages: [{ ...image, filename: 'cad.png' }] }]))
})
