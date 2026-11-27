import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { buildQuoteStatusWheres, parseQuoteColumnFilters, parseQuoteListViewQuery, syncRowsForScope } from './quotes.js'

test('accepts multiple validated list filters and ordered sort rules', () => {
  const view = parseQuoteListViewQuery({
    filterLogic: 'or',
    filterRules: JSON.stringify([
      { field: 'material', operator: 'contains', value: 'S925' },
      { field: 'style', operator: 'equals', value: '戒指' },
      { field: 'description', operator: 'contains', value: '锆石' },
      { field: 'submittedAt', operator: 'onOrAfter', value: '2026-08-01' },
    ]),
    sortRules: JSON.stringify([
      { field: 'status', direction: 'asc' },
      { field: 'submittedAt', direction: 'desc' },
    ]),
  })

  assert.deepEqual(view, {
    filterLogic: 'OR',
    filterRules: [
      { field: 'material', operator: 'contains', value: 'S925' },
      { field: 'style', operator: 'equals', value: '戒指' },
      { field: 'description', operator: 'contains', value: '锆石' },
      { field: 'submittedAt', operator: 'onOrAfter', value: '2026-08-01' },
    ],
    sortRules: [
      { field: 'status', direction: 'asc' },
      { field: 'submittedAt', direction: 'desc' },
    ],
  })
})

test('rejects invalid list-view fields and incompatible operators', () => {
  assert.equal(parseQuoteListViewQuery({
    filterRules: JSON.stringify([{ field: 'unknown', operator: 'equals', value: 'x' }]),
    sortRules: '[]',
  }), null)
  assert.equal(parseQuoteListViewQuery({
    filterRules: JSON.stringify([{ field: 'customer', operator: 'before', value: '2026-08-01' }]),
    sortRules: '[]',
  }), null)
})

test('rejects malformed or oversized list-view filter input', () => {
  assert.deepEqual(parseQuoteListViewQuery({ filterRules: undefined, sortRules: undefined }), {
    filterLogic: 'AND',
    filterRules: [],
    sortRules: [],
  })
  assert.equal(parseQuoteListViewQuery({
    filterRules: JSON.stringify([{ field: 'customer', operator: 'contains', value: '' }]),
    sortRules: '[]',
  }), null)
  assert.equal(parseQuoteListViewQuery({
    filterRules: JSON.stringify([{ field: 'customer', operator: 'contains', value: 'x'.repeat(241) }]),
    sortRules: '[]',
  }), null)
  assert.equal(parseQuoteListViewQuery({
    filterRules: JSON.stringify([{ field: 'customer', operator: 'contains', value: 42 }]),
    sortRules: '[]',
  }), null)
  assert.equal(parseQuoteListViewQuery({
    filterRules: `[${'{} ,'.repeat(12)}{}]`,
    sortRules: '[]',
  }), null)
})

test('accepts ordered Excel-style quote column filters and rejects unknown fields', () => {
  assert.deepEqual(parseQuoteColumnFilters(JSON.stringify([
    { field: 'material', values: ['S925', '10K'] },
    { field: 'status', values: [], empty: 'not_empty' },
  ])), [
    { field: 'material', values: ['S925', '10K'] },
    { field: 'status', values: [], empty: 'not_empty' },
  ])
  assert.equal(parseQuoteColumnFilters(JSON.stringify([{ field: 'unknown', values: ['x'] }])), null)
  assert.deepEqual(parseQuoteColumnFilters(JSON.stringify([{ field: 'sku', values: ['GZR-1'] }])), [
    { field: 'sku', values: ['GZR-1'] },
  ])
  assert.deepEqual(parseQuoteColumnFilters(JSON.stringify([{ field: 'sku', values: [], empty: 'empty' }])), [
    { field: 'sku', values: [], empty: 'empty' },
  ])
  assert.deepEqual(parseQuoteColumnFilters(JSON.stringify([
    { field: 'metalPrice', values: ['16'] },
    { field: 'designFees', values: ['250'] },
    { field: 'purchaseCost', values: ['82'] },
  ])), [
    { field: 'metalPrice', values: ['16'] },
    { field: 'designFees', values: ['250'] },
    { field: 'purchaseCost', values: ['82'] },
  ])
})

