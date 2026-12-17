import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { loadConfig } from '../../shared/config.js'

async function fixture(options: {
  role?: string; session?: boolean; allowExport?: boolean; allowWorkspace?: boolean; failQuery?: boolean
  createTemplateWorkbook?: (...args: unknown[]) => Promise<{ buffer: Buffer; fileName: string }>
  revokedOnFinish?: boolean; policyRevokedOnFinish?: boolean; failAuditOnce?: boolean; multiUser?: boolean
  exportTimeoutMs?: number
} = {}) {
  assert.ok(fs.existsSync(new URL('./labor-list-export.ts', import.meta.url)), '应提供只读一键导出全部接口')
  const { registerLaborListExportRoute } = await import('./labor-list-export.js')
  const calls: Array<{ sql: string; params: unknown[] }> = []
  let sessionReads = 0, released = 0, auditAttempts = 0
  const rows = ['报价处理', '老板审核', '审核通过', '退回报价', '退回跟单'].map((status, index) => ({
    id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    production_quote_id: `pq-${index}`, business_id: `GF${index}`,
    fields: { SKU: index === 2 || index === 4 ? 'GZB694-P-3-20CM' : `SKU-${index}` },
    final_price: index === 2 ? '106.780' : null,
    labor_status: status, created_at: null, updated_at: '2026-11-11T04:05:06Z',
  }))
  const query = async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params })
    if (sql.includes('FROM auth_sessions')) {
      sessionReads++
      return { rows: options.session === false || (options.revokedOnFinish && sessionReads > 1) ? [] : [{ union_id: options.multiUser ? `on-${params[0]}` : 'on-reader', user_id: 'user-reader', name: '只读', acting_as_role: null }] }
    }
    if (sql.includes('FROM role_assignments')) {
      if (params[2] === 'workspace.access' && options.allowWorkspace === false) return { rows: [] }
      if (params[2] === 'labor.reader_export' && (options.allowExport === false || (options.policyRevokedOnFinish && sessionReads > 1))) return { rows: [] }
      return { rows: [{ code: options.role ?? 'labor_fee_reader' }] }
    }
    if (sql.includes('COUNT(*)')) return { rows: [{ total: String(rows.filter(row => row.labor_status === '审核通过').length) }] }
    if (sql.includes('AS list_supplier_notes')) {
      if (options.failQuery) throw new Error('query failed')
      return { rows: rows.filter(row => row.labor_status === '审核通过') }
    }
    if (sql.includes('CURRENT_TIMESTAMP')) return { rows: [{ exported_at: new Date('2026-11-11T08:00:00Z') }] }
    if (sql.includes('INSERT INTO audit_logs') && options.failAuditOnce && auditAttempts++ === 0) throw new Error('audit write failed')
    return { rows: [] }
  }
  const pool = { query, connect: async () => ({ query, release() { released++ } }) } as never
  const app = Fastify()
  await app.register(cookie)
  await registerLaborListExportRoute(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' }), pool, {
    createTemplateWorkbook: (options.createTemplateWorkbook ?? (async () => ({ buffer: Buffer.from('xlsx'), fileName: '确认工费全部数据_20261111.xlsx' }))) as never,
    ...(options.exportTimeoutMs ? { exportTimeoutMs: options.exportTimeoutMs } : {}),
  })
  const send = (payload: unknown = {}) => app.inject({ method: 'POST', url: '/api/labor-fee-confirmations/list-export-all', payload: payload as never, headers: { cookie: 'test_session=test' } })
  return { app, calls, send, getReleased: () => released }
}

