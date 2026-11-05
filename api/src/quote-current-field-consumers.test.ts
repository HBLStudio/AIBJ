import assert from 'node:assert/strict'
import test from 'node:test'
import { mapLaborDetail } from './labor-workspace-map.js'
import { laborSpecFields } from './labor-quote-details.js'
import type { LaborQueryRow } from './labor-workspace-access.js'

test('linked labor reads current quote product fields, including explicit clearing', () => {
  for (const weight of ['23.5', '0', '']) {
    const detail = mapLaborDetail({ id: 'labor-id', fields: {} } as LaborQueryRow, {
      id: 'quote-id', payload: { fields: { 倒模重量: weight, 规格: '', 品质要求: '高品质', 识别结果: '{"倒模重量":"20","规格":"旧规格","品质要求":"普通品质"}' } },
      calculation_inputs: { inputs: { fields: { 倒模重量: '20' }, rows: [] } },
    } as Parameters<typeof mapLaborDetail>[1])
    assert.equal(detail.castingWeight, weight)
    assert.equal(detail.specification, '')
    assert.equal(detail.qualityRequirement, '高品质')
  }
  assert.equal(laborSpecFields({}, { fields: { 规格: '', 识别结果: '{"规格":"链长：7inch"}' } }).规格, '')
})