test('validates numeric quote column filters', () => {
  assert.deepEqual(parseQuoteColumnFilters(JSON.stringify([
    { field: 'purchaseCost', values: ['100'], operator: 'greaterOrEqual' },
    { field: 'designFees', values: ['200', '300'], operator: 'between' },
  ])), [
    { field: 'purchaseCost', values: ['100'], operator: 'greaterOrEqual' },
    { field: 'designFees', values: ['200', '300'], operator: 'between' },
  ])
  assert.deepEqual(parseQuoteColumnFilters(JSON.stringify([{ field: 'purchaseCost', values: [], empty: 'empty' }])), [
    { field: 'purchaseCost', values: [], empty: 'empty' },
  ])
  assert.deepEqual(parseQuoteColumnFilters(JSON.stringify([{ field: 'purchaseCost', values: ['100', '100'], operator: 'between' }])), [
    { field: 'purchaseCost', values: ['100', '100'], operator: 'between' },
  ])
  assert.equal(parseQuoteColumnFilters(JSON.stringify([{ field: 'purchaseCost', values: ['100'], operator: 'after' }])), null)
  assert.equal(parseQuoteColumnFilters(JSON.stringify([{ field: 'purchaseCost', values: ['300', '200'], operator: 'between' }])), null)
  assert.equal(parseQuoteColumnFilters(JSON.stringify([{ field: 'purchaseCost', values: ['¥100'], operator: 'equals' }])), null)
})

test('validates image quote column filters as empty or not empty only', () => {
  assert.deepEqual(parseQuoteColumnFilters(JSON.stringify([{ field: 'image', values: [], empty: 'not_empty' }])), [
    { field: 'image', values: [], empty: 'not_empty' },
  ])
  assert.deepEqual(parseQuoteColumnFilters(JSON.stringify([{ field: 'image', values: [], empty: 'empty' }])), [
    { field: 'image', values: [], empty: 'empty' },
  ])
  assert.equal(parseQuoteColumnFilters(JSON.stringify([{ field: 'image', values: ['戒指'] }])), null)
  assert.equal(parseQuoteColumnFilters(JSON.stringify([{ field: 'image', values: ['1'], operator: 'equals' }])), null)
})

test('accepts total-weight presence filters', () => {
  assert.deepEqual(parseQuoteColumnFilters(JSON.stringify([
    { field: 'totalWeight', values: [], empty: 'empty' },
    { field: 'totalWeight', values: [], empty: 'not_empty' },
  ])), [
    { field: 'totalWeight', values: [], empty: 'empty' },
    { field: 'totalWeight', values: [], empty: 'not_empty' },
  ])
  assert.deepEqual(parseQuoteColumnFilters(JSON.stringify([
    { field: 'totalWeight', values: [], empty: 'empty' },
  ])), [{ field: 'totalWeight', values: [], empty: 'empty' }])
})

test('validates submitted time as a date column filter', () => {
  assert.deepEqual(parseQuoteColumnFilters(JSON.stringify([
    { field: 'submittedAt', values: ['2026-08-26'], operator: 'onOrAfter' },
  ])), [
    { field: 'submittedAt', values: ['2026-08-26'], operator: 'onOrAfter' },
  ])
  assert.deepEqual(parseQuoteColumnFilters(JSON.stringify([
    { field: 'reviewSubmittedAt', values: ['2026-08-26', '2026-08-27'], operator: 'between' },
  ])), [
    { field: 'reviewSubmittedAt', values: ['2026-08-26', '2026-08-27'], operator: 'between' },
  ])
  assert.equal(parseQuoteColumnFilters(JSON.stringify([{ field: 'submittedAt', values: ['2026/08/26'] }])), null)
  assert.equal(parseQuoteColumnFilters(JSON.stringify([{ field: 'submittedAt', values: ['2026-08-26', '2026-08-27'] }])), null)
  assert.deepEqual(parseQuoteColumnFilters(JSON.stringify([{ field: 'submittedAt', values: ['2026-08-26', '2026-08-27'], operator: 'between' }])), [{ field: 'submittedAt', values: ['2026-08-26', '2026-08-27'], operator: 'between' }])
  assert.deepEqual(parseQuoteColumnFilters(JSON.stringify([
    { field: 'salesperson', values: ['吕小丹'] },
    { field: 'approvedAt', values: ['2026-09-23', '2026-09-23'], operator: 'between' },
  ])), [
    { field: 'salesperson', values: ['吕小丹'] },
    { field: 'approvedAt', values: ['2026-09-23', '2026-09-23'], operator: 'between' },
  ])
  assert.equal(parseQuoteColumnFilters(JSON.stringify([{ field: 'submittedAt', values: ['2026-08-27', '2026-08-26'], operator: 'between' }])), null)
  assert.equal(parseQuoteColumnFilters(JSON.stringify([{ field: 'material', values: ['S925'], operator: 'after' }])), null)
})

