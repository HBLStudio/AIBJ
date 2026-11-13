import assert from 'node:assert/strict'
import test from 'node:test'
import type { QuoteScope } from './quote-access.js'
import { canCreateQuote, quoteBelongsToScope, quoteCanCopy, quoteCanDelete, quoteCanEditImages, quoteCanEditMaterialStyle, quoteCanSelectKGoldPlainChain, quoteCanSync, quoteCanWrite, quoteScopeCondition } from './quote-access.js'
import { getPricingPermissions } from './quote-pricing-policy.js'
import { quoteCanExport } from './quote-export.js'
import { quoteScopeChanged } from './quote-sse.js'
import { TEST_RECORD_OWNER_FIELD, TEST_RECORD_OWNER_UNION_ID } from '../../shared/test-records.js'

const base = { userId: 'viewer', unionId: 'on_viewer', isSuperAdmin: false, hasSalesRole: false, hasQuoterRole: false }
const reader = { ...base, hasWorkspaceReader: true } as QuoteScope
const editor = { ...base, hasWorkspaceEditor: true } as QuoteScope
const other = { id: 'quote-other', owner_id: 'other', status: 'approved', payload: { fields: { 业务员: [{ id: 'on_other' }], 报价员: [{ id: 'on_other' }] } } }
const pool = { query: async (sql: string) => ({ rows: sql.includes('FROM production_orders') ? [{}] : [] }) } as never

test('workspace readers and editors see all quotes in SQL and direct reads and can export', async () => {
  for (const scope of [reader, editor]) {
    const condition = quoteScopeCondition(scope, () => { throw new Error('no owner filter expected') })
    assert.notEqual(condition, 'false')
    assert.doesNotMatch(condition ?? '', /q\.owner_id|quote_quoter_access/)
    assert.equal(await quoteBelongsToScope(pool, scope, other), true)
    assert.equal(quoteCanExport(scope), true)
  }
  assert.equal(await quoteBelongsToScope(pool, base, other), false)
})

test('workspace editor saves other peoples existing quotes across every stage including ordered quotes', async () => {
  for (const status of ['business_confirmation', 'returned', 'quote_review', 'approved']) {
    assert.equal(await quoteCanWrite(pool, editor, { ...other, status }), true, status)
    assert.equal(await quoteCanWrite(pool, reader, { ...other, status }), false, status)
    assert.equal((quoteCanEditImages as (...args: unknown[]) => boolean)({ status }, editor), true, status)
  }
  assert.equal(quoteCanEditMaterialStyle(editor), true)
  assert.equal(quoteCanSelectKGoldPlainChain(editor), true)
})

test('workspace roles never grant creation copy deletion sync or global silver price management', () => {
  for (const scope of [reader, editor]) {
    assert.equal(canCreateQuote(scope), false)
    assert.equal(quoteCanCopy(scope, other), false)
    assert.equal(quoteCanDelete(scope, { ...other, status: 'returned' }), false)
    assert.equal(quoteCanSync(scope), false)
    assert.equal(getPricingPermissions(scope, true).canManageSilverPrice, false)
  }
})

test('editor can maintain all quote pricing inputs while reader cannot write', () => {
  assert.deepEqual(getPricingPermissions(editor, true), {
    canEdit: true, canEditLinks: true, canEditGoldPrice: true, canEditSilverPrice: true, showLinks: true, canManageSilverPrice: false,
  })
  assert.equal(getPricingPermissions(editor, false).canEdit, false)
  assert.equal(getPricingPermissions(reader, true).canEdit, false)
})

test('reader visibility never broadens ordinary sales or quoter writes and existing own permissions survive', async () => {
  for (const role of ['hasSalesRole', 'hasQuoterRole']) {
    const scope = { ...reader, [role]: true }
    assert.equal(await quoteBelongsToScope(pool, scope, other), true)
    assert.equal(await quoteCanWrite(pool, scope, { ...other, status: 'returned' }), false)
    assert.equal(quoteCanCopy(scope, other), false)
    assert.equal(quoteCanDelete(scope, { ...other, status: 'returned' }), false)
  }
  assert.equal(await quoteCanWrite(pool, { ...reader, hasSalesRole: true }, { ...other, owner_id: 'viewer', status: 'returned' }), true)
})

test('revoking either workspace role changes the live quote permission fingerprint', () => {
  assert.equal(quoteScopeChanged(reader, base), true)
  assert.equal(quoteScopeChanged(editor, base), true)
  assert.equal(quoteScopeChanged(editor, reader), true)
})

test('workspace-wide access retains the test-record partition for both readers and editors', async () => {
  const isolated = { ...other, payload: { [TEST_RECORD_OWNER_FIELD]: TEST_RECORD_OWNER_UNION_ID, fields: {} } }
  for (const scope of [reader, editor]) {
    assert.match(quoteScopeCondition(scope, () => '$1') ?? '', /testRecordOwnerUnionId/)
    assert.equal(await quoteBelongsToScope(pool, scope, isolated), false)
    assert.equal(await quoteCanWrite(pool, scope, isolated), false)
    assert.equal(await quoteBelongsToScope(pool, { ...scope, unionId: TEST_RECORD_OWNER_UNION_ID }, isolated), true)
  }
})
