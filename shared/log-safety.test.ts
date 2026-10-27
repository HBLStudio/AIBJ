import assert from 'node:assert/strict'
import test from 'node:test'
import { redactLogText, redactUrl, sanitizeLogValue } from './log-safety.js'

test('preserves safe URL filters after redacting credential assignments in error text', () => {
  const safe = redactLogText('failed https://example.invalid/api?app_secret=synthetic-secret&tenant=public#safe=shown')
  assert.doesNotMatch(safe, /synthetic/)
  assert.match(safe, /tenant=public/)
  assert.match(safe, /safe=shown/)
  const cookieUrl = redactLogText('failed https://example.invalid/api?cookie=synthetic-cookie&tenant=public')
  assert.doesNotMatch(cookieUrl, /synthetic/)
  assert.match(cookieUrl, /tenant=public/)
})

test('redacts duplicate and mixed-case sensitive query keys while preserving other values', () => {
  const safe = redactUrl('/api?token=synthetic-first&token=synthetic-second&STATE=synthetic-state&safe=public&x-aibj-internal-token=synthetic-internal')
  assert.doesNotMatch(safe, /synthetic/)
  assert.match(safe, /safe=public/)
})

test('retains dates, shared references and numeric error codes in structured logs', () => {
  const metadata = { count: 0, enabled: false }
  const safe = sanitizeLogValue({ first: metadata, second: metadata, at: new Date('2026-10-27T00:00:00Z'), error: Object.assign(new Error('failed'), { code: 429 }) }) as Record<string, unknown>
  assert.deepEqual(safe.first, safe.second)
  assert.equal(safe.at, '2026-10-27T00:00:00.000Z')
  assert.equal((safe.error as { code: number }).code, 429)
  assert.equal(metadata.enabled, false)
})

test('bounds nesting and keeps __proto__ as a data field', () => {
  let deep: Record<string, unknown> = { token: 'synthetic-deep-token' }
  for (let index = 0; index < 20; index += 1) deep = { nested: deep }
  const value = JSON.parse('{"__proto__":{"token":"synthetic-proto-token"},"requestId":"request-safe"}')
  const safe = sanitizeLogValue({ deep, value })
  const text = JSON.stringify(safe)
  assert.doesNotMatch(text, /synthetic/)
  assert.match(text, /Truncated/)
  assert.match(text, /__proto__/)
  assert.match(text, /request-safe/)
})
