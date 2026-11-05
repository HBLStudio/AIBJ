import assert from 'node:assert/strict'
import test from 'node:test'
import { auditQuoteCastingWeight, parseAuditArgs } from './quote-casting-weight-audit.js'

test('audit distinguishes a clean record from a calculation mismatch', () => {
  const clean = auditQuoteCastingWeight({ fields: { 倒模重量: '23.5', 识别结果: '{"倒模重量":"23.5"}' }, calculationWeight: '23.5', productSaves: [{ at: '2026-11-05T00:00:00Z', weight: '23.5' }], status: 'quote_review' })
  assert.equal(clean.action, 'no_action')
  const mismatch = auditQuoteCastingWeight({ fields: { 倒模重量: '20', 识别结果: '{"倒模重量":"23.5"}' }, calculationWeight: '20', productSaves: [{ at: '2026-11-05T00:00:00Z', weight: '23.5' }], status: 'quote_review' })
  assert.equal(mismatch.currentState, 'current_field')
  assert.equal(mismatch.action, 'manual_review')
  assert.equal(mismatch.latestProductSave?.weight, 23.5)
})

test('audit records normal weight changes without flagging them as conflicts', () => {
  const result = auditQuoteCastingWeight({ fields: { 倒模重量: '23.5' }, productSaves: [{ at: 'a', weight: '20' }, { at: 'b', weight: '23.5' }] })
  assert.equal(result.productSaveHistoryChanged, true)
  assert.equal(result.needsManualReview, false)
  assert.deepEqual(parseAuditArgs(['--system-id', 'bj202611040056', '--record-id', 'rec-x', '--limit', '10']), { systemId: 'bj202611040056', recordId: 'rec-x', limit: 10 })
  assert.equal(parseAuditArgs([]).limit, 100000)
  assert.throws(() => parseAuditArgs(['--limit', '0']), /limit_out_of_range/)
})

test('audit detects a stale calculated weight after an explicit clearing', () => {
  const result = auditQuoteCastingWeight({ fields: { 倒模重量: '', 识别结果: '{"倒模重量":"20"}' }, calculationWeight: 20, productSaves: [] })
  assert.equal(result.currentState, 'cleared')
  assert.equal(result.calculationMismatch, true)
})

test('audit ignores product saves that did not edit casting weight', () => {
  const result = auditQuoteCastingWeight({
    fields: { 倒模重量: '23.5' },
    productSaves: [{ at: 'a', weight: undefined }, { at: 'b', weight: '23.5' }, { at: 'c', weight: undefined }],
  })
  assert.equal(result.productSaveHistoryChanged, false)
  assert.equal(result.latestProductSave?.weight, null)
  assert.deepEqual(result.latestWeightSave, { at: 'b', weight: 23.5 })
  assert.equal(result.needsManualReview, false)
})
