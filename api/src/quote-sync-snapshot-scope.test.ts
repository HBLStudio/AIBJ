import assert from 'node:assert/strict'
import test from 'node:test'
import { TEST_RECORD_OWNER_UNION_ID as owner } from '../../shared/test-records.js'
import { assertQuoteSyncSnapshotRange } from './quote-test-record-scope.js'

for (const role of ['业务员', '跟单员', '报价员', '备份报价员', '采购员', '设计开发', '设计师', '负责人']) {
  test(`old plain snapshot ${role} keeps test ownership without the newer saved scope`, () => {
    const snapshot = { 材质: 'S925', 倒模重量: 2, [role]: [{ id: owner, id_type: 'union_id' }] }
    assert.throws(() => assertQuoteSyncSnapshotRange(snapshot, undefined), /sync_record_scope_mismatch/)
    assert.throws(() => assertQuoteSyncSnapshotRange({ ...snapshot, testRecordSourceScope: 'regular' }, 'regular'), /sync_record_scope_mismatch/)
    assert.doesNotThrow(() => assertQuoteSyncSnapshotRange(snapshot, 'test'))
  })
}

test('old saved owner marks at the snapshot root remain test even when no current person is saved', () => {
  const snapshot = { 倒模重量: 2, testRecordOwnerUnionId: owner }
  assert.throws(() => assertQuoteSyncSnapshotRange(snapshot, 'regular'), /sync_record_scope_mismatch/)
  assert.doesNotThrow(() => assertQuoteSyncSnapshotRange(snapshot, 'test'))
})

test('snapshot scope keeps existing record, payload and serialized-person compatibility', () => {
  for (const snapshot of [
    { purchaser_union_id: owner },
    { payload: { fields: { 报价员: [{ union_id: owner }] } } },
    { fields: { 采购员: [{ union_id: owner }] } },
    { 采购员: JSON.stringify([{ id: owner }]) },
    { 采购员: { users: [{ union_id: owner }] } },
  ]) {
    assert.throws(() => assertQuoteSyncSnapshotRange(snapshot, undefined), /sync_record_scope_mismatch/)
  }
})

test('regular old snapshots keep empty, unrelated and display-name-only compatibility', () => {
  for (const snapshot of [
    undefined, null, [], {}, { 倒模重量: 0 }, { 采购员: '黄彬琳' },
    { 采购员: [{ id: 'on_other', name: '黄彬琳' }] },
    { 采购员: [{ id: owner, id_type: 'open_id' }] },
    { testRecordOwnerUnionId: 'on_other' },
  ]) assert.doesNotThrow(() => assertQuoteSyncSnapshotRange(snapshot, 'regular'))
  assert.throws(() => assertQuoteSyncSnapshotRange({ testRecordSourceScope: 'test' }, 'regular'), /sync_record_scope_mismatch/)
  assert.throws(() => assertQuoteSyncSnapshotRange({ testRecordSourceScope: 'regular' }, 'test'), /sync_record_scope_mismatch/)
})
