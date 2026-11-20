import assert from 'node:assert/strict'
import test from 'node:test'
import { buildApp } from './app.js'
import { loadConfig } from '../../shared/config.js'
import { makePng } from '../../shared/test-image-bytes.js'

const token = 'a'.repeat(40)

test('public quote API rejects a missing or invalid AIBJ bearer token', async () => {
  let queries = 0
  const pool = { query: async () => { queries += 1; return { rows: [] } } }
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', PUBLIC_QUOTE_API_TOKENS: JSON.stringify([{ app: 'partner-a', token, unionId: 'u-a' }]) }), pool as never)
  const missing = await app.inject({ method: 'POST', url: '/api/public/quotes' })
  const invalid = await app.inject({ method: 'POST', url: '/api/public/quotes', headers: { authorization: 'Bearer wrong' } })
  assert.equal(missing.statusCode, 401)
  assert.deepEqual(missing.json().error, 'invalid_bearer_token')
  assert.equal(invalid.statusCode, 401)
  assert.equal(queries, 0)
  await app.close()
})

test('public quote API authenticates its own token and requires multipart payload', async () => {
  const pool = { query: async (sql: string) => sql.includes('SELECT id, name FROM users')
    ? { rows: [{ id: 'user-a', name: '业务员甲' }] }
    : { rows: [{ code: 'sales' }] } }
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', PUBLIC_QUOTE_API_TOKENS: JSON.stringify([{ app: 'partner-a', token, unionId: 'u-a' }]) }), pool as never)
  const response = await app.inject({ method: 'POST', url: '/api/public/quotes', headers: { authorization: `Bearer ${token}` } })
  assert.equal(response.statusCode, 400)
  assert.equal(response.json().error, 'multipart_required')
  await app.close()
})

test('public quote API keeps the quote permission check after shared token authentication', async () => {
  const pool = {
    query: async (sql: string) => sql.includes('SELECT id, name FROM users')
      ? { rows: [{ id: 'user-a', name: '非业务员' }] }
      : { rows: [] },
  }
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', PUBLIC_QUOTE_API_TOKENS: JSON.stringify([{ app: 'partner-a', token, unionId: 'u-a' }]) }), pool as never)
  const response = await app.inject({ method: 'POST', url: '/api/public/quotes', headers: { authorization: `Bearer ${token}` } })
  assert.equal(response.statusCode, 403)
  assert.equal(response.json().error, 'api_identity_not_allowed')
  await app.close()
})

test('public quote API rejects missing referenced CAD rather than silently dropping it', async () => {
  const pool = { query: async (sql: string) => sql.includes('SELECT id, name FROM users')
    ? { rows: [{ id: 'user-a', name: '业务员甲' }] } : { rows: [{ code: 'sales' }] } }
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', PUBLIC_QUOTE_API_TOKENS: JSON.stringify([{ app: 'partner-a', token, unionId: 'u-a' }]) }), pool as never)
  try {
    const form = new FormData()
    form.append('product', new Blob([new Uint8Array(makePng(64, 64))], { type: 'image/png' }), 'product.png')
    form.append('products', JSON.stringify([{ description: '戒指', material: 'S925', style: '戒指', customer: '客户', imageFields: ['product'], cadImageFields: ['missing-cad'] }]))
    const request = new Request('http://localhost', { method: 'POST', body: form })
    const response = await app.inject({ method: 'POST', url: '/api/public/quotes', headers: { authorization: `Bearer ${token}`, 'content-type': request.headers.get('content-type')! }, payload: Buffer.from(await request.arrayBuffer()) })
    assert.equal(response.statusCode, 400)
    assert.equal(response.json().error, 'product_cad_images_invalid')
  } finally { await app.close() }
})
