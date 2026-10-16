import assert from 'node:assert/strict'
import test from 'node:test'
import { operationRecordStatusChange, operationRecordStatusLabel } from './operationRecordLabels'

test('operation records show Chinese status labels instead of internal keys', () => {
  assert.equal(operationRecordStatusLabel('business_confirmation'), '业务确认')
  assert.equal(operationRecordStatusLabel('quote_review'), '报价审核')
  assert.equal(operationRecordStatusLabel('approved'), '审核通过')
  assert.equal(operationRecordStatusLabel('returned'), '退回业务')
})

test('operation records keep already translated or unknown statuses', () => {
  assert.equal(operationRecordStatusLabel('业务确认'), '业务确认')
  assert.equal(operationRecordStatusLabel('报价处理'), '报价处理')
  assert.equal(operationRecordStatusLabel(null), null)
  assert.equal(operationRecordStatusLabel(undefined), null)
})

test('operation records hide unchanged status so it is not shown as a role', () => {
  assert.equal(operationRecordStatusChange('审核通过', '审核通过'), null)
  assert.equal(operationRecordStatusChange('approved', 'approved'), null)
  assert.equal(operationRecordStatusChange(null, '审核通过'), null)
  assert.deepEqual(operationRecordStatusChange('老板审核', '审核通过'), { beforeStatus: '老板审核', afterStatus: '审核通过' })
  assert.deepEqual(operationRecordStatusChange('quote_review', 'approved'), { beforeStatus: '报价审核', afterStatus: '审核通过' })
})
