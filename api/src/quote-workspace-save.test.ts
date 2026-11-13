import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import multipart from '@fastify/multipart'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { registerQuoteRoutes } from './quotes.js'
import { registerQuoteDetailRoutes } from './quote-details.js'
import { registerQuotePricingRoutes } from './quote-pricing.js'
import { registerQuoteImageRoutes } from './quote-image-routes.js'
import { registerQuoteWorkflowRoutes } from './quote-workflow.js'
import { registerQuoteCommentRoutes } from './quote-comments.js'

async function fixture(roles: string[], status = 'approved') {
  const quote = {
    id: 'quote-other', owner_id: 'other-owner', feishu_record_id: null, version: 1, status,
    payload: { fields: { 产品描述: '原描述', 材质: '铜', 款式: '戒指', 产品图片: [{ file_token: 'own-image' }] } as Record<string, unknown> },
    updated_at: new Date(), created_at: new Date(),
  }
  let rows: unknown[] = [{ id: 'old-fee', groupKey: '其他费', sourceType: 'custom', auxiliaryInfo: '', unitPrice: '2', quantity: '1', subtotal: '2', note: '' }]
  const writes: string[] = []
  let scopesActive = true
  let editAllowed = true
  let revokeAtLock = false
  const query = async (sql: string, params: unknown[] = []) => {
    if (/^(UPDATE|INSERT|DELETE)/.test(sql)) writes.push(sql)
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_viewer', user_id: 'viewer', name: '测试人员' }], rowCount: 1 }
    if (sql.includes('personnel_workspace_scopes')) return { rows: scopesActive ? [
      { workspace: 'quotation', role_code: 'workspace_reader', scope_kind: 'read' },
      { workspace: 'quotation', role_code: 'workspace_editor', scope_kind: 'edit' },
    ] : [], rowCount: scopesActive ? 2 : 0 }
    if (sql.includes('FROM role_assignments') || sql.includes('FROM permission_policies p')) {
      const action = String(params[2] ?? 'workspace.access')
      const effective = action === 'quote.edit' && !editAllowed ? [] : action === 'workspace.access' || action === 'quote.edit'
        ? roles : roles.filter((role) => role === 'sales' || role === 'quoter')
      return { rows: effective.map((code) => ({ code, role_code: code, workspace: 'quotation' })), rowCount: effective.length }
    }
    if (sql.includes('FROM quotes q') || sql.includes('FROM quotes WHERE') && sql.includes('FOR UPDATE')) {
      if (sql.includes('FOR UPDATE') && revokeAtLock) scopesActive = false
      return { rows: [structuredClone(quote)], rowCount: 1 }
    }
    if (sql.includes('FROM production_orders')) return { rows: [{ id: 'already-ordered' }], rowCount: 1 }
    if (sql.includes('FROM quote_detail_sets')) return { rows: [{ rows: structuredClone(rows), version: 1, casting_fee_suppressed: false }], rowCount: 1 }
    if (sql.includes('INSERT INTO quote_detail_sets')) rows = JSON.parse(String(params[2]))
    if (sql.startsWith('UPDATE quotes SET payload')) {
      quote.payload = structuredClone(params[1]) as typeof quote.payload
      quote.version = Number(params[2])
    }
    return { rows: [], rowCount: 0 }
  }
  const pool = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool
  const app = Fastify()
  const config = loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' })
  await app.register(cookie)
  await app.register(multipart)
  await registerQuoteRoutes(app, config, pool)
  await registerQuoteDetailRoutes(app, config, pool)
  await registerQuotePricingRoutes(app, config, pool)
  await registerQuoteImageRoutes(app, config, pool)
  await registerQuoteWorkflowRoutes(app, config, pool)
  await registerQuoteCommentRoutes(app, config, pool)
  const headers = { cookie: 'test_session=probe' }
  return { app, quote, writes, headers, rows: () => rows, revoke: () => { scopesActive = false }, revokeOnLock: () => { revokeAtLock = true }, denyEdit: () => { editAllowed = false } }
}

