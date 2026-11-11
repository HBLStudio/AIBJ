import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { loadConfig } from '../../shared/config.js'

async function fixture(options: {
  role?: string; session?: boolean; allowExport?: boolean; allowWorkspace?: boolean; failQuery?: boolean
  createWorkbook?: (...args: unknown[]) => Promise<{ buffer: Buffer; fileName: string; count: number }>
  revokedOnFinish?: boolean; policyRevokedOnFinish?: boolean; failAuditOnce?: boolean; multiUser?: boolean; withImages?: boolean
  loadImage?: (...args: unknown[]) => Promise<{ buffer: Buffer; contentType: string } | null>
  exportTimeoutMs?: number
} = {}) {
  assert.ok(fs.existsSync(new URL('./labor-list-export.ts', import.meta.url)), '应提供只读一键导出全部接口')
  const { registerLaborListExportRoute } = await import('./labor-list-export.js')
  const calls: Array<{ sql: string; params: unknown[] }> = []
  let sessionReads = 0, released = 0, auditAttempts = 0
  const rows = ['报价处理', '老板审核', '审核通过', '退回报价', '退回跟单'].map((status, index) => ({
    id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    production_quote_id: `pq-${index}`, business_id: `GF${index}`,
    fields: { SKU: `SKU-${index}`, ...(options.withImages && index < 2 ? { 产品图: [{ file_token: 'shared-image', extra: 'read-context' }] } : {}) },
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
    if (sql.includes('COUNT(*)')) return { rows: [{ total: String(rows.length) }] }
    if (sql.includes('AS list_supplier_notes')) {
      if (options.failQuery) throw new Error('query failed')
      return { rows }
    }
    if (sql.includes('CURRENT_TIMESTAMP')) return { rows: [{ exported_at: new Date('2026-11-11T08:00:00Z') }] }
    if (sql.includes('INSERT INTO audit_logs') && options.failAuditOnce && auditAttempts++ === 0) throw new Error('audit write failed')
    return { rows: [] }
  }
  const pool = { query, connect: async () => ({ query, release() { released++ } }) } as never
  const app = Fastify()
  await app.register(cookie)
  await registerLaborListExportRoute(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' }), pool, {
    createWorkbook: (options.createWorkbook ?? (async () => ({ buffer: Buffer.from('xlsx'), fileName: '确认工费全部数据_20261111.xlsx', count: 5 }))) as never,
    ...(options.loadImage ? { loadImage: options.loadImage as never } : {}),
    ...(options.exportTimeoutMs ? { exportTimeoutMs: options.exportTimeoutMs } : {}),
  })
  const send = (payload: unknown = {}) => app.inject({ method: 'POST', url: '/api/labor-fee-confirmations/list-export-all', payload: payload as never, headers: { cookie: 'test_session=test' } })
  return { app, calls, send, getReleased: () => released }
}

test('reader can export all statuses without selected ids, with filename and only export audit writes', async () => {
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
    assert.match(JSON.stringify(writes[0]!.params), /全部工费/)
  } finally { await f.app.close() }
})

