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

test('confirm is disabled until a field has a usable value', () => {
  assert.equal(canConfirmLaborBatchFinalResults({}), false)
  assert.equal(canConfirmLaborBatchFinalResults({ finalPrice: '', finalPriceOperation: 'add' }), false)
  assert.equal(canConfirmLaborBatchFinalResults({ finalPrice: '0', finalPriceOperation: 'add' }), false)
  assert.equal(canConfirmLaborBatchFinalResults({ finalPrice: '0.5', finalPriceOperation: 'add' }), true)
  assert.equal(canConfirmLaborBatchFinalResults({ finalPrice: '88' }), true)
  assert.equal(canConfirmLaborBatchFinalResults({ finalPrice: '0' }), true)
  assert.equal(canConfirmLaborBatchFinalResults({ supplier: '供应商甲' }), true)
  assert.equal(canConfirmLaborBatchFinalResults({ supplier: ' ' }), false)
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
