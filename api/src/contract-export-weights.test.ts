import assert from 'node:assert/strict'
import test from 'node:test'
import { contractExportWeightFields } from './contract-export-weights.js'

test('silver rows leave 银价 blank and fill stone and silver weights', () => {
  assert.deepEqual(contractExportWeightFields({
    material: 'S925',
    quantity: 8,
    castingWeight: '1.2g',
    semiFinishedWeight: '0.8',
    detailRows: [
      { groupKey: '石头明细', fieldValues: { stoneWeight: '0.3', quantity: '2' } },
      { groupKey: '执抛费', fieldValues: { stoneWeight: '9' } },
    ],
  }), {
    silverPrice: '',
    stoneWeight: 0.6,
    singleSilverWeight: 2,
    totalSilverWeight: 16,
  })
})

test('missing silver weights stay blank; copper keeps stone weight only', () => {
  assert.deepEqual(contractExportWeightFields({
    material: 'S925',
    quantity: 3,
  }), {
    silverPrice: '',
    stoneWeight: '',
    singleSilverWeight: '',
    totalSilverWeight: '',
  })
  assert.deepEqual(contractExportWeightFields({
    material: '铜',
    quantity: 2,
    castingWeight: '1.2',
    semiFinishedWeight: '0.8',
    detailRows: [{ groupKey: '石头明细', quantity: '4', fieldValues: { '石头重量(ct)': '0.25' } }],
  }), {
    silverPrice: '',
    stoneWeight: 1,
    singleSilverWeight: '',
    totalSilverWeight: '',
  })
})

test('single silver weight uses whichever of 倒模 or 半成品 is present', () => {
  assert.equal(contractExportWeightFields({
    material: '纯银',
    quantity: 2,
    castingWeight: '1.25',
  }).singleSilverWeight, 1.25)
  assert.equal(contractExportWeightFields({
    material: 'S925',
    quantity: 2,
    calculationSemiFinishedWeight: '0.4',
  }).totalSilverWeight, 0.8)
})
