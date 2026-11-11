import assert from 'node:assert/strict';
import test from 'node:test';
import { quoteRowAmount, validateQuoteCalculationInputs } from '../../shared/quote-calculation';
import { automaticSubtotal, computedSubtotal } from './quote-detail-calculations';
import { isCtSwitchableStone, type DetailRow } from './quote-detail-model';
import { stonePriceUnit } from './StoneSubtotalField';

function stone(auxiliaryInfo = '3.4mm培育白钻', unit = 'ct'): DetailRow {
  return {
    id: 'screenshot-stone', groupKey: '石头明细', sourceType: 'custom', auxiliaryInfo,
    unitPrice: '360', quantity: '5', subtotal: '', note: '',
    fieldValues: { unit, unitPrice: '360', stoneWeight: '0.15', quantity: '5' },
  };
}

for (const description of ['3.4mm培育白钻', '石头材质：培育钻', '3.4mm天然白钻', '3.4mm培育蓝宝']) {
  test(`CT label and both calculations agree for ${description}`, () => {
    const row = stone(description);
    assert.equal(isCtSwitchableStone(row), true);
    assert.equal(stonePriceUnit(row), '元/CT');
    assert.equal(automaticSubtotal(row, 'S925'), '270');
    assert.equal(quoteRowAmount(row, 'S925'), 270);
  });

  test(`PCS and CT switching uses the selected unit for ${description}`, () => {
    const row = stone(description, 'pcs');
    assert.equal(stonePriceUnit(row), '元/PCS');
    assert.equal(automaticSubtotal(row, 'S925'), '1800');
    assert.equal(quoteRowAmount(row, 'S925'), 1800);
    const ct = { ...row, fieldValues: { ...row.fieldValues, unit: 'ct' } };
    assert.equal(automaticSubtotal(ct, 'S925'), '270');
    assert.equal(quoteRowAmount(ct, 'S925'), 270);
  });
}

test('cultivated description applies the same loss factor to CT and PCS', () => {
  for (const unit of ['ct', 'pcs']) {
    const row = stone(undefined, unit);
    row.fieldValues = { ...row.fieldValues, loss: '1.1' };
    const expected = unit === 'ct' ? 297 : 1980;
    assert.equal(automaticSubtotal(row, 'S925'), String(expected));
    assert.ok(Math.abs(quoteRowAmount(row, 'S925') - expected) < 1e-9);
  }
});

test('custom CT description requires weight while PCS and explicit zero stay valid', () => {
  const row = stone();
  row.fieldValues = { ...row.fieldValues, stoneWeight: '' };
  assert.equal(automaticSubtotal(row, 'S925'), '');
  assert.equal(validateQuoteCalculationInputs('S925', {}, [row]), 'quote_stone_weight_required');
  row.fieldValues.unit = 'pcs';
  assert.equal(validateQuoteCalculationInputs('S925', {}, [row]), null);
  row.fieldValues = { ...row.fieldValues, unit: 'ct', stoneWeight: '0' };
  assert.equal(automaticSubtotal(row, 'S925'), '0');
  assert.equal(quoteRowAmount(row, 'S925'), 0);
  assert.equal(validateQuoteCalculationInputs('S925', {}, [row]), null);
});

test('catalog material and custom descriptions share one pricing classification', () => {
  const row = stone('3.4mm白色圆形');
  row.sourceType = 'reference';
  row.referenceSnapshot = { fields: { 石头材质: ['培育钻'] } };
  assert.equal(isCtSwitchableStone(row), true);
  assert.equal(stonePriceUnit(row), '元/CT');
  assert.equal(automaticSubtotal(row, 'S925'), '270');
  assert.equal(quoteRowAmount(row, 'S925'), 270);
});

test('manual subtotals including zero remain authoritative', () => {
  for (const subtotal of ['42', '0']) {
    const row = { ...stone(), subtotal, fieldValues: { ...stone().fieldValues, subtotal } };
    assert.equal(computedSubtotal(row, 'S925'), subtotal);
    assert.equal(quoteRowAmount(row, 'S925'), Number(subtotal));
  }
});

test('zircon and unspecified stones keep existing piece pricing', () => {
  for (const description of ['石头材质：锆石', '自定义明细']) {
    const row = stone(description);
    assert.equal(isCtSwitchableStone(row), false);
    assert.equal(stonePriceUnit(row), '元/PCS');
    assert.equal(automaticSubtotal(row, 'S925'), '1800');
    assert.equal(quoteRowAmount(row, 'S925'), 1800);
  }
});
