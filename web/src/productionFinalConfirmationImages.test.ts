import assert from 'node:assert/strict'
import test from 'node:test'
import { productionFinalConfirmationImagesError } from './productionFinalConfirmationImages'

test('final images retain zero, one, ten and over-limit boundaries with image-only files', () => {
  const image = new File(['image'], '确认.png', { type: 'image/png' })
  const saved = { fileToken: 'saved', name: '确认.png', contentType: 'image/png' }
  assert.match(productionFinalConfirmationImagesError([], [])!, /请上传最终确认图片/)
  assert.equal(productionFinalConfirmationImagesError([saved], []), null)
  assert.equal(productionFinalConfirmationImagesError(Array(9).fill(saved), [image]), null)
  assert.match(productionFinalConfirmationImagesError(Array(10).fill(saved), [image])!, /10/)
  assert.match(productionFinalConfirmationImagesError([], [new File(['pdf'], '图纸.pdf', { type: 'application/pdf' })])!, /仅支持图片/)
  const limit = Object.defineProperty(new File(['x'], '大图.png', { type: 'image/png' }), 'size', { value: 1024 * 1024 * 1024 })
  assert.equal(productionFinalConfirmationImagesError([], [limit]), null)
  assert.match(productionFinalConfirmationImagesError([], [limit, image])!, /1024MB/)
})
