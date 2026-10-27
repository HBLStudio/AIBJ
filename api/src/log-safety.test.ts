import assert from 'node:assert/strict'
import test from 'node:test'
import { redactUrl, serializeError, serializeRequest } from './log-safety.js'

test('redacts OAuth and credential query values while retaining safe query filters', () => {
  const url = redactUrl('/api/auth/feishu/callback?code=synthetic-code&state=synthetic-state&tenant=public')
  assert.doesNotMatch(url, /synthetic-(?:code|state)/)
  assert.match(url, /tenant=public/)
  assert.match(url, /code=%5BREDACTED%5D/)
  assert.match(url, /state=%5BREDACTED%5D/)
})

test('sanitizes error URLs without dropping the error correlation context', () => {
  const serialized = serializeError(new Error('callback failed: /api/auth/feishu/callback?code=synthetic-code&state=synthetic-state'))
  assert.doesNotMatch(serialized.message, /synthetic-(?:code|state)/)
  assert.match(serialized.message, /REDACTED/)
})

test('request serializer retains method, path and remote address', () => {
  assert.deepEqual(
    serializeRequest({ method: 'GET', url: '/api/auth/feishu/callback?code=synthetic-code', socket: { remoteAddress: '127.0.0.1' } }),
    { method: 'GET', url: '/api/auth/feishu/callback?code=%5BREDACTED%5D', remoteAddress: '127.0.0.1' },
  )
})

test('redacts database URL credentials and credential query aliases', () => {
  const safe = redactUrl('postgresql://synthetic-user:synthetic-password@localhost/aibj?sslmode=require&client_secret=synthetic-secret&accessToken=synthetic-token')
  assert.doesNotMatch(safe, /synthetic-(?:user|password|secret|token)/)
  assert.match(safe, /localhost\/aibj/)
  assert.match(safe, /sslmode=require/)
})

test('redacts standalone authorization, cookies and quoted password assignments in errors', () => {
  for (const message of [
    'upstream failed Authorization: Bearer synthetic-token',
    'upstream failed Cookie: sid=synthetic-session; csrf=synthetic-cookie',
    'connection failed password="synthetic password with spaces"',
    'provider failed app_secret=synthetic-secret',
    'provider failed {"app_secret":"synthetic-secret","Cookie":"sid=synthetic-session; csrf=synthetic-cookie"}',
  ]) {
    const safe = serializeError(Object.assign(new Error(message), { code: 'EUPSTREAM' }))
    assert.doesNotMatch(JSON.stringify(safe), /synthetic/)
    assert.equal(safe.code, 'EUPSTREAM')
    assert.match(safe.message, /REDACTED/)
  }
})

test('redacts URL fragment credentials and encoded sensitive keys', () => {
  const safe = redactUrl('https://example.invalid/callback?%61ccess_token=synthetic-query&state=synthetic-state#access_token=synthetic-fragment&safe=public')
  assert.doesNotMatch(safe, /synthetic/)
  assert.match(safe, /safe=public/)
})
