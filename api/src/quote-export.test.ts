import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { MAX_QUOTE_EXPORT_RECORDS, parseQuoteExportBody, quoteCanExport } from './quote-export.js'

test('export body rejects empty and oversized selections', () => {
  assert.deepEqual(parseQuoteExportBody({ recordIds: [' a ', 'a', 'b'] }), ['a', 'b'])
  assert.throws(() => parseQuoteExportBody({ recordIds: [] }), /quote_export_empty/)
  assert.throws(() => parseQuoteExportBody({}), /quote_export_empty/)
  assert.throws(
    () => parseQuoteExportBody({ recordIds: Array.from({ length: MAX_QUOTE_EXPORT_RECORDS + 1 }, (_, index) => `id-${index}`) }),
    /quote_export_too_many/,
  )
})

test('sales, quoter and super admin can export quotes', () => {
  assert.equal(quoteCanExport({ userId: 'u1', unionId: 'on-sales', isSuperAdmin: false, hasSalesRole: true, hasQuoterRole: false }), true)
  assert.equal(quoteCanExport({ userId: 'u2', unionId: 'on-quoter', isSuperAdmin: false, hasSalesRole: false, hasQuoterRole: true }), true)
  assert.equal(quoteCanExport({ userId: 'u3', unionId: 'on-admin', isSuperAdmin: true, hasSalesRole: false, hasQuoterRole: false }), true)
  assert.equal(quoteCanExport({ userId: 'u4', unionId: 'on-boss', isSuperAdmin: false, hasSalesRole: false, hasQuoterRole: false }), false)
})

test('quote export route is registered before parameterized quote routes', () => {
  const app = fs.readFileSync(new URL('./app.ts', import.meta.url), 'utf8')
  assert.ok(app.indexOf('await registerQuoteExportRoute') < app.indexOf('await registerQuoteRoutes'))
  const source = fs.readFileSync(new URL('./quote-export.ts', import.meta.url), 'utf8')
  assert.match(source, /app\.post\('\/api\/quotes\/export'/)
  assert.match(source, /quoteBelongsToScope/)
  assert.match(source, /quote_export_record_forbidden/)
  assert.match(source, /readLocalQuoteAsset/)
  assert.match(source, /downloadCachedFeishuMedia/)
  assert.match(source, /'quote\.export', 'quote'/)
  assert.match(source, /filename\*=UTF-8''/)
  assert.doesNotMatch(source, /persistContractExportFile|发单模板/)
})
