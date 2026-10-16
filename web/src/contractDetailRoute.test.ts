import assert from 'node:assert/strict'
import test from 'node:test'
import { getContractDetailId } from './contractDetailRoute'

test('parses only contract detail paths and decodes the record id', () => {
  assert.equal(getContractDetailId('/supplier-contracts/rec_123'), 'rec_123')
  assert.equal(getContractDetailId('/supplier-contracts/rec%2F123'), 'rec/123')
  assert.equal(getContractDetailId('/supplier-contracts/%E0%A4%A'), null)
  assert.equal(getContractDetailId('/supplier-contracts'), null)
  assert.equal(getContractDetailId('/supplier-contracts/rec_123/extra'), null)
  assert.equal(getContractDetailId('/labor-fee/rec_123'), null)
})
