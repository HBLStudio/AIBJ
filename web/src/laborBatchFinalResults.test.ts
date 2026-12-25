import assert from 'node:assert/strict'
import test from 'node:test'
import {
  canConfirmLaborBatchFinalResults,
  laborBatchFinalResultsBodies,
  mergeLaborBatchFieldResults,
  toggleLaborBatchDelta,
} from './laborBatchFinalResults'

test('toggle +/- selects, switches, and deselects without submitting', () => {
  assert.equal(toggleLaborBatchDelta(null, 'add'), 'add')
  assert.equal(toggleLaborBatchDelta('add', 'add'), null)
  assert.equal(toggleLaborBatchDelta('add', 'sub'), 'sub')
})

test('invalid amounts block the whole edit, including other amounts and supplier changes', () => {
  for (const finalPrice of ['-2.5', '1e2', '1E-2', '+5', '2.3.4', '0x11', 'Infinity']) {
    const values = { supplier: '甲厂', finalPlateFee: '8', finalPrice }
    assert.equal(canConfirmLaborBatchFinalResults(values), false, finalPrice)
    assert.deepEqual(laborBatchFinalResultsBodies(values, ['a']), [])
  }
  assert.deepEqual(laborBatchFinalResultsBodies({ finalPlateFee: '0', finalPlateFeeOperation: 'sub', finalPrice: '1' }, ['a']), [])
  assert.deepEqual(laborBatchFinalResultsBodies({ sampleFee: '-5', finalPrice: '1' }, ['a']), [])
  assert.deepEqual(laborBatchFinalResultsBodies({ sampleFee: '0', sampleFeeOperation: 'add', finalPrice: '1' }, ['a']), [])
  assert.deepEqual(laborBatchFinalResultsBodies({ finalPrice: '', finalPlateFee: '0' }, ['a']), [{ recordIds: ['a'], finalPlateFee: 0 }])
  assert.deepEqual(laborBatchFinalResultsBodies({ sampleFee: '0' }, ['a']), [{ recordIds: ['a'], sampleFee: 0 }])
  const ids = Array.from({ length: 100 }, (_, index) => `record-${index}`)
  assert.equal(laborBatchFinalResultsBodies({ finalPrice: '1.234' }, ids).length, 1)
  assert.deepEqual(laborBatchFinalResultsBodies({ finalPrice: '1.234' }, [...ids, 'extra']), [])
})

test('confirm is disabled until a field has a usable value', () => {
  assert.equal(canConfirmLaborBatchFinalResults({}), false)
  assert.equal(canConfirmLaborBatchFinalResults({ finalPrice: '', finalPriceOperation: 'add' }), false)
  assert.equal(canConfirmLaborBatchFinalResults({ finalPrice: '0', finalPriceOperation: 'add' }), false)
  assert.equal(canConfirmLaborBatchFinalResults({ finalPrice: '0.5', finalPriceOperation: 'add' }), true)
  assert.equal(canConfirmLaborBatchFinalResults({ finalPrice: '88' }), true)
  assert.equal(canConfirmLaborBatchFinalResults({ finalPrice: '0' }), true)
  assert.equal(canConfirmLaborBatchFinalResults({ supplier: '供应商甲' }), true)
  assert.equal(canConfirmLaborBatchFinalResults({ supplier: ' ' }), false)
  assert.equal(canConfirmLaborBatchFinalResults({ sampleFee: '', sampleFeeOperation: 'add' }), false)
  assert.equal(canConfirmLaborBatchFinalResults({ sampleFee: '0', sampleFeeOperation: 'add' }), false)
  assert.equal(canConfirmLaborBatchFinalResults({ sampleFee: '40' }), true)
  assert.equal(canConfirmLaborBatchFinalResults({ sampleFee: '0' }), true)
  assert.equal(canConfirmLaborBatchFinalResults({ sampleFee: '5', sampleFeeOperation: 'sub' }), true)
})

