import assert from 'node:assert/strict'
import test from 'node:test'
import { productionAttachmentError, productionClipboardFiles, PRODUCTION_ATTACHMENT_MAX_BYTES } from './productionTableAttachments'

const file = (name = 'image.png', type = 'image/png', size = 1) => Object.defineProperty(new File(['x'], name, { type }), 'size', { value: size })
test('image slots reject other attachments while DXF accepts general files', () => {
  const pdf = file('drawing.pdf', 'application/pdf')
  assert.match(productionAttachmentError('productImages', [pdf])!, /仅支持图片/)
  assert.match(productionAttachmentError('customerLogos', [pdf])!, /仅支持图片/)
  assert.equal(productionAttachmentError('dxfFiles', [pdf, file('part.dxf', '')]), null)
})
test('CAD follows the server media types and replaces the current version', () => {
  assert.equal(productionAttachmentError('cadImages', [file('cad.pdf', 'application/pdf')], 10), null)
  assert.equal(productionAttachmentError('cadImages', [file('clip.mp4', 'video/mp4')]), null)
  assert.match(productionAttachmentError('cadImages', [file('notes.txt', 'text/plain')])!, /CAD/)
})
test('existing and pending files share the ten file limit', () => {
  assert.equal(productionAttachmentError('productImages', [file()], 9), null)
  assert.match(productionAttachmentError('productImages', [file(), file()], 9)!, /10/)
  assert.match(productionAttachmentError('cadImages', Array.from({ length: 11 }, () => file()))!, /10/)
})
test('empty files and oversized uploads have readable errors', () => {
  assert.match(productionAttachmentError('dxfFiles', [file('empty.dxf', '', 0)])!, /空文件/)
  assert.equal(productionAttachmentError('dxfFiles', [file('limit.bin', '', PRODUCTION_ATTACHMENT_MAX_BYTES)]), null)
  assert.match(productionAttachmentError('dxfFiles', [file('big.bin', '', PRODUCTION_ATTACHMENT_MAX_BYTES), file()])!, /1024MB/)
})
test('clipboard extraction preserves non-image attachments and uses items as fallback', () => {
  const pdf = file('doc.pdf', 'application/pdf')
  const fallback = { kind: 'file', getAsFile: () => pdf }
  assert.deepEqual(productionClipboardFiles({ files: [pdf], items: [fallback] } as unknown as DataTransfer), [pdf])
  assert.deepEqual(productionClipboardFiles({ files: [], items: [{ kind: 'string' }, fallback, { kind: 'file', getAsFile: () => null }] } as unknown as DataTransfer), [pdf])
  assert.deepEqual(productionClipboardFiles(null), [])
})
