import test from 'node:test'
import assert from 'node:assert/strict'
import { purchaserLabel } from './usePurchaserPeople'

test('purchaserLabel resolves assigned users absent from the editable purchaser list', () => {
  assert.equal(
    purchaserLabel([{ unionId: 'on_buyer', name: '采购员甲' }], { on_legacy: '黄素君' }, 'on_legacy'),
    '黄素君',
  )
  assert.equal(
    purchaserLabel([{ unionId: 'on_buyer', name: '采购员甲' }], {}, 'on_buyer'),
    '采购员甲',
  )
  assert.equal(
    purchaserLabel([], {}, 'on_missing'),
    'on_missing',
  )
})
