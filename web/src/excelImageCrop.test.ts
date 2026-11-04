import assert from 'node:assert/strict'
import test from 'node:test'
import { excelImageCropRect } from './excelImageCrop'

test('maps Excel source crop percentages to distinct pixel regions', () => {
  assert.deepEqual(excelImageCropRect('<a:srcRect l="50000" t="25000"/>', 400, 200), { x: 200, y: 50, width: 200, height: 150 })
  assert.deepEqual(excelImageCropRect('<a:srcRect r="50000" b="25000"/>', 400, 200), { x: 0, y: 0, width: 200, height: 150 })
  assert.deepEqual(excelImageCropRect('<a:srcRect l="-25000"/>', 400, 200), { x: -100, y: 0, width: 500, height: 200 })
  assert.equal(excelImageCropRect('<a:srcRect l="70000" r="40000"/>', 400, 200), null)
})
