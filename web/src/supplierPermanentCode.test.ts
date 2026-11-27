import assert from 'node:assert/strict'
import test from 'node:test'
import { dataWorkspaceCellKind } from './dataWorkspaceRecords'
import { isReferenceWritableField, orderedReferenceColumns } from '../../shared/reference-data-fields'
import { isDataWorkspaceFillable } from './dataWorkspaceFill'

const category = '供应商花名册'
test('supplier permanent code is first and read-only for edit, create and fill', () => {
  assert.equal(orderedReferenceColumns(category, [])[0], '供应商唯一编号')
  for (const mode of ['create', 'update'] as const) {
    assert.equal(isReferenceWritableField('供应商唯一编号', category, mode), false)
    assert.equal(dataWorkspaceCellKind(category, '供应商唯一编号', '序号', mode), 'readonly')
    assert.equal(dataWorkspaceCellKind(category, '供应商名称', '序号', mode), 'text')
  }
  const row = { id: 'one', businessId: '1', feishuRecordId: null, sourceVersion: 1, syncStatus: 'synced', values: { 供应商唯一编号: 'SUP-00001' }, images: [] }
  assert.equal(isDataWorkspaceFillable(row, category, '供应商唯一编号', '序号'), false)
})