test('rejects malformed or oversized quote column filters', () => {
  assert.deepEqual(parseQuoteColumnFilters(undefined), [])
  assert.equal(parseQuoteColumnFilters(JSON.stringify([{ field: 'material', values: [] }])), null)
  assert.equal(parseQuoteColumnFilters(JSON.stringify([{ field: 'material', values: ['x'.repeat(241)] }])), null)
  assert.equal(parseQuoteColumnFilters(JSON.stringify([{ field: 'material', values: Array.from({ length: 101 }, (_, index) => String(index)) }])), null)
  assert.deepEqual(parseQuoteColumnFilters(JSON.stringify([
    { field: 'material', values: ['S925'] },
    { field: 'material', values: ['10K'] },
  ])), [
    { field: 'material', values: ['S925'] },
    { field: 'material', values: ['10K'] },
  ])
})

test('accepts dual-select materialStyle filters with text operators and rejects invalid combinations', () => {
  assert.deepEqual(parseQuoteColumnFilters(JSON.stringify([
    { field: 'materialStyle', values: ['S925', '10K'], secondaryValues: ['戒指'] },
  ])), [
    { field: 'materialStyle', values: ['S925', '10K'], secondaryValues: ['戒指'] },
  ])
  assert.deepEqual(parseQuoteColumnFilters(JSON.stringify([
    { field: 'materialStyle', values: ['S925'], secondaryValues: ['戒指'], operator: 'contains' },
  ])), [
    { field: 'materialStyle', values: ['S925'], secondaryValues: ['戒指'], operator: 'contains' },
  ])
  assert.deepEqual(parseQuoteColumnFilters(JSON.stringify([
    { field: 'materialStyle', values: [], secondaryValues: ['戒指'], operator: 'notEquals' },
  ])), [
    { field: 'materialStyle', values: [], secondaryValues: ['戒指'], operator: 'notEquals' },
  ])
  assert.deepEqual(parseQuoteColumnFilters(JSON.stringify([
    { field: 'materialStyle', values: ['S925'] },
  ])), [
    { field: 'materialStyle', values: ['S925'] },
  ])
  assert.deepEqual(parseQuoteColumnFilters(JSON.stringify([
    { field: 'materialStyle', values: [], empty: 'not_empty' },
  ])), [
    { field: 'materialStyle', values: [], empty: 'not_empty' },
  ])
  assert.equal(parseQuoteColumnFilters(JSON.stringify([{ field: 'materialStyle', values: [] }])), null)
  assert.equal(parseQuoteColumnFilters(JSON.stringify([{ field: 'materialStyle', values: ['S925'], empty: 'empty' }])), null)
  assert.equal(parseQuoteColumnFilters(JSON.stringify([{ field: 'materialStyle', values: [], empty: 'empty', operator: 'equals' }])), null)
  assert.equal(parseQuoteColumnFilters(JSON.stringify([{ field: 'materialStyle', values: ['S925'], operator: 'between' }])), null)
  assert.equal(parseQuoteColumnFilters(JSON.stringify([{ field: 'status', values: ['业务确认'], secondaryValues: ['戒指'] }])), null)
})

