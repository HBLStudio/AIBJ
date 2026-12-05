import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { loadConfig } from '../../shared/config.js'
import { registerPublicProjectApi } from './public-project-api.js'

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
