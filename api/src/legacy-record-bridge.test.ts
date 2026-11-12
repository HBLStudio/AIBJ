import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { signLegacyReadRequest, readLegacyRecord } from './legacy-record-client.js'
import { loadConfig } from '../../shared/config.js'

const require = createRequire(import.meta.url)
const { createLegacyRecordBridge } = require('../../integrations/legacy-record-bridge.cjs')
const secret = 'test-only-bridge-secret-12345678901234567890'
const identity = { unionId: 'union-test', name: '测试用户', role: 'quoter' }
const path = '/api/integrations/aibj/records/labor/recTest'

test('signed record bridge returns actual old detail with business names and exact zero values', async () => {
  const handler = createLegacyRecordBridge({ secret, readDetail: async (kind: string, id: string, actor: typeof identity) => {
    assert.equal(kind, 'labor'); assert.equal(id, 'recTest'); assert.equal(actor.unionId, identity.unionId)
    return { recordId: id, sku: '0', finalPrice: 3.547, quantity: 0, quoteNotes: '历史第一行\n第二行', supplierOptions: [{ name: '不能泄露的其他供应商' }] }
  } })
  const result = await handler({ method: 'GET', path, assertion: signLegacyReadRequest(secret, path, identity) })
  assert.equal(result.status, 200)
  assert.deepEqual(result.body.fields.filter((field: { label: string }) => ['SKU', '最终价格', '下单数量', '历史工费单报价员备注'].includes(field.label)), [
    { label: 'SKU', value: '0' }, { label: '下单数量', value: '0' }, { label: '最终价格', value: '3.547' }, { label: '历史工费单报价员备注', value: '历史第一行\n第二行' },
  ])
  assert.doesNotMatch(JSON.stringify(result.body), /不能泄露|supplierOptions|union-test/)
})

test('bridge rejects altered identity, altered path, expired assertion, replay and every write', async () => {
  let reads = 0
  const handler = createLegacyRecordBridge({ secret, readDetail: async () => { reads++; return { recordId: 'recTest' } } })
  const assertion = signLegacyReadRequest(secret, path, identity)
  assert.equal((await handler({ method: 'POST', path, assertion })).status, 405)
  assert.equal((await handler({ method: 'GET', path: path.replace('recTest', 'recOther'), assertion })).status, 401)
  assert.equal((await handler({ method: 'GET', path, assertion: assertion.slice(0, -2) + 'xx' })).status, 401)
  assert.equal((await handler({ method: 'GET', path, assertion: signLegacyReadRequest(secret, path, identity, Date.now() - 31_000) })).status, 401)
  assert.equal((await handler({ method: 'GET', path, assertion })).status, 200)
  assert.equal((await handler({ method: 'GET', path, assertion })).status, 401)
  assert.equal(reads, 1)
})

test('media reads load the same permission-filtered record and only accept its actual attachment', async () => {
  let images = 0
  const handler = createLegacyRecordBridge({ secret,
    readDetail: async () => ({ recordId: 'recTest', productImages: [{ fileToken: 'allowed', name: '图.png' }] }),
    readImage: async (_kind: string, _id: string, attachment: { fileToken: string }) => {
      assert.equal(attachment.fileToken, 'allowed'); images++; return { buffer: Buffer.from('image'), contentType: 'image/png' }
    },
  })
  for (const [token, status] of [['unrelated', 404], ['allowed', 200]] as const) {
    const mediaPath = `${path}/images/${token}`
    const result = await handler({ method: 'GET', path: mediaPath, assertion: signLegacyReadRequest(secret, mediaPath, identity) })
    assert.equal(result.status, status)
  }
  assert.equal(images, 1)
})

test('client and old adapter communicate over HTTP without a browser session or credential URL', async (t) => {
  const handler = createLegacyRecordBridge({ secret, readDetail: async () => ({ recordId: 'recTest', supplementalDescription: '旧资料原文', reviewData: { 报价员备注: '原备注', 银价: 0 } }) })
  const server = createServer(async (request, response) => {
    assert.equal(request.headers.cookie, undefined)
    assert.doesNotMatch(request.url!, /secret|token|signature|union-test/)
    const result = await handler({ method: request.method, path: request.url, assertion: request.headers['x-aibj-assertion'] })
    response.writeHead(result.status, { 'content-type': 'application/json' }); response.end(JSON.stringify(result.body))
  }).listen(0, '127.0.0.1')
  await once(server, 'listening'); t.after(() => new Promise<void>((resolve) => server.close(() => resolve())))
  const address = server.address() as { port: number }
  const config = loadConfig({ NODE_ENV: 'test', LEGACY_QUOTE_PUBLIC_BASE_URL: `http://127.0.0.1:${address.port}`, LEGACY_RECORD_BRIDGE_SECRET: secret })
  const detail = await readLegacyRecord(config, 'quote', 'recTest', identity)
  assert.equal(detail.recordId, 'recTest')
  assert.ok(detail.fields.some((field) => field.value === '旧资料原文'))
  assert.ok(detail.fields.some((field) => field.children?.some((child) => child.label === '银价' && child.value === '0')))
})

