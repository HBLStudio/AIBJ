import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiError, fetchWithTimeout, requestBlob, requestJson } from './apiClient'
import { sessionRecovery } from './sessionRecovery'
import { checkRecoveredSession } from './sessionRecoveryCheck'

const user = { unionId: 'original', name: '测试报价员', roles: [{ code: 'quoter', name: '报价员' }], actingRoleCode: null }

test('401 starts recovery once; subsequent reads and writes are blocked until explicit same-account recovery', async (t) => {
  sessionRecovery.identify(user)
  t.after(() => { sessionRecovery.resume(user) })
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => {
    calls++
    return Response.json({ error: 'unauthenticated', requestId: 'save-expired' }, { status: 401 })
  })
  await assert.rejects(requestJson('/api/quotes/example', { method: 'PATCH' }), ApiError)
  const first = sessionRecovery.getSnapshot()
  await assert.rejects(requestJson('/api/quotes/example', { method: 'PATCH' }), ApiError)
  await assert.rejects(requestBlob('/api/contracts/export'), ApiError)
  await assert.rejects(fetchWithTimeout('/api/quotes/example'), ApiError)
  assert.equal(calls, 1)
  assert.equal(sessionRecovery.getSnapshot(), first)
  assert.equal(first?.requestId, 'save-expired')
  assert.equal(sessionRecovery.resume(user), true)
  t.mock.method(globalThis, 'fetch', async () => { calls++; return Response.json({ saved: true }) })
  assert.deepEqual(await requestJson('/api/quotes/example', { method: 'PATCH' }), { saved: true })
  assert.equal(calls, 2)
})

test('403 and external 401 do not invalidate local login', async (t) => {
  sessionRecovery.identify(user)
  t.mock.method(globalThis, 'fetch', async (input: unknown) => Response.json({ error: 'forbidden' }, { status: String(input).startsWith('https:') ? 401 : 403 }))
  await assert.rejects(requestJson('/api/quotes/example'), ApiError)
  await assert.rejects(requestJson('https://external.example/api/other'), ApiError)
  assert.equal(sessionRecovery.getSnapshot(), null)
})

test('old in-flight 401 cannot expire a newly recovered login', async (t) => {
  sessionRecovery.identify(user)
  t.after(() => { sessionRecovery.resume(user) })
  let complete = (_response: Response) => {}
  t.mock.method(globalThis, 'fetch', () => new Promise<Response>((resolve) => { complete = resolve }))
  const pending = requestJson('/api/quotes/slow')
  sessionRecovery.expire(sessionRecovery.generation(), 'first')
  sessionRecovery.resume(user)
  complete(Response.json({ error: 'unauthenticated' }, { status: 401 }))
  await assert.rejects(pending, ApiError)
  assert.equal(sessionRecovery.getSnapshot(), null)
})

test('a delayed error body cannot reopen recovery after login has already recovered', async (t) => {
  sessionRecovery.identify(user)
  t.after(() => { sessionRecovery.resume(user) })
  let finishBody = () => {}
  const response = new Response(new ReadableStream({ start(controller) {
    finishBody = () => {
      controller.enqueue(new TextEncoder().encode(JSON.stringify({ error: 'unauthenticated', requestId: 'late-body' })))
      controller.close()
    }
  } }), { status: 401 })
  t.mock.method(globalThis, 'fetch', async () => response)
  const pending = requestJson('/api/quotes/slow-body')
  await new Promise((resolve) => setImmediate(resolve))
  assert.ok(sessionRecovery.getSnapshot())
  assert.equal(sessionRecovery.resume(user), true)
  finishBody()
  await assert.rejects(pending, ApiError)
  assert.equal(sessionRecovery.getSnapshot(), null)
})

test('recovery restores the original working identity and then verifies the refreshed permission snapshot', async (t) => {
  const original = { ...user, roles: [...user.roles, { code: 'super_admin', name: '超级管理员' }], actingRoleCode: 'quoter' }
  const calls: string[] = []
  let restored = false
  t.mock.method(globalThis, 'fetch', async (input: unknown, init: RequestInit) => {
    calls.push(`${init.method ?? 'GET'} ${input}`)
    if (String(input).endsWith('/acting-role')) {
      assert.deepEqual(JSON.parse(String(init.body)), { roleCode: 'quoter' })
      restored = true
      return Response.json({ actingRoleCode: 'quoter' })
    }
    return Response.json({ user: { ...original, actingRoleCode: restored ? 'quoter' : null } })
  })
  assert.deepEqual(await checkRecoveredSession(original), original)
  assert.deepEqual(calls, ['GET /api/auth/me', 'POST /api/auth/acting-role', 'GET /api/auth/me'])
})

test('a different account never receives an identity restoration or business request', async (t) => {
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => { calls++; return Response.json({ user: { ...user, unionId: 'other' } }) })
  await assert.rejects(checkRecoveredSession({ ...user, actingRoleCode: 'quoter' }), /当前登录账号与原账号不同/)
  assert.equal(calls, 1)
})
