import assert from 'node:assert/strict'
import test from 'node:test'
import { createQuoteUrgentFixture } from '../test-support/quote-urgent.js'

const connectionString = process.env.TEST_DATABASE_URL

test('quote urgent counts once per review round on isolated PostgreSQL', { skip: !connectionString }, async (t) => {
  const f = await createQuoteUrgentFixture(t, connectionString!)
  async function ok(id: string, body?: Record<string, unknown>) {
    const response = await f.act(id, body)
    assert.equal(response.statusCode, 200, response.body)
    return response
  }
  async function snapshot(id: string) {
    return {
      quote: (await f.db.query('SELECT status, urgent_at, updated_at, version FROM quotes WHERE id = $1', [id])).rows[0],
      used: await f.used(), audits: await f.count('audit_logs'),
      notifications: await f.count('notifications'), jobs: await f.count('jobs'),
    }
  }

  await t.test('sequential clicks keep the first timestamp and create one charge and notification', async () => {
    await f.reset()
    const id = await f.quote()
    await ok(id)
    const first = await snapshot(id)
    assert.equal(first.used, 1)
    assert.equal(first.audits, 1)
    assert.equal(first.notifications, 1)
    assert.equal(first.jobs, 1)
    const repeated = await ok(id)
    assert.equal(repeated.json().alreadyUrgent, true)
    assert.deepEqual(await snapshot(id), first)
  })

  await t.test('simultaneous requests to the same quote consume once', async () => {
    await f.reset()
    const id = await f.quote()
    const results = await Promise.all(Array.from({ length: 6 }, () => f.act(id)))
    assert.ok(results.every(response => response.statusCode === 200), results.map(response => response.body).join('\n'))
    assert.equal(await f.used(), 1)
    assert.equal(await f.count('audit_logs'), 1)
    assert.equal(await f.count('notifications'), 1)
    assert.equal(await f.count('jobs'), 1)
  })

  await t.test('a request blocked behind the row lock reads the committed urgent mark', async () => {
    await f.reset()
    const id = await f.quote()
    const blocker = await f.db.connect()
    try {
      await blocker.query('BEGIN')
      await blocker.query('SELECT id FROM quotes WHERE id = $1 FOR UPDATE', [id])
      const pending = Promise.resolve(f.act(id))
      await f.waitForRowLock()
      // The request must use the value after it obtains the lock, not its earlier quote lookup.
      await blocker.query("UPDATE quotes SET urgent_at = '2026-11-10T01:00:00Z' WHERE id = $1", [id])
      await blocker.query('COMMIT')
      const result = await pending
      assert.equal(result.statusCode, 200, result.body)
      assert.equal(await f.used(), 0)
      assert.equal(await f.count('notifications'), 0)
    } finally {
      await blocker.query('ROLLBACK')
      blocker.release()
    }
  })

  await t.test('already urgent succeeds with exhausted quota or a zero limit, but new urgent is refused', async () => {
    await f.reset()
    const id = await f.quote()
    await ok(id)
    await ok(await f.quote())
    const before = await snapshot(id)
    await ok(id)
    await f.db.query("UPDATE system_settings SET value = '0'")
    await ok(id)
    const denied = await f.act(await f.quote())
    assert.equal(denied.statusCode, 409)
    assert.equal(denied.json().error, 'quote_urgent_daily_limit')
    assert.deepEqual(await snapshot(id), before)
    await f.db.query("UPDATE system_settings SET value = '2'")
  })

  await t.test('urgent submission and later direct urgent share the same charge', async () => {
    await f.reset()
    const id = await f.quote('business_confirmation')
    await ok(id, { action: 'submit_review', urgent: true, targetUnionId: 'on_quoter' })
    const before = await snapshot(id)
    await ok(id)
    assert.equal(before.used, 1)
    assert.deepEqual(await snapshot(id), before)
  })

  await t.test('return then resubmit creates a new round; transfer retains the original urgent', async () => {
    await f.reset()
    const id = await f.quote()
    await ok(id)
    await ok(id, { action: 'transfer', reason: '调整报价员', targetUnionId: 'on_quoter' })
    await ok(id)
    assert.equal(await f.used(), 1)
    await ok(id, { action: 'return', reason: '请补充资料' })
    assert.equal((await snapshot(id)).quote.urgent_at, null)
    await ok(id, { action: 'submit_review', targetUnionId: 'on_quoter' })
    await ok(id)
    await ok(id)
    assert.equal(await f.used(), 2)
    assert.equal(await f.count('notifications'), 4) // two urgent, transfer, submit; no self notification on return
  })

  await t.test('the existing urgent mark remains idempotent across Beijing dates and actors', async () => {
    await f.reset()
    const id = await f.quote()
    await ok(id)
    await f.db.query("UPDATE quote_urgent_daily_usage SET used_on = (timezone('Asia/Shanghai', now()))::date - 1")
    await f.db.query("UPDATE quotes SET urgent_at = '2026-11-09T01:00:00Z' WHERE id = $1", [id])
    const before = await snapshot(id)
    f.setActor('on_other')
    await ok(id)
    assert.deepEqual(await snapshot(id), before)
    f.setActor('on_sales')
  })

  await t.test('a failed write rolls back the quota and retry can succeed once', async () => {
    await f.reset()
    const id = await f.quote()
    await f.db.query("ALTER TABLE audit_logs ADD CONSTRAINT reject_urgent CHECK (action <> 'quote.urgent')")
    const failed = await f.act(id)
    assert.equal(failed.statusCode, 500)
    assert.equal(await f.used(), 0)
    assert.equal((await snapshot(id)).quote.urgent_at, null)
    await f.db.query('ALTER TABLE audit_logs DROP CONSTRAINT reject_urgent')
    await ok(id)
    await ok(id)
    assert.equal(await f.used(), 1)
    assert.equal(await f.count('notifications'), 1)
  })

  await t.test('idempotency does not bypass permissions, deleted records, or a finished review', async () => {
    await f.reset()
    const id = await f.quote()
    await ok(id)
    const before = await snapshot(id)
    f.setAllowed(false)
    const forbidden = await f.act(id)
    assert.equal(forbidden.statusCode, 403)
    f.setAllowed(true)
    await f.db.query("UPDATE quotes SET status = 'approved' WHERE id = $1", [id])
    assert.equal((await f.act(id)).statusCode, 409)
    await f.db.query('UPDATE quotes SET deleted_at = now() WHERE id = $1', [id])
    assert.equal((await f.act(id)).statusCode, 404)
    assert.equal(await f.used(), before.used)
    assert.equal(await f.count('notifications'), before.notifications)
  })
})
