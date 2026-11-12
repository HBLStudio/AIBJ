import assert from 'node:assert/strict'
import test from 'node:test'
import { assertProductionFinalCadReadonly, productionFinalCadActive, productionFinalCadReadPayload, productionFinalFromCadSql, syncProductionFinalCad } from './production-final-cad.js'

test('CAD sources preserve complete original references and explicitly empty or damaged sources never fall back', () => {
  const cad = [{ asset_id: 'original', file_token: 'remote', name: 'CAD.png', content_type: 'image/png', width: 2800 }]
  for (const source of [cad, [], null, 'damaged']) {
    const payload = { cadImages: source, fields: { CAD图: cad }, finalConfirmationImages: [{ asset_id: 'wrong' }] }
    const before = structuredClone(payload)
    const read = productionFinalCadReadPayload(payload, true)
    assert.deepEqual(read.finalConfirmationImages, Array.isArray(source) ? source : [])
    assert.deepEqual(payload, before)
    syncProductionFinalCad(payload, true)
    assert.deepEqual(payload.finalConfirmationImages, Array.isArray(source) ? source : [])
  }
  assert.deepEqual(productionFinalCadReadPayload({ fields: { CAD图: cad } }, true).finalConfirmationImages, cad)
})

test('ordinary orders preserve their independent images; design identity and synchronized same-owner records activate CAD use', () => {
  const payload = { finalConfirmationImages: [{ asset_id: 'ordinary' }] }
  assert.deepEqual(productionFinalCadReadPayload(payload, false), payload)
  assert.equal(productionFinalCadActive({ final_confirmation_from_cad: true }, payload), true)
  assert.equal(productionFinalCadActive({}, payload), false)
  assert.equal(productionFinalCadActive({ salesperson_union_id: 'one', handler_union_id: 'one' }, { designSourceSync: true }), true)
  const sql = productionFinalFromCadSql()
  assert.match(sql, /design_sales.feishu_union_id = po.salesperson_union_id/)
  assert.match(sql, /design_sales.is_active = true/)
  assert.match(sql, /design_role.is_active = true/)
  assert.doesNotMatch(sql, /created_by|actor|name\s*=/)
})

test('CAD final images reject upload, removal and replacement mode while permitting edits to CAD and historical text', () => {
  for (const input of [{ uploadedFiles: [{ slot: 'finalConfirmationImages' }] },
    { uploadedFiles: [], removeAttachments: [{ slot: 'finalConfirmationImages' }] },
    { uploadedFiles: [], attachmentModes: { finalConfirmationImages: 'replace' } }]) {
    assert.throws(() => assertProductionFinalCadReadonly(true, input), /production_order_final_confirmation_from_cad_readonly/)
    assert.doesNotThrow(() => assertProductionFinalCadReadonly(false, input))
  }
  assert.doesNotThrow(() => assertProductionFinalCadReadonly(true, { uploadedFiles: [{ slot: 'cadImages' }] }))
})
