import assert from 'node:assert/strict'
import test from 'node:test'
import { resetFeishuMediaCachesForTests } from './feishu-media-cache.js'
import { attachmentContractFixture, duringFileRead, postgresOnly, uuid, actor, marked } from '../test-helpers/attachment-contract.js'

for (const source of ['current', 'history'] as const) {
  for (const change of ['permission', 'session', 'simulation', 'test-scope', 'assignment', 'deleted-order', 'attachment'] as const) {
    test(`${source} attachment rechecks ${change} after a real file read wait`, postgresOnly, async t => {
      const f = await attachmentContractFixture(t)
      if (change === 'assignment') await f.assign(actor, 'sales')
      const url = f.mediaUrl(source)
      const response = await duringFileRead(t, file => file === f.absolute, () => f.request(url), async () => {
        switch (change) {
          case 'permission': return f.pool.query('UPDATE role_assignments SET is_active=false WHERE user_id=$1', [uuid(1)])
          case 'session': return f.pool.query('DELETE FROM auth_sessions WHERE id=$1', [actor])
          case 'simulation': return f.pool.query("UPDATE auth_sessions SET acting_as_role='purchaser' WHERE id=$1", [actor])
          case 'test-scope': return f.pool.query('UPDATE production_orders SET payload=payload || $1::jsonb WHERE id=$2', [marked, uuid(30)])
          case 'assignment': return f.pool.query("UPDATE production_orders SET salesperson_union_id='another-person' WHERE id=$1", [uuid(30)])
          case 'deleted-order': return f.pool.query('UPDATE production_orders SET deleted_at=now() WHERE id=$1', [uuid(30)])
          case 'attachment':
            return source === 'current'
              ? f.pool.query("UPDATE production_orders SET payload='{}' WHERE id=$1", [uuid(30)])
              : f.pool.query('UPDATE audit_logs SET before_value=$1 WHERE id=$2',
                [{ productImages: [{ asset_id: uuid(82), name: '其他附件.png' }] }, uuid(90)])
        }
      })
      const expected = change === 'session' ? 401 : ['permission', 'simulation'].includes(change) ? 403 : 404
      assert.equal(response.statusCode, expected, 'a delayed response must not release previously authorized bytes')
      assert.notDeepEqual(response.rawPayload, f.original)
      assert.equal(response.headers['cache-control'], 'private, no-store')
      assert.equal(response.headers.etag, undefined)
      assert.equal(response.headers['content-disposition'], undefined)
      assert.equal((await f.request(url)).statusCode, expected, 'the waiting request and the next request agree')
    })
  }

  for (const conditional of [false, true]) {
    test(`${source} preview ${conditional ? '304' : '200'} rechecks authorization after a real cached preview read wait`, postgresOnly, async t => {
      const f = await attachmentContractFixture(t)
      const url = f.mediaUrl(source) + '?preview=thumb'
      const first = await f.request(url)
      assert.equal(first.statusCode, 200, first.body)
      assert.equal(first.headers['content-type'], 'image/webp')
      resetFeishuMediaCachesForTests()
      const headers = conditional ? { 'if-none-match': String(first.headers.etag) } : {}
      const response = await duringFileRead(t, file => String(file).includes('image-preview-cache-v1'),
        () => f.request(url, actor, headers), () => f.pool.query('DELETE FROM auth_sessions WHERE id=$1', [actor]))
      assert.equal(response.statusCode, 401, 'preview/cache waits must not return bytes or 304 after logout')
      assert.equal(response.headers.etag, undefined)
      assert.equal(response.headers['cache-control'], 'private, no-store')
    })
  }

  test(`${source} authorized original, preview and conditional response remain readable without writes`, postgresOnly, async t => {
    const f = await attachmentContractFixture(t)
    const url = f.mediaUrl(source)
    const original = await f.request(url)
    assert.equal(original.statusCode, 200, original.body)
    assert.deepEqual(original.rawPayload, f.original)
    assert.equal(original.headers['x-content-type-options'], 'nosniff')
    const preview = await f.request(url + '?preview=thumb')
    assert.equal(preview.statusCode, 200, preview.body)
    assert.equal(preview.headers['content-type'], 'image/webp')
    const conditional = await f.request(url + '?preview=thumb', actor, { 'if-none-match': String(preview.headers.etag) })
    assert.equal(conditional.statusCode, 304)
    assert.equal(conditional.rawPayload.length, 0)
    assert.deepEqual((await f.pool.query('SELECT payload FROM production_orders WHERE id=$1', [uuid(30)])).rows[0].payload, f.payload)
    assert.equal((await f.pool.query('SELECT count(*)::int AS n FROM audit_logs')).rows[0].n, 1)
  })

  test(`${source} remote attachment rechecks authorization after intercepted response body completes`, postgresOnly, async t => {
    const f = await attachmentContractFixture(t)
    f.config.FEISHU_APP_ID = 'isolated-attachment-fixture'
    f.config.FEISHU_APP_SECRET = 'non-production-fixture'
    const fileToken = 'isolated-remote-attachment'
    const payload = { productImages: [{ file_token: fileToken, name: '远程原图.png' }] }
    await f.pool.query('UPDATE production_orders SET payload=$1 WHERE id=$2', [payload, uuid(30)])
    await f.pool.query('UPDATE audit_logs SET before_value=$1 WHERE id=$2', [payload, uuid(90)])
    const entered = Promise.withResolvers<void>()
    let stream!: ReadableStreamDefaultController<Uint8Array>
    let mediaReads = 0
    // No real fetch is reachable, including authentication and fallback paths.
    t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
      const url = String(input)
      if (url.endsWith('/auth/v3/tenant_access_token/internal')) {
        return Response.json({ code: 0, tenant_access_token: 'isolated-token', expire: 3600 })
      }
      assert.equal(url, `https://open.feishu.cn/open-apis/drive/v1/medias/${fileToken}/download`)
      mediaReads++
      return new Response(new ReadableStream<Uint8Array>({
        start(controller) { stream = controller; entered.resolve() },
      }), { headers: { 'content-type': 'image/png' } })
    })
    const url = source === 'current' ? `/api/production-workspace/${uuid(30)}/images/${fileToken}` : f.mediaUrl(source)
    const pending = Promise.resolve(f.request(url))
    const timer = setTimeout(() => entered.reject(new Error('The route did not read the intercepted remote body')), 4000)
    timer.unref()
    try {
      await Promise.race([entered.promise, pending.then(response => {
        throw new Error(`Returned before the intercepted body: ${response.statusCode} ${response.body}`)
      })])
      await f.pool.query('UPDATE role_assignments SET is_active=false WHERE user_id=$1', [uuid(1)])
    } finally {
      clearTimeout(timer)
      stream?.enqueue(f.original)
      stream?.close()
    }
    const response = await pending
    assert.equal(response.statusCode, 403, response.body)
    assert.equal(mediaReads, 1)
    assert.notDeepEqual(response.rawPayload, f.original)
    assert.equal(response.headers['cache-control'], 'private, no-store')
  })
}