for (const [name, options, status] of [
  ['expired login', { session: false }, 401],
  ['export policy off', { allowExport: false }, 403],
  ['workspace policy off', { allowWorkspace: false }, 403],
  ...['super_admin', 'quoter', 'boss', 'sales'].map(role => [role, { role }, 403]),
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
  const f = await fixture({ createWorkbook: async () => {
    attempts++
    if (attempts === 1) { entered(); await gate; throw new Error('labor_list_export_image_unavailable') }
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
    assert.equal((await first).json().error, 'labor_list_export_image_unavailable')
    assert.equal((await f.send()).statusCode, 200)
    assert.equal(attempts, 2)
  } finally { finish(); await f.app.close() }
})

test('a login revoked while images are generating receives no file or audit', async () => {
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

test('shared image identity including access context is loaded once, and missing local media stays local', async () => {
  let loads = 0
  const f = await fixture({
    withImages: true,
    loadImage: async (...args) => {
      loads++
      assert.deepEqual(args[2], { fileToken: 'shared-image', extra: 'read-context' })
      return { buffer: Buffer.from('image-bytes'), contentType: 'image/png' }
    },
    createWorkbook: async (...args) => {
      const records = args[0] as Array<{ image: string | null }>
      const options = args[1] as { loadImage: (record: unknown, index: number) => Promise<unknown>; imageKey: (record: unknown, index: number) => string }
      assert.equal(options.imageKey(records[0], 0), options.imageKey(records[1], 1))
      const images = await Promise.all(records.map((record, index) => options.loadImage(record, index)))
      assert.ok(images[0] && images[1])
      assert.equal(images[2], null)
      return { buffer: Buffer.from('xlsx'), fileName: '确认工费.xlsx', count: records.length }
    },
  })
  try {
    assert.equal((await f.send()).statusCode, 200)
    assert.equal(loads, 1)
    const { loadLaborListExportImage } = await import('./labor-list-export.js')
    assert.equal(await loadLaborListExportImage({ query: async () => ({ rows: [] }) } as never, {} as never,
      { fileToken: 'old-remote', assetId: '11111111-1111-4111-8111-111111111111' }), null)
  } finally { await f.app.close() }
})

test('global generation capacity bounds concurrent users and all slots are released', async () => {
  let unblock!: () => void
  const gate = new Promise<void>(resolve => { unblock = resolve })
  let started = 0
  const f = await fixture({ multiUser: true, createWorkbook: async () => {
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

test('export deadline cancels in-flight image work and frees the same-user retry', async () => {
  let cancelled = false, attempts = 0
  const f = await fixture({
    withImages: true, exportTimeoutMs: 50,
    loadImage: async (...args) => {
      const signal = args[3] as AbortSignal | undefined
      if (!signal) return null
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => { cancelled = true; reject(signal.reason) }, { once: true })
      })
    },
    createWorkbook: async (...args) => {
      if (++attempts === 1) {
        const records = args[0] as unknown[]
        const options = args[1] as { loadImage: (record: unknown, index: number) => Promise<unknown> }
        await options.loadImage(records[0], 0)
      }
      return { buffer: Buffer.from('xlsx'), fileName: '确认工费.xlsx', count: 5 }
    },
  })
  try {
    assert.equal((await f.send()).statusCode, 503)
    assert.equal(cancelled, true)
    assert.equal((await f.send()).statusCode, 200)
  } finally { await f.app.close() }
})

test('client disconnect cancels image loading and releases the export lease', async () => {
  let cancelled = false, attempts = 0
  let entered!: () => void
  const started = new Promise<void>(resolve => { entered = resolve })
  const f = await fixture({
    withImages: true,
    loadImage: async (...args) => {
      const signal = args[3] as AbortSignal | undefined
      entered()
      if (!signal) return null
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => { cancelled = true; reject(signal.reason) }, { once: true })
      })
    },
    createWorkbook: async (...args) => {
      if (++attempts === 1) {
        const records = args[0] as unknown[]
        const options = args[1] as { loadImage: (record: unknown, index: number) => Promise<unknown> }
        await options.loadImage(records[0], 0)
      }
      return { buffer: Buffer.from('xlsx'), fileName: '确认工费.xlsx', count: 5 }
    },
  })
  let request: http.ClientRequest | undefined
  try {
    const address = await f.app.listen({ port: 0, host: '127.0.0.1' })
    request = http.request(`${address}/api/labor-fee-confirmations/list-export-all`, {
      method: 'POST', headers: { cookie: 'test_session=test', 'content-type': 'application/json' },
    })
    request.on('error', () => {})
    request.end('{}')
    await started
    request.destroy()
    for (let i = 0; i < 100 && !cancelled; i++) await new Promise(resolve => setTimeout(resolve, 5))
    assert.equal(cancelled, true)
    assert.equal((await f.send()).statusCode, 200)
  } finally { request?.destroy(); await f.app.close() }
})

test('new all-export route is wired before parameterized routes', () => {
  const app = fs.readFileSync(new URL('./app.ts', import.meta.url), 'utf8')
  assert.match(app, /await registerLaborListExportRoute\(app, config, pool\)/)
  assert.ok(app.indexOf('await registerLaborListExportRoute') < app.indexOf('await registerNewQuoteWorkspaceRoutes'))
})
