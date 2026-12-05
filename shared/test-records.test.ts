import assert from 'node:assert/strict'
import test from 'node:test'
import { canViewTestRecords, isTestRecord, TEST_RECORD_OWNER_UNION_ID } from './test-records.js'

test('database-attested regular creations override role-derived testing but never a persisted test mark', () => {
  const payload = { trustedRegularCreation: { app: 'jewelry-ai', contractVersion: 'project-owner-v1', creationId: 'c' },
    fields: { 业务员: [{ id: TEST_RECORD_OWNER_UNION_ID, id_type: 'union_id' }] } }
  assert.equal(isTestRecord({ payload, primary_quoter_union_id: TEST_RECORD_OWNER_UNION_ID }), false)
  assert.equal(isTestRecord({ payload: { ...payload, testRecordOwnerUnionId: TEST_RECORD_OWNER_UNION_ID } }), true)
  assert.equal(isTestRecord({ payload: { ...payload, trustedRegularCreation: { app: 'other' } } }), true)
})

test('test records are private to the exact verified account', () => {
  assert.equal(canViewTestRecords(TEST_RECORD_OWNER_UNION_ID), true)
  for (const value of [null, undefined, '', 'on_other', '黄彬琳', ` ${TEST_RECORD_OWNER_UNION_ID}`]) {
    assert.equal(canViewTestRecords(value), false)
  }
})

test('all assigned business roles identify test records without treating importers as owners', () => {
  const person = [{ id: TEST_RECORD_OWNER_UNION_ID, id_type: 'union_id', name: '任意显示名称' }]
  for (const field of ['业务员', '跟单员', '报价员', '备份报价员', '采购员', '设计师', '负责人']) {
    assert.equal(isTestRecord({ payload: { fields: { [field]: person } } }), true, field)
  }
  for (const field of ['salesperson_union_id', 'handler_union_id', 'primary_quoter_union_id', 'backup_quoter_union_id', 'effective_quoter_union_id', 'purchaser_union_id']) {
    assert.equal(isTestRecord({ [field]: TEST_RECORD_OWNER_UNION_ID }), true, field)
  }
  for (const field of ['salespersonUnionId', 'handlerId', 'quoterUnionId', 'purchaserUnionId']) {
    assert.equal(isTestRecord({ payload: { [field]: TEST_RECORD_OWNER_UNION_ID } }), true, field)
  }
  assert.equal(isTestRecord({ created_by: TEST_RECORD_OWNER_UNION_ID, owner_id: TEST_RECORD_OWNER_UNION_ID,
    payload: { importer: TEST_RECORD_OWNER_UNION_ID, fields: { 审核人: person, 创建人: person } } }), false)
})

test('saved marks survive reassignment and person parsing rejects names, open identities and broken values', () => {
  assert.equal(isTestRecord({ payload: { testRecordOwnerUnionId: TEST_RECORD_OWNER_UNION_ID, fields: { 业务员: [] } } }), true)
  assert.equal(isTestRecord({ payload: { fields: { 业务员: JSON.stringify({ users: [{ union_id: TEST_RECORD_OWNER_UNION_ID }] }) } } }), true)
  assert.equal(isTestRecord({ payload: { fields: { 业务员: [{ id: 'on_other' }, { union_id: TEST_RECORD_OWNER_UNION_ID }] } } }), true)
  assert.equal(isTestRecord({ payload: { fields: { 业务员: [{ id: ` ${TEST_RECORD_OWNER_UNION_ID} ` }] } } }), true)
  for (const value of [null, '', 0, '0', '黄彬琳', '{broken', { name: '黄彬琳' },
    [{ id: TEST_RECORD_OWNER_UNION_ID, id_type: 'open_id' }], [{ id: 'ou_other', name: '黄彬琳' }]]) {
    assert.equal(isTestRecord({ payload: { fields: { 业务员: value } } }), false)
  }
})
