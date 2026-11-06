import assert from 'node:assert/strict'
import test from 'node:test'
import { planQuoteReferenceRecovery, type RecoveryCalculation, type RecoveryRow } from './quote-reference-recovery.js'

const reference: RecoveryRow = { id: 'ai:stone', groupKey: '石头明细', sourceType: 'reference', referenceBusinessId: 'ST-001', referenceCategory: '石头表', auxiliaryInfo: '2pcs', unitPrice: '0.5', quantity: '2', subtotal: '', fieldValues: { unitPrice: '0.5', quantity: '2' }, referenceSnapshot: { fields: { 石头ID: 'ST-001', 石头材质: ['锆石'], 规格: '2' } } }
const lost = { ...reference, id: 'lost', sourceType: 'custom', referenceBusinessId: undefined }
const history: RecoveryCalculation[] = [{ version: 7, inputs: { inputs: { rows: [reference] } } }, { version: 8, inputs: { inputs: { rows: [lost] } } }]

test('restores only proven lost metadata and preserves current row identity and inputs', () => {
  const row = { ...lost, id: 'saved', note: '人工备注', referenceSnapshot: undefined }
  const [plan] = planQuoteReferenceRecovery([row], history)
  assert.equal(plan?.referenceId, 'ST-001')
  assert.equal(plan?.after.id, 'saved')
  assert.equal(plan?.after.note, '人工备注')
  assert.equal(plan?.after.unitPrice, '0.5')
  assert.deepEqual(plan?.after.fieldValues, row.fieldValues)
  assert.deepEqual(plan?.after.referenceSnapshot, reference.referenceSnapshot)
  assert.deepEqual(planQuoteReferenceRecovery([plan!.after], history), [])
})

test('does not infer a reference from recognition, prices alone or a deliberate custom description', () => {
  assert.deepEqual(planQuoteReferenceRecovery([{ ...lost, id: 'saved', referenceSnapshot: undefined }], history.slice(0, 1)), [])
  assert.deepEqual(planQuoteReferenceRecovery([{ ...lost, auxiliaryInfo: '客户自供石头' }], history), [])
  assert.deepEqual(planQuoteReferenceRecovery([{ ...lost, id: 'saved', quantity: '0', fieldValues: { quantity: '0' }, referenceSnapshot: undefined }], history), [])
})

test('keeps changed manual inputs when loss evidence shares a stable row identifier', () => {
  const row = { ...lost, subtotal: '0', quantity: '0', note: '手工置零', referenceSnapshot: undefined }
  const [plan] = planQuoteReferenceRecovery([row], history)
  assert.equal(plan?.after.subtotal, '0')
  assert.equal(plan?.after.quantity, '0')
  assert.equal(plan?.after.note, '手工置零')
})

test('skips ambiguous snapshot identity and mismatching existing snapshots', () => {
  const other = { ...lost, referenceSnapshot: { fields: { 石头ID: 'ST-002' } } }
  assert.deepEqual(planQuoteReferenceRecovery([lost], [...history, { version: 9, inputs: { inputs: { rows: [other] } } }]), [])
  assert.deepEqual(planQuoteReferenceRecovery([{ ...lost, referenceSnapshot: { fields: { 石头ID: 'ST-001', 规格: '人工修改' } } }], history), [])
})

test('legacy calculation with missing source can recover its own explicit snapshot identity', () => {
  const row = { ...reference, sourceType: undefined, referenceBusinessId: undefined }
  const [plan] = planQuoteReferenceRecovery([row], [])
  assert.equal(plan?.after.referenceBusinessId, 'ST-001')
  assert.deepEqual(plan?.after.referenceSnapshot, row.referenceSnapshot)
  assert.deepEqual(planQuoteReferenceRecovery([{ ...row, sourceType: 'custom' }], []), [])
})
