import assert from 'node:assert/strict'
import test from 'node:test'
import { createLogger } from './logger.js'

test('worker logs redact nested credentials and errors without mutating the caller', (t) => {
  const output: string[] = []
  t.mock.method(process.stdout, 'write', (chunk: string) => { output.push(String(chunk)); return true })
  const context = {
    jobId: 'job-safe', recordId: 'record-safe', requestId: 'request-safe',
    headers: { Authorization: 'Bearer synthetic-token', Cookie: 'sid=synthetic-session' },
    nested: [{ appSecret: 'synthetic-secret', password: 'synthetic-password', count: 2 }],
    err: Object.assign(new Error('upstream failed /callback?code=synthetic-code'), { code: 'ETIMEOUT' }),
  }
  createLogger('worker', { workerId: 'worker-safe' }).warn('retrying', context)
  assert.equal(output.length, 1)
  assert.doesNotMatch(output[0], /synthetic/)
  const entry = JSON.parse(output[0])
  assert.equal(entry.workerId, 'worker-safe')
  assert.equal(entry.jobId, 'job-safe')
  assert.equal(entry.recordId, 'record-safe')
  assert.equal(entry.requestId, 'request-safe')
  assert.equal(entry.err.code, 'ETIMEOUT')
  assert.match(entry.err.message, /REDACTED/)
  assert.equal(entry.nested[0].count, 2)
  assert.equal(context.headers.Authorization, 'Bearer synthetic-token')
  assert.equal(context.nested[0].password, 'synthetic-password')
})

test('all logger levels sanitize their message and error arguments', (t) => {
  const output: string[] = []
  t.mock.method(process.stdout, 'write', (chunk: string) => { output.push(String(chunk)); return true })
  const logger = createLogger('worker')
  const message = 'upstream https://example.invalid/callback?state=synthetic-state'
  logger.debug(message)
  logger.info(message)
  logger.warn(message)
  logger.error(message, new Error('Authorization: Bearer synthetic-token'), { jobId: 'job-safe' })
  assert.equal(output.length, 4)
  assert.doesNotMatch(output.join(''), /synthetic/)
  const errorEntry = JSON.parse(output[3])
  assert.equal(errorEntry.error.name, 'Error')
  assert.equal(errorEntry.jobId, 'job-safe')
})

test('logging handles cycles, bigint and unreadable properties without losing correlation IDs', (t) => {
  const output: string[] = []
  t.mock.method(process.stdout, 'write', (chunk: string) => { output.push(String(chunk)); return true })
  const cyclic: Record<string, unknown> = { count: 10n }
  cyclic.self = cyclic
  Object.defineProperty(cyclic, 'unreadable', { enumerable: true, get: () => { throw new Error('synthetic-getter') } })
  const error = new Error('retry failed')
  error.cause = error
  assert.doesNotThrow(() => createLogger('worker').error('retry', error, { jobId: 'job-safe', cyclic }))
  const entry = JSON.parse(output[0])
  assert.equal(entry.jobId, 'job-safe')
  assert.equal(entry.cyclic.count, '10')
  assert.equal(entry.cyclic.self, '[Circular]')
  assert.equal(entry.cyclic.unreadable, '[Unreadable]')
  assert.equal(entry.error.cause, '[Circular]')
})