test('old-side role membership is checked using union identity and cannot fall back to a more powerful role', async () => {
  const { createLegacyRecordHost } = require('../../integrations/legacy-record-host.cjs')
  let reads = 0
  let tokens = 0
  let allowed = false
  const host = createLegacyRecordHost({ secret,
    loadRoles: async () => ({}),
    resolveRoles: (_config: unknown, unionId: string, requested: string) => {
      assert.equal(unionId, 'union-test'); assert.equal(requested, '报价员')
      return { activeRole: allowed ? '报价员' : '超级管理员' }
    },
    tenantToken: async () => { tokens++; return 'synthetic-tenant-token' }, roleVersion: 8,
    readLabor: async (id: string, roles: { activeRole: string }, session: { user: { unionId: string }; tokenData: { access_token: string } }) => {
      reads++; assert.equal(roles.activeRole, '报价员'); assert.equal(session.user.unionId, 'union-test')
      assert.equal(session.tokenData.access_token, 'synthetic-tenant-token')
      return { recordId: id, finalPrice: 0 }
    },
  })
  const invoke = async () => {
    let status = 0; let body = ''
    await host({ method: 'GET', headers: { 'x-aibj-assertion': signLegacyReadRequest(secret, path, identity) } }, {
      writeHead(value: number) { status = value }, end(value: string) { body = value },
    }, new URL(path, 'https://old.invalid'))
    return { status, body }
  }
  assert.equal((await invoke()).status, 403); assert.equal(tokens, 0); assert.equal(reads, 0)
  allowed = true
  const result = await invoke(); assert.equal(result.status, 200); assert.equal(tokens, 1); assert.equal(reads, 1)
  assert.doesNotMatch(result.body, /synthetic-tenant-token|union-test|超级管理员/)
})

test('old-side permission failures and malformed or oversized history fail closed without exposing provider errors', async () => {
  for (const record of [null, { recordId: 'recWrong' }, { recordId: 'recTest', productImages: [{ url: 'https://unrelated.invalid/photo.png', name: '不能静默遗漏.png' }] }, { recordId: 'recTest', reviewData: { 石头明细: Array.from({ length: 501 }, () => ({ 单价: 1 })) } }]) {
    const handler = createLegacyRecordBridge({ secret, readDetail: async () => record })
    const result = await handler({ method: 'GET', path, assertion: signLegacyReadRequest(secret, path, identity) })
    assert.notEqual(result.status, 200)
  }
  const handler = createLegacyRecordBridge({ secret, readDetail: async () => { throw Object.assign(new Error('secret=should-never-show'), { statusCode: 403 }) } })
  const result = await handler({ method: 'GET', path, assertion: signLegacyReadRequest(secret, path, identity) })
  assert.equal(result.status, 403); assert.doesNotMatch(JSON.stringify(result), /should-never-show/)
})

test('old image preview preserves attachment download context from the authorized detail', async () => {
  const { createLegacyRecordHost } = require('../../integrations/legacy-record-host.cjs')
  const sourceUrl = 'https://open.feishu.cn/open-apis/drive/v1/medias/allowed/download?extra=original-context'
  const host = createLegacyRecordHost({ secret,
    loadRoles: async () => ({}), resolveRoles: () => ({ activeRole: '报价员' }),
    tenantToken: async () => 'synthetic-token', roleVersion: 8,
    readQuote: async (recordId: string) => ({ recordId, attachment: [{ fileToken: 'allowed', name: '原图.png', url: sourceUrl, extra: 'original-extra' }] }),
    preview: async (_req: unknown, res: { writeHead: (status: number, headers: object) => void; end: (buffer: Buffer) => void }, url: URL) => {
      assert.equal(url.searchParams.get('sourceUrl'), sourceUrl)
      assert.equal(url.searchParams.get('extra'), 'original-extra')
      assert.equal(url.searchParams.get('fileToken'), 'allowed')
      assert.equal(url.searchParams.get('recordId'), 'recTest')
      res.writeHead(200, { 'content-type': 'image/png' }); res.end(Buffer.from('original-image'))
    },
  })
  const mediaPath = '/api/integrations/aibj/records/quote/recTest/images/allowed'
  let status = 0; let buffer = Buffer.alloc(0)
  await host({ method: 'GET', headers: { 'x-aibj-assertion': signLegacyReadRequest(secret, mediaPath, identity) } }, {
    writeHead(value: number) { status = value }, end(value: Buffer) { buffer = value },
  }, new URL(mediaPath, 'https://old.invalid'))
  assert.equal(status, 200); assert.equal(buffer.toString(), 'original-image')
})
