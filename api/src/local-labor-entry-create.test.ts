import assert from 'node:assert/strict'
import test from 'node:test'
import { localLaborHandlerField } from './local-labor-entry-create.js'

test('design-development entries assign the responsible owner as handler', () => {
  assert.deepEqual(localLaborHandlerField('design_dev', { unionId: 'owner-union', name: '设计开发负责人' }), [
    { id: 'owner-union', id_type: 'union_id', name: '设计开发负责人' },
  ])
})

test('quoter entries do not inherit the design-development handler rule', () => {
  assert.deepEqual(localLaborHandlerField('quoter', { unionId: 'owner-union', name: '设计开发负责人' }), [])
})