test('editor route saves product pricing detail replacement and images on another ordered quote', async () => {
  const f = await fixture(['workspace_editor', 'sales'])
  try {
    const detail = await f.app.inject({ url: '/api/quotes/quote-other', headers: f.headers })
    assert.equal(detail.statusCode, 200, detail.body)
    assert.equal(detail.json().canEdit, true)
    assert.equal(detail.json().canEditImages, true)
    assert.equal(detail.json().canEditForWorkflow, false)
    const product = await f.app.inject({ method: 'PATCH', url: '/api/quotes/quote-other', headers: f.headers, payload: { description: '新描述', castingWeight: '0' } })
    assert.equal(product.statusCode, 200, product.body)
    assert.equal(f.quote.payload.fields.产品描述, '新描述')
    assert.equal(f.quote.payload.fields.倒模重量, '0')
    const pricing = await f.app.inject({ method: 'PUT', url: '/api/quotes/quote-other/pricing-inputs', headers: f.headers, payload: { quoteQuantity: '0', links: ['https://example.com'] } })
    assert.equal(pricing.statusCode, 200, pricing.body)
    assert.equal(f.quote.payload.fields.报价数量, '0')
    const details = await f.app.inject({ method: 'PUT', url: '/api/quotes/quote-other/detail-rows', headers: f.headers, payload: { rows: [] } })
    assert.equal(details.statusCode, 200, details.body)
    assert.deepEqual(f.rows(), [], 'editor may remove a fee despite also having the sales role')
    const images = await f.app.inject({
      method: 'PUT', url: '/api/quotes/quote-other/images',
      headers: { ...f.headers, 'content-type': 'multipart/form-data; boundary=quote-probe' },
      payload: '--quote-probe\r\nContent-Disposition: form-data; name="keep"\r\n\r\n["token:own-image"]\r\n--quote-probe--\r\n',
    })
    assert.equal(images.statusCode, 200, images.body)
    assert.deepEqual(f.quote.payload.fields.产品图片, [{ file_token: 'own-image' }])
    assert.ok(f.writes.some((sql) => sql.includes('quote_calculations')))
    assert.ok(f.writes.some((sql) => sql.includes('quote_snapshots')))
    assert.ok(f.writes.some((sql) => sql.includes('quote_save_records')))
  } finally { await f.app.close() }
})
test('reader reads but all four real save routes reject and GET performs no repair writes', async () => {
  const f = await fixture(['workspace_reader'])
  f.quote.status = 'quote_review'
  Object.assign(f.quote.payload.fields, { 材质: 'S925', 倒模重量: '3' })
  try {
    for (const suffix of ['', '/detail-rows', '/pricing-inputs']) {
      const read = await f.app.inject({ url: `/api/quotes/quote-other${suffix}`, headers: f.headers })
      assert.equal(read.statusCode, 200, read.body)
    }
    const requests = [
      { method: 'PATCH' as const, url: '/api/quotes/quote-other', payload: { description: '禁止修改' } },
      { method: 'PUT' as const, url: '/api/quotes/quote-other/pricing-inputs', payload: { quoteQuantity: '1' } },
      { method: 'PUT' as const, url: '/api/quotes/quote-other/detail-rows', payload: { rows: [] } },
    ]
    for (const request of requests) {
      const response = await f.app.inject({ ...request, headers: f.headers })
      assert.equal(response.statusCode, 403, response.body)
    }
    const image = await f.app.inject({
      method: 'PUT', url: '/api/quotes/quote-other/images',
      headers: { ...f.headers, 'content-type': 'multipart/form-data; boundary=probe' },
      payload: '--probe--\r\n',
    })
    assert.equal(image.statusCode, 403, image.body)
    assert.equal(f.writes.length, 0)
  } finally { await f.app.close() }
})

test('editor scope revocation and denied editing policy stop existing-session reads or saves', async () => {
  const f = await fixture(['workspace_editor'])
  try {
    f.denyEdit()
    const denied = await f.app.inject({ method: 'PATCH', url: '/api/quotes/quote-other', headers: f.headers, payload: { description: '禁止' } })
    assert.equal(denied.statusCode, 403, denied.body)
    f.revoke()
    const hidden = await f.app.inject({ url: '/api/quotes/quote-other', headers: f.headers })
    assert.equal(hidden.statusCode, 404, hidden.body)
    assert.equal(f.writes.length, 0)
  } finally { await f.app.close() }
})

test('revoking editor while it waits for the row lock blocks every save route', async () => {
  for (const [method, suffix, payload] of [
    ['PATCH', '', { description: '禁止' }],
    ['PUT', '/pricing-inputs', { quoteQuantity: '1' }],
    ['PUT', '/detail-rows', { rows: [] }],
  ] as const) {
    const f = await fixture(['workspace_editor'])
    f.revokeOnLock()
    try {
      const response = await f.app.inject({ method, url: `/api/quotes/quote-other${suffix}`, headers: f.headers, payload })
      assert.ok([403, 404].includes(response.statusCode), `${suffix}: ${response.statusCode} ${response.body}`)
      assert.equal(f.writes.length, 0)
    } finally { await f.app.close() }
  }
})

test('after editor revocation remaining sales permissions preserve hidden fee rows under the lock', async () => {
  const f = await fixture(['workspace_editor', 'sales'], 'returned')
  f.quote.owner_id = 'viewer'
  f.revokeOnLock()
  try {
    const response = await f.app.inject({ method: 'PUT', url: '/api/quotes/quote-other/detail-rows', headers: f.headers, payload: { rows: [] } })
    assert.equal(response.statusCode, 200, response.body)
    assert.equal((f.rows()[0] as { id?: string })?.id, 'old-fee')
  } finally { await f.app.close() }
})

