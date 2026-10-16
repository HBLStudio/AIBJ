import assert from 'node:assert/strict'
import test from 'node:test'
import {
  contractDetailPath,
  detailPublicRecordId,
  laborDetailPath,
  quoteDetailPath,
  shouldCanonicalizeDetailId,
} from './detailRecordId'

test('detailPublicRecordId prefers Feishu record_id and drops local UUIDs', () => {
  assert.equal(detailPublicRecordId('recvvsrMJ7HgTH'), 'recvvsrMJ7HgTH')
  assert.equal(detailPublicRecordId('  recvvbXH2pHSgo  '), 'recvvbXH2pHSgo')
  assert.equal(detailPublicRecordId('792a5f7a-0970-4d16-84d6-7de48334dd20'), null)
  assert.equal(detailPublicRecordId(null, '792a5f7a-0970-4d16-84d6-7de48334dd20', 'recvvsrMJ7HgTH'), 'recvvsrMJ7HgTH')
  assert.equal(detailPublicRecordId(undefined, '', 'e2e-quote-001'), 'e2e-quote-001')
})

test('shouldCanonicalizeDetailId only rewrites local UUID routes onto a public record id', () => {
  assert.equal(shouldCanonicalizeDetailId('792a5f7a-0970-4d16-84d6-7de48334dd20', 'recvvsrMJ7HgTH'), true)
  assert.equal(shouldCanonicalizeDetailId('recvvsrMJ7HgTH', 'recvvsrMJ7HgTH'), false)
  assert.equal(shouldCanonicalizeDetailId('e2e-local-001', 'e2e-quote-001'), false)
  assert.equal(shouldCanonicalizeDetailId('792a5f7a-0970-4d16-84d6-7de48334dd20', null), false)
})

test('detail paths encode the public record id', () => {
  assert.equal(quoteDetailPath('recv vsr'), '/quotes/recv%20vsr')
  assert.equal(laborDetailPath('rec-labor'), '/labor-fee/rec-labor')
  assert.equal(contractDetailPath('rec-contract'), '/supplier-contracts/rec-contract')
})
