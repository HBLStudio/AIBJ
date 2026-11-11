import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { contractCell } from './ContractListCell'
import type { ContractListRecord } from './contractTypes'

test('contract list shows three-place labor prices and two-place supplier plate fees', () => {
  const record = { finalPrice: 12.345, finalPlateFee: 12.345 } as ContractListRecord
  assert.equal(contractCell('finalPrice', record), '¥12.345')
  assert.equal(contractCell('finalPlateFee', record), '¥12.35')
  assert.equal(contractCell('finalPrice', { ...record, finalPrice: 0 }), '¥0.000')
  assert.equal(contractCell('finalPrice', { ...record, finalPrice: null }), '未填写')
})

test('contract history routes only final prices to three-place amount formatting', () => {
  const source = fs.readFileSync(new URL('./ContractHistoryDialog.tsx', import.meta.url), 'utf8')
  assert.match(source, /function displayAmount\(value: string \| null, places = 2\)/)
  assert.match(source, /formatLaborAmount\(amount, places\)/)
  for (const field of ['beforeFinalPrice', 'afterFinalPrice']) {
    assert.ok(source.includes(`displayAmount(item.${field}, 3)`), `${field} must retain three places`)
  }
  for (const field of ['beforeFinalPlateFee', 'afterFinalPlateFee']) {
    assert.ok(source.includes(`displayAmount(item.${field})`), `${field} must keep default precision`)
  }
})
