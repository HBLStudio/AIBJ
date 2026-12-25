import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { laborRelatedQuoteId, payloadFieldText } from './new-quote-workspaces.js'

test('uses only the explicit labor related quote field', () => {
  assert.equal(laborRelatedQuoteId({ 报价单ID: 'recv-own-record' }), null)
  assert.equal(laborRelatedQuoteId({ 关联报价ID: 'recv-related-quote' }), 'recv-related-quote')
})

test('unwraps Feishu text arrays for SKU display', () => {
  assert.equal(payloadFieldText([{ text: 'GZR1127-14K-50-2.5U', type: 'text' }]), 'GZR1127-14K-50-2.5U')
  assert.equal(payloadFieldText('[{"text":"GZB456-S-8.5+2","type":"text"}]'), 'GZB456-S-8.5+2')
})

test('unwraps Feishu number and formula arrays for quantity display', () => {
  assert.equal(payloadFieldText([15]), '15')
  assert.equal(payloadFieldText('[15]'), '15')
  assert.equal(payloadFieldText([{ text: '30', type: 'text' }]), '30')
})

test('labor fee operation records reuse quote status labels and hide merged save archives', () => {
  const source = laborWorkspaceSource()
  assert.match(source, /mapOperationRecords/)
  assert.match(source, /MERGED_SAVE_ACTIONS/)
  assert.doesNotMatch(source, /beforeStatus: typeof item\.before_value\?\.status === 'string' \? item\.before_value\.status : null/)
  assert.doesNotMatch(source, /item\.action\.replace\(\/\^\(quote\|labor\)\\\.\/, ''\)/)
})

test('labor image proxy serves cached feishu media instead of downloading on every tab switch', () => {
  const source = laborWorkspaceSource()
  assert.match(source, /downloadCachedFeishuMedia/)
  assert.match(source, /FEISHU_MEDIA_CACHE_CONTROL/)
  assert.doesNotMatch(source, /downloadQuoteImage\(/)
})

test('labor detail save does not write quote calculation result as 确认工费', () => {
  const source = laborWorkspaceSource()
  assert.doesNotMatch(source, /UPDATE labor_fee_confirmations SET final_amount = \$2 WHERE id = \$1/)
  assert.doesNotMatch(source, /related\.final_amount !== null && detail\.finalAmount === null/)
})

test('labor field save locks production_quotes payload without a quotes version column', () => {
  const source = laborWorkspaceSource()
  assert.match(source, /SELECT pq\.payload,\s+\(\$\{laborListStatusSql\}\) AS labor_status/)
  assert.match(source, /FOR UPDATE OF pq, l/)
  assert.doesNotMatch(source, /SELECT payload, version FROM production_quotes/)
  assert.match(source, /error: 'labor_save_failed', requestId: request\.id/)
})

test('legacy labor edit override is guarded again after locking the record', () => {
  const source = laborWorkspaceSource()
  assert.match(source, /legacyLaborId: row\.legacy_labor_id/)
  assert.match(source, /legacyLaborId: lockedRow\.legacy_labor_id/)
  assert.equal((source.match(/laborFieldsSaveAllowed\(roles/g) ?? []).length, 2)
  assert.match(source, /laborEditAllowed\(roles/)
})

test('labor field, detail and operation-record queries archive saves for Feishu 保存记录', () => {
  const source = laborWorkspaceSource()
  assert.match(source, /insertLaborSaveRecord/)
  assert.match(source, /action: 'labor\.fields\.save'/)
  assert.match(source, /action: 'labor\.detail\.save'/)
  assert.match(source, /jsonbParam\(rows\)/)
  assert.doesNotMatch(source, /\[row\.id, version, rows, session\.userId\]/)
  assert.match(source, /FROM labor_save_records s/)
})

test('涨价工费 saves 修改供应商, skips Feishu updates until a record id exists, and creates via increaseLaborFee', () => {
  const source = laborWorkspaceSource()
  assert.match(source, /if \(row\.labor_type === '涨价工费'\) delete feishuFields\.供应商/)
  assert.match(source, /supplier_name = COALESCE\(\$5, supplier_name\)/)
  assert.match(source, /if \(row\.feishu_record_id && Object\.keys\(feishuUpdateFields\)\.length\)/)
  assert.match(source, /if \(action === 'increase_labor'\)/)
  assert.match(source, /increaseLaborFee/)
})

test('labor field save uses the Feishu PUT whitelist and stable outbox keys', () => {
  const source = laborWorkspaceSource()
  assert.match(source, /insertLaborFeishuUpdate/)
  assert.match(source, /splitLaborSaveFields/)
  assert.doesNotMatch(source, /fields: \{ 半成品重量: nextWeight \}/)
  assert.doesNotMatch(source, /shouldSyncWeight/)
  assert.doesNotMatch(source, /Date\.now\(\)/)
  assert.doesNotMatch(source, /app\.get<\{ Params: \{ recordId: string \} \}>\('\/api\/labor-fee-confirmations\/:recordId\/comments'/)
  assert.doesNotMatch(source, /app\.post<\{ Params: \{ recordId: string \} \}>\('\/api\/labor-fee-confirmations\/:recordId\/comments'/)
})

test('keeps plain text and empty values', () => {
  assert.equal(payloadFieldText('SKU-1'), 'SKU-1')
  assert.equal(payloadFieldText('  '), null)
  assert.equal(payloadFieldText(null), null)
  assert.equal(payloadFieldText(undefined), null)
  assert.equal(payloadFieldText('not-json['), 'not-json[')
})

function laborWorkspaceSource() {
  return ['new-quote-workspaces.ts', 'labor-field-save.ts', 'labor-detail-save.ts', 'labor-detail-target.ts', 'labor-workspace-read-routes.ts', 'labor-workspace-action-routes.ts'].map((name) => fs.readFileSync(new URL(name, import.meta.url), 'utf8')).join('\n')
}
