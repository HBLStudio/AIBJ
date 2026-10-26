import test from 'node:test'
import assert from 'node:assert/strict'
import { businessRecordDate, businessRecordModule, formatBusinessRecordId } from './business-record-id.js'

test('business IDs use their module prefix, Beijing date and four-digit serial', () => {
  for (const [module, prefix] of Object.entries({ quotation: 'BJ', production: 'SC', labor: 'GF', contract: 'HT' }) as Array<['quotation' | 'production' | 'labor' | 'contract', string]>) {
    const id = formatBusinessRecordId(module, '2026-10-26T15:59:59Z', 1)
    assert.equal(id, `${prefix}202610260001`)
    assert.equal(businessRecordModule(id), module)
  }
  assert.equal(businessRecordDate('2026-10-26T16:00:00Z'), '20261027')
  assert.equal(formatBusinessRecordId('quotation', '2026-10-27T00:00:00+08:00', 9999), 'BJ202610279999')
})

test('invalid business IDs, dates and exhausted four-digit serials are rejected', () => {
  for (const id of [null, '', 'rec123', 'BJ202602300001', 'SC202613010001', 'GF202610260000', 'HT2026102600001', 'BJ20261026-0001']) assert.equal(businessRecordModule(id), null)
  for (const serial of [0, -1, 1.5, 10000, NaN]) assert.throws(() => formatBusinessRecordId('quotation', '2026-10-26', serial), /business_record_serial_invalid/)
  assert.throws(() => businessRecordDate('invalid'), /business_record_date_invalid/)
})
