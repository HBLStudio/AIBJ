import assert from 'node:assert/strict'
import test from 'node:test'
import { detailPublicRecordId, shouldCanonicalizeDetailId } from './detailRecordId'
import { laborFieldValue, laborRecordKey, type LaborListRecord } from './laborTypes'
import { contractFieldValue, type ContractListRecord } from './contractTypes'
import { productionFieldValue, type ProductionListRecord } from './productionWorkspaceTypes'

test('business IDs take precedence in list cells and canonical detail routes', () => {
  const record = { id: '792a5f7a-0970-4d16-84d6-7de48334dd20', feishuRecordId: 'recOld', businessId: 'GF202610260001' } as LaborListRecord
  assert.equal(laborFieldValue('recordId', record), record.businessId)
  assert.equal(laborRecordKey(record), record.businessId)
  assert.equal(contractFieldValue('recordId', { ...record, businessId: 'HT202610260001' } as ContractListRecord), 'HT202610260001')
  assert.equal(productionFieldValue('recordId', { ...record, businessId: 'SC202610260001' } as unknown as ProductionListRecord), 'SC202610260001')
  assert.equal(detailPublicRecordId('BJ202610260001', record.feishuRecordId), 'BJ202610260001')
  assert.equal(shouldCanonicalizeDetailId('recOld', 'BJ202610260001'), true)
  assert.equal(shouldCanonicalizeDetailId(record.id, 'SC202610260001'), true)
  assert.equal(shouldCanonicalizeDetailId('BJ202610260001', 'BJ202610260001'), false)
})
