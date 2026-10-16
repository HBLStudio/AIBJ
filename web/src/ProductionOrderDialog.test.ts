import assert from 'node:assert/strict'
import test from 'node:test'
import { compressProductionOrderAttachments, exclusiveOrderTypeChoice, shouldBlockFormEnterSubmit } from './ProductionOrderDialog'

const enter = (target: { tagName?: string; type?: string } | null, extra: { isComposing?: boolean; keyCode?: number; nativeEvent?: { isComposing?: boolean; keyCode?: number } } = {}) => (
  shouldBlockFormEnterSubmit({ key: 'Enter', target, ...extra })
)

test('blocks Enter in text and number fields so the production order form is not submitted', () => {
  assert.equal(enter({ tagName: 'INPUT', type: 'text' }), true)
  assert.equal(enter({ tagName: 'INPUT', type: 'number' }), true)
  assert.equal(enter({ tagName: 'INPUT' }), true)
  assert.equal(enter({ tagName: 'SELECT' }), true)
})

test('order type choice keeps only one of 样品 or 大货', () => {
  assert.deepEqual(exclusiveOrderTypeChoice('样品'), ['样品'])
  assert.deepEqual(exclusiveOrderTypeChoice('大货'), ['大货'])
  assert.deepEqual(exclusiveOrderTypeChoice('样品'), ['样品'])
  assert.deepEqual(exclusiveOrderTypeChoice('其它'), [])
})

test('compresses product images and logos but leaves DXF files unchanged', async () => {
  const product = new File([new Uint8Array(12)], 'product.png', { type: 'image/png' })
  const logo = new File([new Uint8Array(8)], 'logo.png', { type: 'image/png' })
  const dxf = new File([new Uint8Array(24)], 'cut.dxf', { type: 'application/dxf' })
  const compressed = new File([new Uint8Array(4)], 'product.jpg', { type: 'image/jpeg' })
  const seen: string[] = []
  const result = await compressProductionOrderAttachments(
    [
      { slot: 'productImages', file: product },
      { slot: 'dxfFiles', file: dxf },
      { slot: 'customerLogos', file: logo },
    ],
    async (file) => {
      seen.push(file.name)
      return compressed
    },
  )
  assert.deepEqual(seen, ['product.png', 'logo.png'])
  assert.equal(result[0]?.file, compressed)
  assert.equal(result[1]?.file, dxf)
  assert.equal(result[2]?.file, compressed)
})

test('keeps Enter for newlines, IME confirm, and the submit button', () => {
  assert.equal(enter({ tagName: 'TEXTAREA' }), false)
  assert.equal(enter({ tagName: 'BUTTON', type: 'submit' }), false)
  assert.equal(enter({ tagName: 'BUTTON', type: 'button' }), false)
  assert.equal(enter({ tagName: 'INPUT', type: 'file' }), false)
  assert.equal(enter({ tagName: 'INPUT', type: 'text' }, { isComposing: true }), false)
  assert.equal(enter({ tagName: 'INPUT', type: 'text' }, { keyCode: 229 }), false)
  assert.equal(enter({ tagName: 'INPUT', type: 'text' }, { nativeEvent: { isComposing: true } }), false)
  assert.equal(shouldBlockFormEnterSubmit({ key: 'Tab', target: { tagName: 'INPUT', type: 'text' } }), false)
})