test('bodies keep set vs add/sub until confirm, and split mixed field operations', () => {
  const ids = ['a', 'b']
  assert.deepEqual(
    laborBatchFinalResultsBodies({ finalPrice: '88' }, ids),
    [{ recordIds: ids, finalPrice: 88 }],
  )
  assert.deepEqual(
    laborBatchFinalResultsBodies({ finalPrice: '0.5', finalPriceOperation: 'add' }, ids),
    [{ recordIds: ids, finalPrice: 0.5, operation: 'add' }],
  )
  assert.deepEqual(
    laborBatchFinalResultsBodies({
      finalPrice: '0.5',
      finalPriceOperation: 'add',
      finalPlateFee: '1',
      finalPlateFeeOperation: 'add',
    }, ids),
    [{ recordIds: ids, finalPrice: 0.5, finalPlateFee: 1, operation: 'add' }],
  )
  assert.deepEqual(
    laborBatchFinalResultsBodies({
      finalPrice: '0.5',
      finalPriceOperation: 'add',
      finalPlateFee: '8',
    }, ids),
    [
      { recordIds: ids, finalPrice: 0.5, operation: 'add' },
      { recordIds: ids, finalPlateFee: 8 },
    ],
  )
  assert.deepEqual(
    laborBatchFinalResultsBodies({ supplier: '供应商甲' }, ids),
    [{ recordIds: ids, supplier: '供应商甲' }],
  )
  assert.deepEqual(
    laborBatchFinalResultsBodies({
      supplier: '供应商甲',
      finalPrice: '0.5',
      finalPriceOperation: 'add',
      finalPlateFee: '1',
      finalPlateFeeOperation: 'add',
    }, ids),
    [{
      recordIds: ids,
      supplier: '供应商甲',
      finalPrice: 0.5,
      finalPlateFee: 1,
      operation: 'add',
    }],
  )
  assert.deepEqual(
    laborBatchFinalResultsBodies({
      supplier: '供应商甲',
      finalPrice: '0.5',
      finalPriceOperation: 'add',
      finalPlateFee: '8',
    }, ids),
    [
      { recordIds: ids, supplier: '供应商甲', finalPrice: 0.5, operation: 'add' },
      { recordIds: ids, finalPlateFee: 8 },
    ],
  )
  assert.deepEqual(
    laborBatchFinalResultsBodies({ supplier: '  ' }, ids),
    [],
  )
  assert.deepEqual(
    laborBatchFinalResultsBodies({ sampleFee: '40' }, ids),
    [{ recordIds: ids, sampleFee: 40 }],
  )
  assert.deepEqual(
    laborBatchFinalResultsBodies({
      finalPrice: '10',
      finalPlateFee: '20',
      sampleFee: '40',
    }, ids),
    [{ recordIds: ids, finalPrice: 10, finalPlateFee: 20, sampleFee: 40 }],
  )
  assert.deepEqual(
    laborBatchFinalResultsBodies({
      supplier: '供应商甲',
      finalPrice: '0.5',
      finalPriceOperation: 'add',
      finalPlateFee: '8',
      sampleFee: '40',
    }, ids),
    [
      { recordIds: ids, supplier: '供应商甲', finalPrice: 0.5, operation: 'add' },
      { recordIds: ids, finalPlateFee: 8, sampleFee: 40 },
    ],
  )
  assert.deepEqual(
    laborBatchFinalResultsBodies({
      finalPrice: '0.5',
      finalPriceOperation: 'add',
      finalPlateFee: '2',
      finalPlateFeeOperation: 'sub',
      sampleFee: '40',
    }, ids),
    [
      { recordIds: ids, finalPrice: 0.5, operation: 'add' },
      { recordIds: ids, finalPlateFee: 2, operation: 'sub' },
      { recordIds: ids, sampleFee: 40 },
    ],
  )
})

test('merged field results keep a record selected if any request failed', () => {
  assert.deepEqual(
    mergeLaborBatchFieldResults([
      [{ recordId: 'a', ok: true }, { recordId: 'b', ok: true }],
      [{ recordId: 'a', ok: false, error: 'labor_final_price_invalid' }, { recordId: 'b', ok: true }],
    ]),
    [
      { recordId: 'a', ok: false, error: 'labor_final_price_invalid' },
      { recordId: 'b', ok: true },
    ],
  )
})