test('keeps status-card summary independent of the selected status', () => {
  const values: string[] = []
  const wheres = buildQuoteStatusWheres(['q.deleted_at IS NULL', 'q.owner_id = $1'], 'quote_review', (value) => {
    values.push(value)
    return `$${values.length + 1}`
  })

  assert.equal(wheres.listWhere, 'q.deleted_at IS NULL AND q.owner_id = $1 AND q.status = $2')
  assert.equal(wheres.summaryWhere, 'q.deleted_at IS NULL AND q.owner_id = $1')
  assert.deepEqual(values, ['quote_review'])
})

test('only exposes business-visible rows in a sales sync preview', () => {
  const rows = [
    { id: 'chain', groupKey: '链条明细' },
    { id: 'casting', groupKey: '执模执边' },
    { id: 'pearl', groupKey: '珍珠费' },
  ]
  const salesRows = syncRowsForScope(rows, { hasSalesRole: true, hasQuoterRole: false, isSuperAdmin: false })
  assert.deepEqual(salesRows.map((row) => (row as { id: string }).id), ['chain', 'pearl'])
  assert.deepEqual(syncRowsForScope(rows, { hasSalesRole: false, hasQuoterRole: true, isSuperAdmin: false }), rows)
})

test('product updates lock the current quote before deriving a new version', async () => {
  const source = await readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), 'quotes.ts'), 'utf8')
  const routeStart = source.indexOf("app.patch<{ Params: { recordId: string }; Body: ProductDetailUpdate }>")
  const transactionStart = source.indexOf("await client.query('BEGIN')", routeStart)
  const lockStart = source.indexOf("SELECT status, payload, version FROM quotes WHERE id = $1 AND deleted_at IS NULL FOR UPDATE", transactionStart)
  const parseStart = source.indexOf('const payload = parseQuotePayload(locked.rows[0]!.payload)', lockStart)
  const versionStart = source.indexOf('const version = Number(locked.rows[0]!.version ?? 1) + 1', parseStart)
  assert.ok(routeStart >= 0)
  assert.ok(transactionStart > routeStart)
  assert.ok(lockStart > transactionStart)
  assert.ok(parseStart > lockStart)
  assert.ok(versionStart > parseStart)
  const pricingAt = source.indexOf('resolveQuotePricing(client, { ...lockedQuote, payload, version })', versionStart)
  assert.ok(pricingAt > versionStart)
  assert.doesNotMatch(source.slice(routeStart), /calculateQuoteCost\(/)
})

test('product weight updates precede pricing', async () => {
  const source = await readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), 'quotes.ts'), 'utf8')
  const routeStart = source.indexOf("app.patch<{ Params: { recordId: string }; Body: ProductDetailUpdate }>")
  const weightUpdateStart = source.indexOf('setQuoteCastingWeight(fields, updates.castingWeight)', routeStart)
  const pricingStart = source.indexOf('const pricing = await resolveQuotePricing', weightUpdateStart)
  assert.ok(routeStart >= 0)
  assert.ok(weightUpdateStart > routeStart)
  assert.ok(pricingStart > weightUpdateStart)
})

test('product updates notify the quote list after saving the latest calculation snapshot', async () => {
  const source = await readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), 'quotes.ts'), 'utf8')
  const routeStart = source.indexOf("app.patch<{ Params: { recordId: string }; Body: ProductDetailUpdate }>")
  const route = source.slice(routeStart)
  const enqueueAt = route.indexOf('await enqueueQuoteApprovedUpdatedNotification')
  const notifyAt = route.indexOf("await client.query('SELECT pg_notify($1, $2)'", enqueueAt)
  const commitAt = route.indexOf("await client.query('COMMIT')", notifyAt)
  assert.ok(routeStart >= 0)
  assert.ok(enqueueAt >= 0)
  assert.ok(notifyAt > enqueueAt)
  assert.ok(commitAt > notifyAt)
  assert.match(route.slice(notifyAt, commitAt), /aibj_quote_updated/)
  assert.match(route.slice(notifyAt, commitAt), /product_updated/)
})
