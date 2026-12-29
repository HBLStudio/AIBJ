import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import multipart from '@fastify/multipart'
import pino from 'pino'
import { loadConfig } from '../../shared/config.js'
import { makePng } from '../../shared/test-image-bytes.js'
import { registerPublicProjectApi } from './public-project-api.js'

const token = 'a'.repeat(40)

test('versioned project creation and read-only receipts require application authentication', async () => {
  const app = Fastify()
  await registerPublicProjectApi(app, loadConfig({ NODE_ENV: 'test' }), { query: async () => { throw new Error('must not query') } } as never)
  try {
    for (const [method, url] of [['POST', '/api/public/v2/quotes'], ['POST', '/api/public/v2/labor-fee-confirmations/design-dev-orders'],
      ['GET', '/api/public/v2/creation-receipts/quote']] as const) {
      const response = await app.inject({ method, url })
      assert.equal(response.statusCode, 401, response.body)
    }
  } finally { await app.close() }
})

test('versioned project creation logs the exact authorization rejection without request content', async () => {
  const logLines: string[] = []
  const logger = pino({ level: 'warn' }, { write: (line) => { logLines.push(line) } })
  const app = Fastify({ loggerInstance: logger })
  await app.register(multipart)
  const config = loadConfig({
    NODE_ENV: 'test',
    PUBLIC_QUOTE_API_TOKENS: JSON.stringify([{ app: 'jewelry-ai', token, unionId: 'on_api_actor' }]),
    PUBLIC_PROJECT_OWNER_GRANTS: JSON.stringify([{ app: 'jewelry-ai', owners: [{ ownerUnionId: 'on_authorized_owner' }] }]),
  })
  const pool = { query: async (sql: string) => sql.includes('SELECT id, name FROM users')
    ? { rows: [{ id: 'api-actor-id', name: 'API操作身份' }] }
    : { rows: [] } }
  await registerPublicProjectApi(app, config, pool as never)
  try {
    const form = new FormData()
    form.append('context', JSON.stringify({
      contractVersion: 'project-owner-v1', ownerUnionId: 'on_ungranted_owner',
      recordScope: 'regular', sourceProjectId: 'diagnostic-project',
    }))
    form.append('products', JSON.stringify([{
      sku: 'DIAGNOSTIC-SKU', description: '隔离测试', material: 'S925', style: '戒指',
      customer: '隔离客户', imageFields: ['product'], cadImageFields: [],
    }]))
    form.append('product', new Blob([new Uint8Array(makePng(64, 64))], { type: 'image/png' }), 'product.png')
    const request = new Request('http://localhost', { method: 'POST', body: form })
    const response = await app.inject({
      method: 'POST',
      url: '/api/public/v2/quotes',
      headers: { authorization: `Bearer ${token}`, 'idempotency-key': 'diagnostic-key', 'content-type': request.headers.get('content-type')! },
      payload: Buffer.from(await request.arrayBuffer()),
    })
    assert.equal(response.statusCode, 403)
    assert.equal(response.json().error, 'owner_identity_not_allowed')
    const rejection = logLines.map((line) => JSON.parse(line)).find((entry) => entry.msg === 'Public project creation rejected')
    assert.equal(rejection?.errorCode, 'owner_identity_not_allowed')
    assert.equal(rejection?.statusCode, 403)
    assert.equal(rejection?.reqId, response.json().requestId)
    assert.equal(logLines.some((line) => /DIAGNOSTIC-SKU|on_ungranted_owner|diagnostic-project|product\.png/.test(line)), false)
  } finally { await app.close() }
})
