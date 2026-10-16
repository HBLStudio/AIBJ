import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import {
  getTenantAccessToken,
  invalidateTenantAccessToken,
  tenantAccessTokenTtlMs,
  TENANT_TOKEN_DEFAULT_EXPIRE_SECONDS,
  TENANT_TOKEN_MIN_TTL_MS,
  TENANT_TOKEN_REFRESH_MARGIN_MS,
} from './feishu-tenant-token.js'

function testConfig() {
  return loadConfig({
    NODE_ENV: 'test',
    FEISHU_APP_ID: 'app-id',
    FEISHU_APP_SECRET: 'app-secret',
  })
}

async function withFetch(handler: (url: string) => Response | Promise<Response>, run: () => Promise<void>) {
  const original = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL) => handler(String(input))) as typeof fetch
  try {
    await run()
  } finally {
    globalThis.fetch = original
  }
}

test('tenant token ttl refreshes five minutes early and keeps a minimum lifetime', () => {
  assert.equal(tenantAccessTokenTtlMs(7200), 7200 * 1000 - TENANT_TOKEN_REFRESH_MARGIN_MS)
  assert.equal(tenantAccessTokenTtlMs(undefined), TENANT_TOKEN_DEFAULT_EXPIRE_SECONDS * 1000 - TENANT_TOKEN_REFRESH_MARGIN_MS)
  assert.equal(tenantAccessTokenTtlMs(10), TENANT_TOKEN_MIN_TTL_MS)
  assert.equal(tenantAccessTokenTtlMs(-1), TENANT_TOKEN_DEFAULT_EXPIRE_SECONDS * 1000 - TENANT_TOKEN_REFRESH_MARGIN_MS)
})

test('reuses a tenant token for the same config until it is invalidated', async () => {
  const config = testConfig()
  let calls = 0
  await withFetch((url) => {
    assert.match(url, /\/auth\/v3\/tenant_access_token\/internal$/)
    calls += 1
    return new Response(JSON.stringify({ tenant_access_token: `token-${calls}`, expire: 7200 }), { status: 200 })
  }, async () => {
    assert.deepEqual(await getTenantAccessToken(config), { tenant_access_token: 'token-1' })
    assert.deepEqual(await getTenantAccessToken(config), { tenant_access_token: 'token-1' })
    invalidateTenantAccessToken(config)
    assert.deepEqual(await getTenantAccessToken(config), { tenant_access_token: 'token-2' })
    assert.equal(calls, 2)
  })
})

test('coalesces concurrent tenant token fetches for the same config', async () => {
  const config = testConfig()
  let calls = 0
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => { release = resolve })
  await withFetch(async () => {
    calls += 1
    await gate
    return new Response(JSON.stringify({ tenant_access_token: 'shared-token', expire: 7200 }), { status: 200 })
  }, async () => {
    const first = getTenantAccessToken(config)
    const second = getTenantAccessToken(config)
    release()
    assert.deepEqual(await first, { tenant_access_token: 'shared-token' })
    assert.deepEqual(await second, { tenant_access_token: 'shared-token' })
    assert.equal(calls, 1)
  })
})

test('retries a tenant token fetch after a failed request', async () => {
  const config = testConfig()
  let calls = 0
  await withFetch(() => {
    calls += 1
    if (calls === 1) return new Response(JSON.stringify({ code: 99991663, msg: 'invalid' }), { status: 200 })
    return new Response(JSON.stringify({ tenant_access_token: 'token-ok', expire: 7200 }), { status: 200 })
  }, async () => {
    await assert.rejects(() => getTenantAccessToken(config))
    assert.deepEqual(await getTenantAccessToken(config), { tenant_access_token: 'token-ok' })
    assert.equal(calls, 2)
  })
})

test('does not reuse a tenant token across different config objects', async () => {
  const firstConfig = testConfig()
  const secondConfig = testConfig()
  let calls = 0
  await withFetch(() => {
    calls += 1
    return new Response(JSON.stringify({ tenant_access_token: `token-${calls}`, expire: 7200 }), { status: 200 })
  }, async () => {
    assert.deepEqual(await getTenantAccessToken(firstConfig), { tenant_access_token: 'token-1' })
    assert.deepEqual(await getTenantAccessToken(secondConfig), { tenant_access_token: 'token-2' })
    assert.equal(calls, 2)
  })
})
