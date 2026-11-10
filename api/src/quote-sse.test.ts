import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import { loadQuoteSsePayload, quoteScopeChanged, toQuoteSsePayload } from './quote-sse.js'
import type { QuoteScope } from './quote-access.js'

const adminScope: QuoteScope = {
  userId: 'user-1',
  unionId: 'on_admin',
  isSuperAdmin: true,
  hasSalesRole: false,
  hasQuoterRole: false,
}

const salesScope: QuoteScope = {
  userId: 'user-other',
  unionId: 'on_other',
  isSuperAdmin: false,
  hasSalesRole: true,
  hasQuoterRole: false,
}

const quoteRow = {
  id: '11111111-1111-1111-1111-111111111111',
  owner_id: 'user-1',
  feishu_record_id: 'rec-1',
  status: 'business_confirmation',
  payload: { fields: { 客户名称: '甲', 款式: '戒指', 材质: 'S925', 产品描述: '描述', 识别状态: '识别成功' } },
  updated_at: new Date('2026-09-01T00:00:00.000Z'),
  created_at: new Date('2026-09-01T00:00:00.000Z'),
  final_amount: '1280',
  deleted_at: null as Date | string | null,
}

test('SSE payload attaches a list row after the quote stays in scope', () => {
  const payload = toQuoteSsePayload(
    { recordId: 'rec-1', localId: quoteRow.id, tableId: 'tbl-1', action: 'updated' },
    quoteRow,
    {},
    adminScope,
  )
  assert.equal(payload.action, 'updated')
  assert.equal(payload.quote?.customer, '甲')
  assert.equal(payload.quote?.status, '业务确认')
  assert.equal(payload.quote?.recognitionStatus, '识别成功')
  assert.equal(payload.quote?.canDelete, true)
})

test('SSE permission fingerprint changes when session or role scope changes', () => {
  assert.equal(quoteScopeChanged(adminScope, adminScope), false)
  assert.equal(quoteScopeChanged(adminScope, { ...adminScope, isSuperAdmin: false }), true)
  assert.equal(quoteScopeChanged(adminScope, { ...adminScope, actingAsRole: 'sales' }), true)
  assert.equal(quoteScopeChanged(adminScope, { ...adminScope, unionId: 'on_other' }), true)
})

test('SSE preserves production membership independently of the supplier contract label', () => {
  for (const hasProductionOrder of [true, false]) {
    const payload = toQuoteSsePayload(
      { recordId: 'rec-1', localId: quoteRow.id, tableId: 'tbl-1', action: 'updated' },
      quoteRow,
      { order_status: '已下发供应商', has_production_order: hasProductionOrder },
      adminScope,
    )
    assert.equal(payload.quote?.orderStatus, '已下发供应商')
    assert.equal(payload.quote?.hasProductionOrder, hasProductionOrder)
  }
})

test('SSE payload maps workflow actor union ids and avatars', () => {
  const payload = toQuoteSsePayload(
    { recordId: 'rec-1', localId: quoteRow.id, tableId: 'tbl-1', action: 'updated' },
    quoteRow,
    {
      submitted_by_name: '业务员甲',
      submitted_by_union_id: 'on_sales',
      submitted_by_avatar_url: '/sales.png',
      approved_by_name: '报价员乙',
      approved_by_union_id: 'on_quoter',
      approved_by_avatar_url: '/quoter.png',
      returned_by_name: '报价员乙',
      returned_by_union_id: 'on_quoter',
      returned_by_avatar_url: '/quoter.png',
    },
    adminScope,
  )
  assert.equal(payload.quote?.submittedByName, '业务员甲')
  assert.equal(payload.quote?.submittedByUnionId, 'on_sales')
  assert.equal(payload.quote?.submittedByAvatarUrl, '/sales.png')
  assert.equal(payload.quote?.approvedByUnionId, 'on_quoter')
  assert.equal(payload.quote?.approvedByAvatarUrl, '/quoter.png')
  assert.equal(payload.quote?.returnedByUnionId, 'on_quoter')
  assert.equal(payload.quote?.returnedByAvatarUrl, '/quoter.png')
})

test('SSE payload for a deleted quote omits the list row', () => {
  const payload = toQuoteSsePayload(
    { recordId: 'rec-1', localId: quoteRow.id, tableId: 'tbl-1', action: 'updated' },
    { ...quoteRow, deleted_at: '2026-09-10T00:00:00.000Z' },
    {},
    adminScope,
  )
  assert.equal(payload.action, 'deleted')
  assert.equal(payload.quote, undefined)
  assert.equal(payload.localId, quoteRow.id)
})

test('loadQuoteSsePayload skips quotes outside the subscriber scope', async () => {
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM quotes q')) return { rows: [quoteRow], rowCount: 1 }
      throw new Error(`Unexpected query: ${sql}`)
    },
  } as unknown as Pool
  const payload = await loadQuoteSsePayload(pool, salesScope, {
    recordId: 'rec-1',
    localId: quoteRow.id,
    tableId: 'tbl-1',
    action: 'updated',
  })
  assert.equal(payload, null)
})

test('SSE extras join actor union id and avatar', async () => {
  let extrasSql = ''
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM quotes q')) return { rows: [quoteRow], rowCount: 1 }
      extrasSql = sql
      return { rows: [{}], rowCount: 1 }
    },
  } as unknown as Pool
  await loadQuoteSsePayload(pool, adminScope, {
    recordId: 'rec-1',
    localId: quoteRow.id,
    tableId: 'tbl-1',
    action: 'updated',
  })
  assert.match(extrasSql, /submitted_by_union_id/)
  assert.match(extrasSql, /submitted_by_avatar_url/)
  assert.match(extrasSql, /submit_review_at/)
  assert.match(extrasSql, /approved_by_union_id/)
  assert.match(extrasSql, /approved_by_avatar_url/)
  assert.match(extrasSql, /returned_by_union_id/)
  assert.match(extrasSql, /returned_by_avatar_url/)
})

test('loadQuoteSsePayload still returns a list row when extras fail', async () => {
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM quotes q')) return { rows: [quoteRow], rowCount: 1 }
      if (sql.includes('quote_calculations')) throw new Error('extras_unavailable')
      throw new Error(`Unexpected query: ${sql}`)
    },
  } as unknown as Pool
  const payload = await loadQuoteSsePayload(pool, adminScope, {
    recordId: 'rec-1',
    localId: quoteRow.id,
    tableId: 'tbl-1',
    action: 'pricing_updated',
  })
  assert.equal(payload?.action, 'pricing_updated')
  assert.equal(payload?.quote?.customer, '甲')
  assert.equal(payload?.quote?.localId, quoteRow.id)
  assert.equal(payload?.quote?.orderStatus, null)
  assert.equal(payload?.quote?.hasProductionOrder, undefined)
})
