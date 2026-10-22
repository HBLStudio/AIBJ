import assert from 'node:assert/strict'
import test from 'node:test'
import { purchaserPayload, purchaserValue, supplierText } from './purchaser-reconcile-model.js'

test('accepts formula users and blank formulas; rejects ambiguous or wrong identities', () => {
  assert.equal(purchaserValue({ users: [{ id: 'on_a', name: '甲' }] }).unionId, 'on_a')
  assert.deepEqual(purchaserValue({ value: [] }).people, [])
  assert.throws(() => purchaserValue([{ id: 'on_a' }, { id: 'on_b' }]), /multiple/)
  assert.throws(() => purchaserValue([{ id: 'ou_a' }]), /union_id/)
  assert.throws(() => purchaserValue('甲'), /invalid/)
})

test('patches only purchaser while preserving workflow, amounts and local pending fields', () => {
  const original = { source: { local: true }, fields: { 工费: 123, 合同状态: '已下发', 本地备注: '待同步', 采购员: [] } }
  const people = [{ id: 'on_a', id_type: 'union_id' }]
  assert.deepEqual(purchaserPayload(original, people), { ...original, fields: { ...original.fields, 采购员: people } })
  assert.deepEqual(purchaserPayload({ fields: null }, []), { fields: { 采购员: [] } })
  assert.equal(supplierText({ value: [{ text: ' 供应商 ' }] }), '供应商')
})
