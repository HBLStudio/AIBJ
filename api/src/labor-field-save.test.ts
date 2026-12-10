import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizeLaborLinksField, normalizeLaborSkuField } from './labor-field-save.js'
import { isDirectDesignDevLaborSkuEditableEntry } from './labor-local-delete-policy.js'
import { splitLaborSaveFields } from './labor-money.js'

test('normalizeLaborLinksField accepts valid http/https links and empty values while rejecting unsafe schemes', () => {
  assert.equal(normalizeLaborLinksField(null), '')
  assert.equal(normalizeLaborLinksField('   '), '')
  assert.equal(normalizeLaborLinksField('example.com/sku'), 'https://example.com/sku')
  assert.equal(
    normalizeLaborLinksField(JSON.stringify(['https://a.example/1', 'b.example/2'])),
    JSON.stringify(['https://a.example/1', 'https://b.example/2']),
  )
  assert.throws(() => normalizeLaborLinksField('javascript:alert(1)'), /quote_links_invalid/)
  assert.throws(() => normalizeLaborLinksField('javascript:123'), /quote_links_invalid/)
  assert.throws(() => normalizeLaborLinksField(JSON.stringify(['https://a.example', 'data:text/html,x'])), /quote_links_invalid/)
  assert.throws(() => normalizeLaborLinksField(JSON.stringify(['example.com', 'https://example.com'])), /quote_links_duplicate/)
})

test('normalizeLaborSkuField trims valid SKUs and rejects empty or oversized values', () => {
  assert.equal(normalizeLaborSkuField('  STKR31-P-9  '), 'STKR31-P-9')
  assert.equal(normalizeLaborSkuField(12345), '12345')
  assert.throws(() => normalizeLaborSkuField(null), /labor_sku_required/)
  assert.throws(() => normalizeLaborSkuField(''), /labor_sku_required/)
  assert.throws(() => normalizeLaborSkuField('   \t\n '), /labor_sku_required/)
  assert.throws(() => normalizeLaborSkuField('A'.repeat(201)), /labor_sku_invalid/)
  assert.equal(normalizeLaborSkuField('A'.repeat(200)), 'A'.repeat(200))
})

test('splitLaborSaveFields keeps SKU strictly local and excludes Feishu writeback', () => {
  const split = splitLaborSaveFields({ SKU: 'STKR-NEW', 克重: '2.3' })
  assert.deepEqual(split.feishuFields, {})
  assert.deepEqual(split.localPayloadFields, { SKU: 'STKR-NEW', 克重: '2.3' })
  assert.deepEqual(split.localConfirmationFields, {})
})

test('isDirectDesignDevLaborSkuEditableEntry matches direct and API design-dev entries only', () => {
  const base = {
    production_source_origin: 'local_labor_entry',
    fields: { 建单身份: 'design_dev', 设计开发上传: true, SKU: 'OLD-1' },
    feishu_record_id: null,
    legacy_labor_id: null,
    production_record_id: null,
    labor_type: '原始工费',
  }
  assert.equal(isDirectDesignDevLaborSkuEditableEntry(base), true)
  assert.equal(isDirectDesignDevLaborSkuEditableEntry({ ...base, labor_type: '更新工费' }), true)
  assert.equal(isDirectDesignDevLaborSkuEditableEntry({ ...base, labor_type: '涨价工费' }), false)
  assert.equal(isDirectDesignDevLaborSkuEditableEntry({ ...base, production_source_origin: 'local_production_order' }), false)
  assert.equal(isDirectDesignDevLaborSkuEditableEntry({ ...base, production_record_id: 'po-1' }), false)
  assert.equal(isDirectDesignDevLaborSkuEditableEntry({ ...base, feishu_record_id: 'rec-1' }), false)
  assert.equal(isDirectDesignDevLaborSkuEditableEntry({ ...base, legacy_labor_id: 'legacy-1' }), false)
  assert.equal(isDirectDesignDevLaborSkuEditableEntry({ ...base, fields: { 建单身份: 'quoter', SKU: 'Q-1' } }), false)
})