test('reader exports only approved records without selected ids, with filename and only export audit writes', async () => {
  const f = await fixture()
  try {
    const response = await f.send()
    assert.equal(response.statusCode, 200, response.body)
    assert.match(response.headers['content-type'] ?? '', /spreadsheetml/)
    assert.match(response.headers['content-disposition'] ?? '', /filename\*=UTF-8''/)
    assert.equal(response.body, 'xlsx')
    assert.equal(f.getReleased(), 1)
    const writes = f.calls.filter(c => /^(INSERT|UPDATE|DELETE)/.test(c.sql))
    assert.equal(writes.length, 1)
    assert.match(writes[0]!.sql, /INSERT INTO audit_logs/)
    assert.match(writes[0]!.sql, /labor\.reader_export/)
    assert.match(JSON.stringify(writes[0]!.params), /全部审核通过工费/)
  } finally { await f.app.close() }
})

test('super admin can export all labor records using the reader template path', async () => {
  const f = await fixture({ role: 'super_admin' })
  try {
    const response = await f.send()
    assert.equal(response.statusCode, 200, response.body)
    assert.equal(response.body, 'xlsx')
    assert.ok(f.calls.some(call => call.sql.includes("'labor.reader_export'")))
  } finally { await f.app.close() }
})

for (const [name, options, status] of [
  ['expired login', { session: false }, 401],
  ['export policy off', { allowExport: false }, 403],
  ['workspace policy off', { allowWorkspace: false }, 403],
  ...['quoter', 'boss', 'sales'].map(role => [role, { role }, 403]),
] as const) test(`all export rejects ${name} without generating files or reading business rows`, async () => {
  const f = await fixture(options)
  try {
    assert.equal((await f.send()).statusCode, status)
    assert.ok(!f.calls.some(c => c.sql.includes('AS list_supplier_notes') || c.sql.includes('INSERT INTO audit_logs')))
  } finally { await f.app.close() }
})

test('caller cannot change all export to a supplied selection, status, filters or arbitrary fields', async () => {
  const f = await fixture()
  try {
    for (const payload of [{ recordIds: ['other'] }, { status: '审核通过' }, { fields: ['secret'] }, { query: 'one' }, { role: 'super_admin' }]) {
      assert.equal((await f.send(payload)).statusCode, 400)
    }
    assert.ok(!f.calls.some(c => c.sql.includes('AS list_supplier_notes')))
  } finally { await f.app.close() }
})

test('query failures roll back, release and return a readable code without audit', async () => {
  const f = await fixture({ failQuery: true })
  try {
    const response = await f.send()
    assert.equal(response.statusCode, 503)
    assert.equal(response.json().error, 'labor_list_export_failed')
    assert.ok(f.calls.some(c => c.sql === 'ROLLBACK'))
    assert.equal(f.getReleased(), 1)
    assert.ok(!f.calls.some(c => c.sql.includes('INSERT INTO audit_logs')))
  } finally { await f.app.close() }
})

test('concurrent clicks are rejected while generating and a failed generation releases the retry', async () => {
  let finish!: () => void
  let entered!: () => void
  const gate = new Promise<void>(resolve => { finish = resolve })
  const started = new Promise<void>(resolve => { entered = resolve })
  let attempts = 0
  const f = await fixture({ createTemplateWorkbook: async () => {
    attempts++
    if (attempts === 1) { entered(); await gate; throw new Error('labor_list_export_failed') }
    return { buffer: Buffer.from('xlsx'), fileName: '确认工费.xlsx', count: 5 }
  } })
  try {
    const first = f.send()
    void first.then(() => {})
    await started
    const second = await f.send()
    assert.equal(second.statusCode, 409)
    assert.equal(second.json().error, 'labor_list_export_busy')
    finish()
    assert.equal((await first).json().error, 'labor_list_export_failed')
    assert.equal((await f.send()).statusCode, 200)
    assert.equal(attempts, 2)
  } finally { finish(); await f.app.close() }
})

test('a login revoked while the template is generating receives no file or audit', async () => {
  const f = await fixture({ revokedOnFinish: true })
  try {
    assert.equal((await f.send()).statusCode, 401)
    assert.ok(!f.calls.some(c => c.sql.includes('INSERT INTO audit_logs')))
  } finally { await f.app.close() }
})