test('workspace reader cannot post or mutate comments merely because a quote became visible', async () => {
  for (const roles of [['workspace_reader'], ['workspace_reader', 'sales']]) {
    const f = await fixture(roles)
    try {
      const create = await f.app.inject({
        method: 'POST', url: '/api/quotes/quote-other/comments',
        headers: { ...f.headers, 'content-type': 'multipart/form-data; boundary=probe' },
        payload: '--probe\r\nContent-Disposition: form-data; name="body"\r\n\r\n不应发布\r\n--probe--\r\n',
      })
      assert.equal(create.statusCode, 403, create.body)
      const withdraw = await f.app.inject({ method: 'POST', url: '/api/quotes/quote-other/comments/comment-id/withdraw', headers: f.headers })
      assert.equal(withdraw.statusCode, 403, withdraw.body)
      assert.equal(f.writes.length, 0)
    } finally { await f.app.close() }
  }
})

test('workspace editor cannot keep an image belonging to another quote or write system fields', async () => {
  const f = await fixture(['workspace_editor'])
  try {
    const image = await f.app.inject({
      method: 'PUT', url: '/api/quotes/quote-other/images',
      headers: { ...f.headers, 'content-type': 'multipart/form-data; boundary=probe' },
      payload: '--probe\r\nContent-Disposition: form-data; name="keep"\r\n\r\n["token:foreign-image"]\r\n--probe--\r\n',
    })
    assert.equal(image.statusCode, 400, image.body)
    assert.deepEqual(f.quote.payload.fields.产品图片, [{ file_token: 'own-image' }])
    const system = await f.app.inject({
      method: 'PATCH', url: '/api/quotes/quote-other', headers: f.headers,
      payload: { status: 'approved', ownerId: 'viewer', version: 99, finalAmount: '1' },
    })
    assert.equal(system.statusCode, 400, system.body)
    assert.equal(f.writes.length, 0)
  } finally { await f.app.close() }
})

test('editor plus quoter cannot approve return or transfer an unassigned quote', async () => {
  const f = await fixture(['workspace_editor', 'quoter'], 'quote_review')
  try {
    for (const action of ['approve', 'return', 'transfer']) {
      const response = await f.app.inject({
        method: 'POST', url: '/api/quotes/quote-other/actions', headers: f.headers,
        payload: { action, reason: '权限探针', targetUnionId: 'on_target' },
      })
      assert.ok([403, 404].includes(response.statusCode), `${action}: ${response.statusCode} ${response.body}`)
    }
    assert.equal(f.writes.length, 0)
  } finally { await f.app.close() }
})

test('reader plus sales cannot submit or urge someone elses quote', async () => {
  for (const [status, action] of [['returned', 'submit_review'], ['quote_review', 'urgent']]) {
    const f = await fixture(['workspace_reader', 'sales'], status)
    try {
      const response = await f.app.inject({
        method: 'POST', url: '/api/quotes/quote-other/actions', headers: f.headers,
        payload: { action, targetUnionId: 'on_target' },
      })
      assert.ok([403, 404].includes(response.statusCode), `${action}: ${response.statusCode} ${response.body}`)
      assert.equal(f.writes.length, 0)
    } finally { await f.app.close() }
  }
})

test('workspace roles never broaden a quoters sync targets and assigned targets remain available', async () => {
  const requests = [
    { method: 'GET' as const, url: '/api/quotes/quote-other/sync-candidates' },
    { method: 'POST' as const, url: '/api/quotes/batch-sync/preview', payload: { recordIds: ['quote-other'] } },
    { method: 'POST' as const, url: '/api/quotes/quote-other/sync-drafts', payload: { sourceRecordId: 'quote-source' } },
    { method: 'POST' as const, url: '/api/quotes/quote-other/sync-drafts/apply', payload: { draftId: 'draft-probe' } },
  ]
  for (const role of ['workspace_editor', 'workspace_reader']) {
    const f = await fixture([role, 'quoter'], 'quote_review')
    try {
      for (const request of requests) {
        const response = await f.app.inject({ ...request, headers: f.headers })
        assert.equal(response.statusCode, 404, `${role} ${request.url}: ${response.body}`)
        assert.equal(response.json().error, 'quote_not_found')
      }
      assert.equal(f.writes.length, 0)
      f.quote.payload.fields.报价员 = [{ union_id: 'on_viewer' }]
      const allowed = await f.app.inject({ ...requests[0], headers: f.headers })
      assert.equal(allowed.statusCode, 200, allowed.body)
    } finally { await f.app.close() }
  }
})
