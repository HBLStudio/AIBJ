import assert from 'node:assert/strict'
import test from 'node:test'
import { contractRangeBounds, contractRangeClipboard, type ContractCellRange } from './contractTableClipboard'
import type { ContractListRecord } from './contractTypes'

const rows = [
  { id: 'one', sku: '00123', productionRequirements: '第一行\n含"引号"\t<&>', finalPrice: 0, ownerConfirmedAt: '2026-11-03T01:02:03Z' },
  { id: 'two', sku: '=SUM(A1)', productionRequirements: null, finalPrice: null },
] as ContractListRecord[]
const range: ContractCellRange = { anchor: { row: 'two', field: 'productionRequirements' }, focus: { row: 'one', field: 'sku' } }

test('contract clipboard normalizes reversed ranges and escapes multiline TSV and HTML', () => {
  const fields = ['sku', 'productionRequirements', 'finalPrice']
  assert.deepEqual(contractRangeBounds(range, rows, fields), { top: 0, bottom: 1, left: 0, right: 1 })
  const copied = contractRangeClipboard(range, rows, fields)
  assert.equal(copied.text, '00123\t"第一行\n含""引号""\t<&>"\n=SUM(A1)\t')
  assert.match(copied.html, /x:str/)
  assert.match(copied.html, /mso-number-format:&quot;\\@&quot;/)
  assert.match(copied.html, /<br style="mso-data-placement:same-cell">/)
  assert.match(copied.html, /&quot;引号&quot;\t&lt;&amp;&gt;/)
  assert.match(copied.html, />00123<\/td>/)
  assert.match(copied.html, />=SUM\(A1\)<\/td>/)
})

test('contract clipboard retains numeric zero and Beijing dates and tolerates missing fields', () => {
  const fields = ['finalPrice', 'finalPlateFee', 'ownerConfirmedAt', 'updatedAt']
  const copied = contractRangeClipboard({ anchor: { row: 'one', field: 'finalPrice' }, focus: { row: 'two', field: 'updatedAt' } }, rows, fields)
  assert.equal(copied.text, '0\t\t2026-11-03 09:02:03\t\n\t\t\t')
  assert.match(copied.html, /x:num="0"/)
  assert.doesNotMatch(copied.html, /undefined|null/)
})

test('empty or stale contract selections copy no data', () => {
  for (const [records, fields, selection] of [
    [[], ['sku'], range], [rows, [], range], [rows, ['sku'], range], [rows, ['sku'], null],
  ] as Array<[ContractListRecord[], string[], ContractCellRange | null]>) {
    assert.equal(contractRangeBounds(selection, records, fields), null)
    assert.deepEqual(contractRangeClipboard(selection, records, fields), { text: '', html: '' })
  }
})

test('void time copies Beijing seconds and leaves missing historical time empty', () => {
  const records = [{ ...rows[0], voidedAt: '2026-11-13T01:02:03Z' }, rows[1]]
  const copied = contractRangeClipboard({ anchor: { row: 'one', field: 'voidedAt' }, focus: { row: 'two', field: 'voidedAt' } }, records, ['voidedAt'])
  assert.equal(copied.text, '2026-11-13 09:02:03\n')
})
