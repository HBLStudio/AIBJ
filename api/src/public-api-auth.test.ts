import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import { resolveExternalApiIdentity } from './public-api-auth.js'

const token = 'public-api-test-token-0123456789abcdef'

function config(publicTokens?: string) {
  return loadConfig({
    NODE_ENV: 'test',
    ...(publicTokens === undefined ? {} : { PUBLIC_QUOTE_API_TOKENS: publicTokens }),
  })
}

function request(authorization?: string) {
  return { headers: { ...(authorization ? { authorization } : {}) } }
}

test('rejects malformed external-token configuration without querying users', async () => {
  let queries = 0
  const pool = { query: async () => { queries += 1; return { rows: [] } } }
  const result = await resolveExternalApiIdentity(request(`Bearer ${token}`), config('{'), pool as never)
  assert.deepEqual(result, { error: 'public_api_configuration_invalid' })
  assert.equal(queries, 0)
})

test('rejects duplicate external app names and tokens as invalid configuration', async () => {
  const entries = [
    { app: 'partner-a', token, unionId: 'union-a' },
    { app: 'partner-a', token: `${token}-other`, unionId: 'union-b' },
  ]
  const result = await resolveExternalApiIdentity(request(`Bearer ${token}`), config(JSON.stringify(entries)), { query: async () => ({ rows: [] }) } as never)
  assert.deepEqual(result, { error: 'public_api_configuration_invalid' })
})

test('rejects an invalid bearer token before querying the bound user', async () => {
  let queries = 0
  const pool = { query: async () => { queries += 1; return { rows: [] } } }
  const result = await resolveExternalApiIdentity(request('Bearer wrong'), config(JSON.stringify([
    { app: 'partner-a', token, unionId: 'union-a' },
  ])), pool as never)
  assert.deepEqual(result, { error: 'invalid_bearer_token' })
  assert.equal(queries, 0)
})

test('rejects a token whose bound active user is missing or disabled', async () => {
  let queriedUnionId: unknown
  const pool = {
    query: async (_sql: string, params: unknown[]) => {
      queriedUnionId = params[0]
      return { rows: [] }
    },
  }
  const result = await resolveExternalApiIdentity(request(`Bearer ${token}`), config(JSON.stringify([
    { app: 'partner-a', token, unionId: 'union-disabled' },
  ])), pool as never)
  assert.deepEqual(result, { error: 'api_identity_unavailable' })
  assert.equal(queriedUnionId, 'union-disabled')
})

test('returns only the active user bound to the matching token', async () => {
  const pool = {
    query: async (_sql: string, params: unknown[]) => {
      assert.equal(params[0], 'union-a')
      return { rows: [{ id: 'user-a', name: '业务员甲' }] }
    },
  }
  const result = await resolveExternalApiIdentity(request(`Bearer ${token}`), config(JSON.stringify([
    { app: 'partner-a', token, unionId: 'union-a' },
  ])), pool as never)
  assert.deepEqual(result, {
    app: 'partner-a',
    user: { userId: 'user-a', unionId: 'union-a', name: '业务员甲' },
  })
})