test('an export permission revoked during generation receives no file or audit', async () => {
  const f = await fixture({ policyRevokedOnFinish: true })
  try {
    assert.equal((await f.send()).statusCode, 403)
    assert.ok(!f.calls.some(c => c.sql.includes('INSERT INTO audit_logs')))
  } finally { await f.app.close() }
})

test('the full-list export builds the confirmation template without loading images', async () => {
  let receivedRows: Array<{ sku: string; laborFee: number | null }> = []
  const f = await fixture({ createTemplateWorkbook: async (rows) => {
    receivedRows = rows as Array<{ sku: string; laborFee: number | null }>
    return { buffer: Buffer.from('xlsx'), fileName: '确认工费.xlsx' }
  } })
  try {
    assert.equal((await f.send()).statusCode, 200)
    assert.deepEqual(receivedRows.map(({ sku, laborFee }) => ({ sku, laborFee })), [{ sku: 'GZB694-P-3-20CM', laborFee: 106.78 }])
  } finally { await f.app.close() }
})

test('global generation capacity bounds concurrent users and all slots are released', async () => {
  let unblock!: () => void
  const gate = new Promise<void>(resolve => { unblock = resolve })
  let started = 0
  const f = await fixture({ multiUser: true, createTemplateWorkbook: async () => {
    started++
    await gate
    return { buffer: Buffer.from('xlsx'), fileName: '确认工费.xlsx', count: 5 }
  } })
  const sendAs = (id: string) => f.app.inject({ method: 'POST', url: '/api/labor-fee-confirmations/list-export-all', payload: {}, headers: { cookie: `test_session=${id}` } })
  try {
    const first = Promise.resolve(sendAs('one')), second = Promise.resolve(sendAs('two'))
    for (let i = 0; i < 200 && started < 2; i++) await new Promise(resolve => setTimeout(resolve, 5))
    assert.equal(started, 2)
    assert.equal((await sendAs('three')).statusCode, 409)
    unblock()
    assert.deepEqual((await Promise.all([first, second])).map(r => r.statusCode), [200, 200])
    assert.equal((await sendAs('three')).statusCode, 200)
  } finally { unblock(); await f.app.close() }
})

test('audit failure does not deliver a file and does not leave export locked', async () => {
  const f = await fixture({ failAuditOnce: true })
  try {
    const failed = await f.send()
    assert.equal(failed.statusCode, 503)
    assert.equal(failed.json().error, 'labor_list_export_failed')
    assert.equal((await f.send()).statusCode, 200)
  } finally { await f.app.close() }
})

test('export deadline cancels template generation and frees the same-user retry', async () => {
  let cancelled = false, attempts = 0
  let entered!: () => void
  const started = new Promise<void>(resolve => { entered = resolve })
  const f = await fixture({
    exportTimeoutMs: 50,
    createTemplateWorkbook: async (_rows, options) => {
      if (++attempts === 1) {
        entered()
        await new Promise(resolve => options.signal?.addEventListener('abort', resolve, { once: true }))
        cancelled = options.signal?.aborted ?? false
        options.signal?.throwIfAborted()
      }
      return { buffer: Buffer.from('xlsx'), fileName: '确认工费.xlsx' }
    },
  })
  try {
    const first = f.send()
    await started
    assert.equal((await first).statusCode, 503)
    assert.equal(cancelled, true)
    assert.equal((await f.send()).statusCode, 200)
  } finally { await f.app.close() }
})

test('new all-export route is wired before parameterized routes', () => {
  const app = fs.readFileSync(new URL('./app.ts', import.meta.url), 'utf8')
  assert.match(app, /await registerLaborListExportRoute\(app, config, pool\)/)
  assert.ok(app.indexOf('await registerLaborListExportRoute') < app.indexOf('await registerNewQuoteWorkspaceRoutes'))
})
