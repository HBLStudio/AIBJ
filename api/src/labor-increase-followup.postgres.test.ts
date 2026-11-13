import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { Client, Pool } from 'pg'
import { enqueueIncreaseLaborNewQuoteAfterProductionSync } from './labor-increase.js'

test('real increase follow-up reuses one task and restores atomically after failure', { skip: !process.env.TEST_DATABASE_URL }, async t => {
  assert.equal(process.env.AIBJ_TEST_MODE, '1')
  const url = new URL(process.env.TEST_DATABASE_URL!)
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && /test/i.test(url.pathname))
  const schema = 'increase_followup_' + randomUUID().replaceAll('-', '')
  const admin = new Client({ connectionString: url.href })
  await admin.connect()
  await admin.query(`CREATE SCHEMA ${schema}`)
  t.after(async () => { await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end() })
  url.searchParams.set('options', '-c search_path=' + schema)
  const db = new Pool({ connectionString: url.href, max: 5 })
  t.after(() => db.end())
  await db.query(`CREATE TABLE production_orders(id uuid PRIMARY KEY,create_method text,feishu_record_id text,payload jsonb,deleted_at timestamptz);
    CREATE TABLE production_quotes(id uuid PRIMARY KEY,production_order_id uuid,production_record_id text,feishu_record_id text,
      source_production_quote_id uuid,payload jsonb,deleted_at timestamptz);
    CREATE TABLE labor_fee_confirmations(id uuid PRIMARY KEY,production_quote_id uuid,deleted_at timestamptz);
    CREATE TABLE outbox_messages(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),topic text,aggregate_type text,aggregate_id uuid,
      payload jsonb,idempotency_key text,status text DEFAULT 'pending');
    CREATE UNIQUE INDEX outbox_key ON outbox_messages(idempotency_key) WHERE idempotency_key IS NOT NULL;
    CREATE TABLE jobs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),job_type text,payload jsonb,idempotency_key text,
      available_at timestamptz,status text DEFAULT 'pending');
    CREATE UNIQUE INDEX jobs_key ON jobs(idempotency_key) WHERE idempotency_key IS NOT NULL;`)
  async function seed(options: { local?: boolean; deleted?: boolean; method?: string; completed?: boolean } = {}) {
    const orderId = randomUUID(), quoteId = randomUUID(), laborId = randomUUID()
    const recordId = 'rec-' + randomUUID()
    await db.query('INSERT INTO production_orders VALUES($1,$2,$3,$4,$5)',
      [orderId, options.method ?? 'price_increase', recordId, { increaseSyncTarget: options.local ? 'local' : 'feishu', sku: '0', remark: '' }, options.deleted ? new Date() : null])
    await db.query('INSERT INTO production_quotes VALUES($1,$2,NULL,$3,$4,$5,NULL)',
      [quoteId, orderId, options.completed ? 'rec-labor-existing' : null, randomUUID(), { source: { increase_sync_target: 'feishu' }, fields: { 工费: 0, 业务备注: '' } }])
    await db.query('INSERT INTO labor_fee_confirmations VALUES($1,$2,NULL)', [laborId, quoteId])
    return { orderId, quoteId, laborId, recordId }
  }
  async function snapshot(f: Awaited<ReturnType<typeof seed>>) {
    return (await db.query(`SELECT to_jsonb(po) AS production,to_jsonb(pq) AS quote,to_jsonb(l) AS labor
      FROM production_orders po JOIN production_quotes pq ON pq.production_order_id=po.id
      JOIN labor_fee_confirmations l ON l.production_quote_id=pq.id WHERE po.id=$1`, [f.orderId])).rows[0]
  }
  async function work(f: Awaited<ReturnType<typeof seed>>) {
    const outbox = (await db.query("SELECT * FROM outbox_messages WHERE payload->>'productionQuoteId'=$1 ORDER BY id", [f.quoteId])).rows
    const jobs = (await db.query("SELECT * FROM jobs WHERE payload->>'productionQuoteId'=$1 ORDER BY id", [f.quoteId])).rows
    return { outbox, jobs }
  }

  await t.test('concurrent and repeated calls produce one outbox and one job', async () => {
    const f = await seed()
    const before = await snapshot(f)
    await Promise.all(Array.from({ length: 4 }, () => enqueueIncreaseLaborNewQuoteAfterProductionSync(db, f.orderId, f.recordId)))
    await enqueueIncreaseLaborNewQuoteAfterProductionSync(db, f.orderId, f.recordId)
    const after = await snapshot(f)
    assert.deepEqual(after.production, before.production)
    assert.deepEqual(after.labor, before.labor)
    assert.deepEqual(after.quote, { ...before.quote, production_record_id: f.recordId })
    const tasks = await work(f)
    assert.equal(tasks.outbox.length, 1)
    assert.equal(tasks.jobs.length, 1)
    assert.equal(tasks.jobs[0].payload.outboxId, tasks.outbox[0].id)
    assert.equal(tasks.outbox[0].payload.laborId, f.laborId)
  })

  await t.test('failed job insertion rolls the link and outbox back before a successful retry', async () => {
    const f = await seed()
    const before = await snapshot(f)
    await db.query(`CREATE FUNCTION reject_followup_job() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'followup_job_failed'; END $$;
      CREATE TRIGGER reject_followup_job BEFORE INSERT ON jobs FOR EACH ROW EXECUTE FUNCTION reject_followup_job();`)
    try {
      await assert.rejects(enqueueIncreaseLaborNewQuoteAfterProductionSync(db, f.orderId, f.recordId), /followup_job_failed/)
      assert.deepEqual(await snapshot(f), before)
      assert.deepEqual(await work(f), { outbox: [], jobs: [] })
    } finally { await db.query('DROP TRIGGER reject_followup_job ON jobs; DROP FUNCTION reject_followup_job()') }
    await enqueueIncreaseLaborNewQuoteAfterProductionSync(db, f.orderId, f.recordId)
    assert.equal((await work(f)).jobs.length, 1)
  })

  for (const [label, options] of [
    ['a deleted production order', { deleted: true }],
    ['a local production route despite a stale external marker', { local: true }],
    ['a different production creation method', { method: 'manual' }],
  ] as const) await t.test(`no follow-up is created for ${label}`, async () => {
    const f = await seed(options)
    const before = await snapshot(f)
    await enqueueIncreaseLaborNewQuoteAfterProductionSync(db, f.orderId, f.recordId)
    assert.deepEqual(await snapshot(f), before)
    assert.deepEqual(await work(f), { outbox: [], jobs: [] })
  })

  await t.test('an already attached labor record does not enqueue another create', async () => {
    const f = await seed({ completed: true })
    await enqueueIncreaseLaborNewQuoteAfterProductionSync(db, f.orderId, f.recordId)
    assert.deepEqual(await work(f), { outbox: [], jobs: [] })
  })

  await t.test('a deleted labor record is not linked or recreated', async () => {
    const f = await seed()
    await db.query('UPDATE labor_fee_confirmations SET deleted_at=now() WHERE id=$1', [f.laborId])
    const before = await snapshot(f)
    await enqueueIncreaseLaborNewQuoteAfterProductionSync(db, f.orderId, f.recordId)
    assert.deepEqual(await snapshot(f), before)
    assert.deepEqual(await work(f), { outbox: [], jobs: [] })
  })

  await t.test('a stale production record number cannot replace a different saved number', async () => {
    const f = await seed()
    const before = await snapshot(f)
    await assert.rejects(enqueueIncreaseLaborNewQuoteAfterProductionSync(db, f.orderId, 'rec-stale'), /production_order_sync_record_mismatch/)
    assert.deepEqual(await snapshot(f), before)
    assert.deepEqual(await work(f), { outbox: [], jobs: [] })
  })

  await t.test('an archived existing task is preserved without creating a replacement', async () => {
    const f = await seed()
    await enqueueIncreaseLaborNewQuoteAfterProductionSync(db, f.orderId, f.recordId)
    const original = await work(f)
    await db.query("UPDATE outbox_messages SET status='archived' WHERE id=$1", [original.outbox[0].id])
    await db.query("UPDATE jobs SET status='archived' WHERE id=$1", [original.jobs[0].id])
    const archived = await work(f)
    await enqueueIncreaseLaborNewQuoteAfterProductionSync(db, f.orderId, f.recordId)
    assert.deepEqual(await work(f), archived)
  })

  for (const status of ['completed', 'dead_letter', 'archived']) {
    await t.test(`a ${status} message without its old job is not replayed`, async () => {
      const f = await seed()
      await enqueueIncreaseLaborNewQuoteAfterProductionSync(db, f.orderId, f.recordId)
      const original = await work(f)
      await db.query('UPDATE outbox_messages SET status=$2 WHERE id=$1', [original.outbox[0].id, status])
      await db.query('DELETE FROM jobs WHERE id=$1', [original.jobs[0].id])
      const retained = await work(f)
      await enqueueIncreaseLaborNewQuoteAfterProductionSync(db, f.orderId, f.recordId)
      assert.deepEqual(await work(f), retained)
    })
  }

  await t.test('a pending message missing its job restores the original task identity once', async () => {
    const f = await seed()
    await enqueueIncreaseLaborNewQuoteAfterProductionSync(db, f.orderId, f.recordId)
    const original = await work(f)
    await db.query('DELETE FROM jobs WHERE id=$1', [original.jobs[0].id])
    await enqueueIncreaseLaborNewQuoteAfterProductionSync(db, f.orderId, f.recordId)
    await enqueueIncreaseLaborNewQuoteAfterProductionSync(db, f.orderId, f.recordId)
    const restored = await work(f)
    assert.deepEqual(restored.outbox, original.outbox)
    assert.equal(restored.jobs.length, 1)
    assert.equal(restored.jobs[0].payload.outboxId, original.outbox[0].id)
    assert.equal(restored.jobs[0].idempotency_key, original.jobs[0].idempotency_key)
  })

  for (const variant of ['deleted', 'local']) {
    await t.test(`a ${variant} labor source is not linked or queued`, async () => {
      const f = await seed()
      await db.query(variant === 'deleted'
        ? 'UPDATE production_quotes SET deleted_at=now() WHERE id=$1'
        : `UPDATE production_quotes SET payload=jsonb_set(payload,'{source,increase_sync_target}','"local"') WHERE id=$1`,
      [f.quoteId])
      const before = await snapshot(f)
      await enqueueIncreaseLaborNewQuoteAfterProductionSync(db, f.orderId, f.recordId)
      assert.deepEqual(await snapshot(f), before)
      assert.deepEqual(await work(f), { outbox: [], jobs: [] })
    })
  }
})
