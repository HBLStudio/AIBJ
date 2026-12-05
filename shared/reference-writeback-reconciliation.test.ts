import assert from 'node:assert/strict'
import test from 'node:test'
import {
  alignedReferenceWriteJobOutboxIds,
  verifiedReferenceWriteMatchesRemote,
  verifiedReferenceWriteTableId,
} from './reference-writeback-reconciliation.js'

const local = {
  category: '石头表',
  businessId: 'ST-13542',
  feishuRecordId: 'reczz28e9qnvCBCQ',
  fields: {
    石头ID: 'ST-13542',
    规格: '5*8',
    '单价(CNY)': 4.5,
    自动编号: 13542,
  },
}

test('accepts an existing Feishu record whose writable fields match and ignores generated auto number', () => {
  assert.equal(verifiedReferenceWriteMatchesRemote({
    ...local,
    remote: {
      recordId: 'reczz28e9qnvCBCQ',
      fields: {
        石头ID: 'ST-13542',
        规格: '5*8',
        '单价(CNY)': 4.5,
        自动编号: '13546',
      },
      fieldTypes: { 石头ID: 'text', 规格: 'text', '单价(CNY)': 'number', 自动编号: 'auto_number' },
    },
  }), true)
})

test('rejects a remote record whose id is different from the saved Feishu record id', () => {
  assert.equal(verifiedReferenceWriteMatchesRemote({
    ...local,
    remote: {
      recordId: 'rec-another-record',
      fields: { 石头ID: 'ST-13542', 规格: '5*8', '单价(CNY)': 4.5 },
      fieldTypes: { 石头ID: 'text', 规格: 'text', '单价(CNY)': 'number' },
    },
  }), false)
})

test('rejects an existing record when any locally writable field differs', () => {
  assert.equal(verifiedReferenceWriteMatchesRemote({
    ...local,
    remote: {
      recordId: 'reczz28e9qnvCBCQ',
      fields: { 石头ID: 'ST-13542', 规格: '5*8', '单价(CNY)': 4.6 },
      fieldTypes: { 石头ID: 'text', 规格: 'text', '单价(CNY)': 'number' },
    },
  }), false)
})

test('rejects an existing record when a locally saved derived dimension differs', () => {
  assert.equal(verifiedReferenceWriteMatchesRemote({
    ...local,
    fields: { ...local.fields, 石头规格长: 5 },
    remote: {
      recordId: 'reczz28e9qnvCBCQ',
      fields: { 石头ID: 'ST-13542', 规格: '5*8', 石头规格长: 6, '单价(CNY)': 4.5 },
      fieldTypes: { 石头ID: 'text', 规格: 'text', 石头规格长: 'number', '单价(CNY)': 'number' },
    },
  }), false)
})

test('rejects a remote business id that differs from the local reference business id', () => {
  assert.equal(verifiedReferenceWriteMatchesRemote({
    ...local,
    remote: {
      recordId: 'reczz28e9qnvCBCQ',
      fields: { 石头ID: 'ST-13543', 规格: '5*8', '单价(CNY)': 4.5 },
      fieldTypes: { 石头ID: 'text', 规格: 'text', '单价(CNY)': 'number' },
    },
  }), false)
})

test('resolves the configured reference table when the local payload has no saved table id', () => {
  assert.equal(verifiedReferenceWriteTableId(null, 'tblwgoWC5CUyFY2E'), 'tblwgoWC5CUyFY2E')
})

test('prefers the table id persisted with the local reference payload', () => {
  assert.equal(verifiedReferenceWriteTableId('tbl-payload', 'tbl-configured'), 'tbl-payload')
})

test('matches a local single-select value against the Base read-back array representation', () => {
  assert.equal(verifiedReferenceWriteMatchesRemote({
    ...local,
    fields: { ...local.fields, 颜色: ['浅鹅黄'] },
    remote: {
      recordId: 'reczz28e9qnvCBCQ',
      fields: { 石头ID: 'ST-13542', 规格: '5*8', '单价(CNY)': 4.5, 颜色: ['浅鹅黄'] },
      fieldTypes: { 石头ID: 'text', 规格: 'text', '单价(CNY)': 'number', 颜色: 'select' },
    },
  }), true)
})

test('rejects a single-select read-back value that differs from the saved reference', () => {
  assert.equal(verifiedReferenceWriteMatchesRemote({
    ...local,
    fields: { ...local.fields, 颜色: ['浅鹅黄'] },
    remote: {
      recordId: 'reczz28e9qnvCBCQ',
      fields: { 石头ID: 'ST-13542', 规格: '5*8', '单价(CNY)': 4.5, 颜色: ['白色'] },
      fieldTypes: { 石头ID: 'text', 规格: 'text', '单价(CNY)': 'number', 颜色: 'select' },
    },
  }), false)
})

test('preserves each job-to-outbox pair after rows are returned in sorted job order', () => {
  assert.deepEqual(alignedReferenceWriteJobOutboxIds([
    { jobId: 'job-b', outboxId: 'outbox-b' },
    { jobId: 'job-a', outboxId: 'outbox-a' },
  ]), {
    jobIds: ['job-b', 'job-a'],
    outboxIds: ['outbox-b', 'outbox-a'],
  })
})
