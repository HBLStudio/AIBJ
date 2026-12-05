import assert from 'node:assert/strict'
import test from 'node:test'
import { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { TEST_RECORD_OWNER_UNION_ID } from '../../shared/test-records.js'
import { loadProgressRows } from './production-progress-query.js'
import { summarizeProductionProgress } from './production-progress-schedule.js'
import { deliverProductionProgress } from './production-progress-delivery.js'
import { backfillProgressStarts } from './production-progress-history.js'
import { queueProgressTarget } from './production-progress-targets.js'
import fs from 'node:fs/promises'
import { buildProgressWorkbook } from './production-progress-workbook.js'
import { adminJobVisibleSql } from './test-record-admin-job-sql.js'
import ExcelJS from 'exceljs'

const connectionString = process.env.TEST_DATABASE_URL
test('production progress migrated database: timing, real filtering, grouping, current delivery and history', { skip: !connectionString }, async t => {
  assert.equal(process.env.AIBJ_TEST_MODE, '1')
  const target = new URL(connectionString!)
  assert.ok(['127.0.0.1', 'localhost'].includes(target.hostname) && /test/.test(target.pathname))
  const pool = new Pool({ connectionString, max: 3, statement_timeout: 15000 })
  t.after(() => pool.end())
  const config = { ...loadConfig({ NODE_ENV: 'test' }), PRODUCTION_PROGRESS_ENABLED: true,
    FEISHU_PRODUCTION_PROGRESS_CHAT_ID: 'oc_progress_test', PRODUCTION_PROGRESS_REQUIREMENTS_SOURCE: 'follower' as const }
  const now = new Date('2026-11-16T02:00:00Z')
  const date = '2026-11-16'
  for (const name of ['跟单甲', '跟单乙']) await pool.query('INSERT INTO users (name, feishu_union_id, is_active) VALUES ($1, $2, true)', [name, `on_${name}`])
  let serial = 0
  async function order(type = '大货', options: { days?: number; requirements?: string; businessRequirements?: string; stage?: string; handler?: string | null } = {}) {
    const quote = (await pool.query('INSERT INTO quotes DEFAULT VALUES RETURNING id')).rows[0].id
    const po = (await pool.query(`INSERT INTO production_orders
      (quote_id, quote_version, create_method, order_type, workflow_status, handler_union_id, payload)
      VALUES ($1, 1, 'manual', $2, '待合同下单', $3, $4) RETURNING id`, [quote, type,
      options.handler === undefined ? 'on_跟单甲' : options.handler,
      { followerSku: `PROGRESS-${serial++}`, followerRequirements: options.requirements ?? '', ...(options.businessRequirements === undefined ? {} : { productionRequirements: options.businessRequirements }), orderQuantity: 0, productionFlow: 'local', needsCadConfirmation: false }])).rows[0].id
    const pq = (await pool.query(`INSERT INTO production_quotes (source_base_token, source_table_id, feishu_record_id, production_order_id, contract_status)
      VALUES ('progress-test', 'progress-test', $1, $2, '未下发') RETURNING id`, [`rec${po}`, po])).rows[0].id
    await pool.query("UPDATE production_quotes SET contract_status = '已下发' WHERE id = $1", [pq])
    await pool.query('UPDATE production_orders SET workflow_status = $2 WHERE id = $1', [po, options.stage ?? '待提交样品图'])
    if (options.days !== undefined) await pool.query(`UPDATE production_progress_starts SET started_at = $2::date - ($3::int * interval '1 day') + interval '12 hours' WHERE production_order_id = $1`, [po, date, options.days])
    return { po, pq }
  }
  await t.test('capture requires the real combined state; ordinary saves and reassignment preserve start, but re-entry resets it', async () => {
    const { po } = await order()
    const start = (await pool.query('SELECT started_at FROM production_progress_starts WHERE production_order_id=$1', [po])).rows[0].started_at
    assert.ok(start instanceof Date)
    await pool.query("UPDATE production_orders SET handler_union_id='on_跟单乙', payload=payload || '{\"supplier\":\"供应商甲\"}' WHERE id=$1", [po])
    await pool.query("UPDATE production_orders SET workflow_status='待合同下单' WHERE id=$1", [po])
    await pool.query("UPDATE production_orders SET workflow_status='待提交样品图' WHERE id=$1", [po])
    const restarted = (await pool.query('SELECT started_at FROM production_progress_starts WHERE production_order_id=$1', [po])).rows[0].started_at
    assert.ok(restarted instanceof Date)
    assert.ok(restarted > start, 're-entering the target node starts a new clock')
    const mold = await order('大货', { stage: '待提交模具影像' })
    assert.equal((await pool.query('SELECT * FROM production_progress_starts WHERE production_order_id=$1', [mold.po])).rowCount, 0)
    await pool.query("UPDATE production_orders SET workflow_status='待提交样品图' WHERE id=$1", [mold.po])
    assert.equal((await pool.query('SELECT * FROM production_progress_starts WHERE production_order_id=$1', [mold.po])).rowCount, 1)
  })
  const sample14 = await order('样品', { days: 14 })
  const sample15 = await order('样品', { days: 15 })
  const bulk9 = await order('大货', { days: 9 })
  const bulk10 = await order('大货', { days: 10 })
  const special = await order('样品', { days: 6, requirements: '倒模好的银胚' })
  const businessOnly = await order('样品', { days: 6, businessRequirements: '喷蜡出' })
  await order('样品', { days: 5, requirements: '喷蜡出' })
  const excluded: string[] = []
  for (const [column, value] of [['shipped', '已发货'], ['workflow_status', '已完成'], ['void_status', '作废'], ['remake_result', '确认退货'], ['handler_union_id', null]] as const) {
    const { po } = await order('大货', { days: 30 })
    excluded.push(po)
    await pool.query(`UPDATE production_orders SET ${column}=$2 WHERE id=$1`, [po, value])
  }
  const privateOrder = await order('大货', { days: 30 })
  excluded.push(privateOrder.po)
  await pool.query(`UPDATE production_orders SET payload=payload || jsonb_build_object('testRecordOwnerUnionId', $2::text) WHERE id=$1`, [privateOrder.po, TEST_RECORD_OWNER_UNION_ID])
  await t.test('due rows are inclusive, exact keywords advance the threshold, real completion and private scope are excluded', async () => {
    const rows = await loadProgressRows(pool, date, 'follower')
    assert.deepEqual(rows.map(row => row.id).sort(), [sample15.po, bulk10.po, special.po].sort())
    assert.ok(!rows.some(row => [sample14.po, bulk9.po, businessOnly.po, ...excluded].includes(row.id)))
    const businessRows = await loadProgressRows(pool, date, 'business')
    assert.ok(businessRows.some(row => row.id === businessOnly.po), 'the business source remains independently selectable')
    assert.ok(!businessRows.some(row => row.id === special.po), 'follower requirements do not leak into the business source')
  })
  await t.test('projected display fields retain current zero, cleared quantity and legacy newline quantity without loading unrelated media', async () => {
    const saved = (await pool.query('SELECT payload FROM production_orders WHERE id=$1', [bulk10.po])).rows[0].payload
    const orderedAt = Date.parse('2026-11-01T01:00:00Z')
    const cases = [
      { values: { orderQuantity: 0, fields: { 下单数量: 99 } }, expected: '0' },
      { values: { orderQuantity: null, fields: { 下单数量: 99 } }, expected: '' },
      { values: { orderQuantity: '', fields: { 下单数量: 99 } }, expected: '' },
      { values: { fields: { 下单数量: 0 } }, expected: '0' },
      { values: { fields: { '下单\n数量': '7' } }, expected: '7' },
    ]
    try {
      for (const { values, expected } of cases) {
        const payload = { ...saved, ...values, fields: { ...values.fields, 采购下单完成的时间: orderedAt, 无关影像: 'must not be loaded' } }
        if (!Object.hasOwn(values, 'orderQuantity')) delete payload.orderQuantity
        await pool.query('UPDATE production_orders SET payload=$2 WHERE id=$1', [bulk10.po, payload])
        const rows = await loadProgressRows(pool, date, 'follower', { orderIds: [bulk10.po] })
        assert.equal(rows.length, 1)
        assert.deepEqual(Object.keys(rows[0]!.payload).sort(), Object.hasOwn(values, 'orderQuantity') ? ['fields', 'orderQuantity'] : ['fields'])
        assert.equal(Object.hasOwn(rows[0]!.payload.fields as object, '无关影像'), false)
        const book = new ExcelJS.Workbook()
        await book.xlsx.load(await buildProgressWorkbook(date, rows) as never)
        assert.equal(book.worksheets[0]!.getCell('D5').value, expected)
        assert.equal(book.worksheets[0]!.getCell('A5').value, '2026-11-01')
      }
    } finally { await pool.query('UPDATE production_orders SET payload=$2 WHERE id=$1', [bulk10.po, saved]) }
  })
  await t.test('daily summary reads once, persists individual and group references, and repeated checks enqueue no duplicates', async () => {
    assert.equal((await summarizeProductionProgress(pool, config, date, now)).queued, 2)
    assert.equal((await summarizeProductionProgress(pool, config, date, now)).queued, 0)
    const deliveries = await pool.query('SELECT * FROM production_progress_deliveries WHERE summary_date=$1', [date])
    assert.equal(deliveries.rowCount, 2)
    assert.equal((await pool.query('SELECT * FROM production_progress_delivery_items')).rowCount, 6)
  })
  await t.test('delivery rechecks after upload, removes finished/reassigned/private rows and successful retries do not send again', async () => {
    const delivery = (await pool.query("SELECT id FROM production_progress_deliveries WHERE recipient_type='union_id'")).rows[0].id
    let uploads = 0, sends = 0
    const transport = {
      upload: async () => {
        uploads++
        if (uploads === 1) {
          await pool.query("UPDATE production_orders SET shipped='已发货' WHERE id=$1", [sample15.po])
          await pool.query("UPDATE production_orders SET handler_union_id='on_跟单乙' WHERE id=$1", [bulk10.po])
        }
        return 'file_test'
      },
      send: async (_config: unknown, type: string, recipient: string, _key: string, uuid: string) => {
        sends++
        assert.equal(type, 'union_id'); assert.equal(recipient, 'on_跟单甲'); assert.equal(uuid, `aibj-ppr-${delivery}`)
        return 'message_test'
      },
    }
    await deliverProductionProgress(pool, config, delivery, { now, transport })
    await deliverProductionProgress(pool, config, delivery, { now, transport })
    assert.equal(uploads, 2); assert.equal(sends, 1)
    const reassigned = (await pool.query("SELECT id FROM production_progress_deliveries WHERE recipient_type='union_id' AND recipient_id='on_跟单乙'")).rows[0].id
    await deliverProductionProgress(pool, config, reassigned, { now, transport: {
      upload: async () => 'file_new_follower', send: async (_config, _type, recipient) => { assert.equal(recipient, 'on_跟单乙'); return 'new_follower_receipt' },
    } })
    assert.equal((await pool.query('SELECT status FROM production_progress_deliveries WHERE id=$1', [reassigned])).rows[0].status, 'sent')
    const group = (await pool.query("SELECT id FROM production_progress_deliveries WHERE recipient_type='chat_id'")).rows[0].id
    await pool.query("UPDATE production_orders SET shipped='已发货' WHERE id=ANY($1::uuid[])", [[bulk10.po, special.po]])
    await deliverProductionProgress(pool, config, group, { now, transport: { upload: async () => { throw new Error('empty must not upload') }, send: async () => { throw new Error('empty must not send') } } })
    assert.equal((await pool.query('SELECT status FROM production_progress_deliveries WHERE id=$1', [group])).rows[0].status, 'empty')
  })
  await t.test('history missing evidence is recorded once without guessing an order or contract date', async () => {
    const { po } = await order('样品', { stage: '待提交模具影像' })
    const result = await backfillProgressStarts(pool)
    assert.ok(result.missing >= 1)
    assert.equal((await pool.query('SELECT source FROM production_progress_starts WHERE production_order_id=$1', [po])).rows[0].source, 'missing')
    assert.equal((await backfillProgressStarts(pool)).checked, 0)
  })
  await t.test('unknown receipt beyond the remote deduplication window stops blind resend', async () => {
    const delivery = (await pool.query(`INSERT INTO production_progress_deliveries
      (summary_date, recipient_type, recipient_id, first_send_attempt_at) VALUES ($1, 'union_id', 'on_unknown_receipt', $2) RETURNING id`, [date, new Date(now.getTime() - 51 * 60000)])).rows[0].id
    await assert.rejects(deliverProductionProgress(pool, config, delivery, { now, transport: {
      upload: async () => { throw new Error('must not upload') }, send: async () => { throw new Error('must not resend') },
    } }), /receipt_uncertain/)
    assert.equal((await pool.query('SELECT status FROM production_progress_deliveries WHERE id=$1', [delivery])).rows[0].status, 'uncertain')
    await assert.rejects(deliverProductionProgress(pool, config, delivery, { now }), /receipt_uncertain/, 'an unknown receipt must never be reported as recovered success')
  })
  await t.test('historical first start replaces a newly observed re-entry before first backfill', async () => {
    const { po, pq } = await order('样品')
    const contract = (await pool.query("INSERT INTO supplier_contracts (production_quote_id, supplier_name, status) VALUES ($1, '历史供应商', '已下发') RETURNING id", [pq])).rows[0].id
    await pool.query(`INSERT INTO audit_logs (action, entity_type, entity_id, before_value, after_value, source, created_at)
      VALUES ('production_order.confirm_supplier', 'production_order', $1, '{"status":"待确认供应商","orderType":"样品"}',
        '{"workflow_status":"待合同下单","orderType":["样品"]}', 'web', '2026-10-01T02:00:00Z'),
      ('contract.export', 'supplier_contract', $2, '{"status":"未下发"}', '{"status":"已下发"}', 'web', '2026-10-02T02:00:00Z')`, [po, contract])
    // Model events already committed when the feature is installed.
    await pool.query('UPDATE production_progress_observation_epoch SET visible_snapshot=pg_current_snapshot()')
    await backfillProgressStarts(pool)
    const start = (await pool.query('SELECT started_at, source, history_checked FROM production_progress_starts WHERE production_order_id=$1', [po])).rows[0]
    assert.equal(start.started_at.toISOString(), '2026-10-02T02:00:00.000Z')
    assert.equal(start.source, 'history'); assert.equal(start.history_checked, true)
  })
  await t.test('empty recipient reactivation gets a fresh queue generation, including A to B to A', async () => {
    const { po } = await order('大货', { days: 10 })
    await queueProgressTarget(pool, '2026-11-17', 'union_id', 'on_跟单甲', [po])
    const a = (await pool.query("SELECT id FROM production_progress_deliveries WHERE summary_date='2026-11-17' AND recipient_id='on_跟单甲'")).rows[0].id
    await pool.query("UPDATE production_progress_deliveries SET status='empty' WHERE id=$1", [a])
    await pool.query("UPDATE jobs SET status='completed' WHERE payload->>'deliveryId'=$1", [a])
    await queueProgressTarget(pool, '2026-11-17', 'union_id', 'on_跟单甲', [po])
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM jobs WHERE payload->>'deliveryId'=$1 AND status='pending'", [a])).rows[0].n, 1)
  })
  await t.test('post-installation audit transaction time never overwrites an accurate observed start', async () => {
    const { po, pq } = await order('样品')
    const contract = (await pool.query("INSERT INTO supplier_contracts (production_quote_id, supplier_name, status) VALUES ($1, '未来供应商', '已下发') RETURNING id", [pq])).rows[0].id
    const before = (await pool.query('SELECT started_at FROM production_progress_starts WHERE production_order_id=$1', [po])).rows[0].started_at.toISOString()
    await pool.query(`INSERT INTO audit_logs (action, entity_type, entity_id, before_value, after_value, source, created_at)
      SELECT 'contract.export', 'supplier_contract', $1, '{"status":"未下发"}', '{"status":"已下发"}', 'web', started_at + interval '1 microsecond'
        FROM production_progress_observation_epoch`, [contract])
    await backfillProgressStarts(pool)
    assert.equal((await pool.query('SELECT started_at FROM production_progress_starts WHERE production_order_id=$1', [po])).rows[0].started_at.toISOString(), before)
  })
  await t.test('a transaction begun before installation but committed afterward cannot masquerade as old history', async () => {
    const { po, pq } = await order('样品')
    const contract = (await pool.query("INSERT INTO supplier_contracts (production_quote_id, supplier_name, status) VALUES ($1, '跨界供应商', '已下发') RETURNING id", [pq])).rows[0].id
    const before = (await pool.query('SELECT started_at FROM production_progress_starts WHERE production_order_id=$1', [po])).rows[0].started_at.toISOString()
    const waiting = await pool.connect()
    try {
      await waiting.query('BEGIN'); await waiting.query('SELECT pg_current_xact_id()')
      await pool.query('UPDATE production_progress_observation_epoch SET visible_snapshot=pg_current_snapshot()')
      await waiting.query(`INSERT INTO audit_logs (action, entity_type, entity_id, before_value, after_value, source, created_at)
        VALUES ('production_order.confirm_supplier', 'production_order', $1, '{"status":"待确认供应商"}',
          '{"workflow_status":"待合同下单","orderType":["样品"]}', 'web', '2026-10-01T02:00:00Z'),
          ('contract.export', 'supplier_contract', $2, '{"status":"未下发"}', '{"status":"已下发"}', 'web', '2026-10-02T02:00:00Z')`, [po, contract])
      await waiting.query('COMMIT')
    } finally { await waiting.query('ROLLBACK'); waiting.release() }
    await backfillProgressStarts(pool)
    assert.equal((await pool.query('SELECT started_at FROM production_progress_starts WHERE production_order_id=$1', [po])).rows[0].started_at.toISOString(), before)
  })
  await t.test('rows added to the same recipient while uploading are included in the regenerated file', async () => {
    const first = await order('大货', { days: 10 }), second = await order('大货', { days: 10 })
    await queueProgressTarget(pool, date, 'union_id', 'on_new_manifest', [first.po])
    await pool.query("INSERT INTO users (name, feishu_union_id, is_active) VALUES ('新跟单', 'on_new_manifest', true)")
    await pool.query("UPDATE production_orders SET handler_union_id='on_new_manifest' WHERE id=ANY($1::uuid[])", [[first.po, second.po]])
    const id = (await pool.query("SELECT id FROM production_progress_deliveries WHERE recipient_id='on_new_manifest'")).rows[0].id
    const counts: number[] = []
    await deliverProductionProgress(pool, config, id, { now, transport: {
      upload: async (_config, filename) => {
        counts.push(Number(filename.match(/_(\d+)条/)![1]))
        if (counts.length === 1) await queueProgressTarget(pool, date, 'union_id', 'on_new_manifest', [second.po])
        return 'manifest_file'
      }, send: async () => 'manifest_receipt',
    } })
    assert.deepEqual(counts, [1, 2])
  })
  await t.test('operations diagnostics follow every delivery item and protect a later private-test association', async () => {
    const { po } = await order('大货', { days: 10 })
    await queueProgressTarget(pool, date, 'union_id', 'on_diagnostic', [po])
    const delivery = (await pool.query("SELECT id FROM production_progress_deliveries WHERE recipient_id='on_diagnostic'")).rows[0].id
    const visible = async () => (await pool.query(`SELECT ${adminJobVisibleSql('j')} AS visible FROM jobs j WHERE j.payload->>'deliveryId'=$1`, [delivery])).rows[0].visible
    assert.equal(await visible(), true)
    await pool.query("UPDATE production_orders SET payload=payload || jsonb_build_object('testRecordOwnerUnionId',$2::text) WHERE id=$1", [po, TEST_RECORD_OWNER_UNION_ID])
    assert.equal(await visible(), false)
  })
  await t.test('candidate query and plan on 12000 synthetic production records', async () => {
    const quote = (await pool.query('SELECT id FROM quotes LIMIT 1')).rows[0].id
    await pool.query(`INSERT INTO production_orders (quote_id, quote_version, create_method, order_type, workflow_status, handler_union_id, payload, created_at)
      SELECT $1, 1, 'manual', '大货', CASE WHEN n<=10000 THEN '已完成' ELSE '待提交样品图' END, 'on_跟单甲',
        jsonb_build_object('productionFlow','local','followerSku','CAPACITY-' || n, 'orderQuantity', 1),
        '2026-01-01'::date + ((n / 3000)::int * interval '1 day')
      FROM generate_series(1,12000) n`, [quote])
    await pool.query(`INSERT INTO production_progress_starts (production_order_id, started_at, source, history_checked)
      SELECT id, '2026-11-01T04:00:00Z', 'history', true FROM production_orders WHERE payload->>'followerSku' LIKE 'CAPACITY-%'`)
    // Keep the real isolation/business triggers enabled; prepare large fixtures in bounded batches.
    for (let offset = 0; offset < 12000; offset += 500) {
      await pool.query(`INSERT INTO production_quotes (source_base_token, source_table_id, feishu_record_id, production_order_id, contract_status)
        SELECT 'progress-capacity', 'progress-capacity', 'rec' || id, id, '已下发'
        FROM production_orders WHERE payload->>'followerSku' LIKE 'CAPACITY-%' ORDER BY id LIMIT 500 OFFSET $1`, [offset])
    }
    await pool.query('ANALYZE production_orders'); await pool.query('ANALYZE production_progress_starts'); await pool.query('ANALYZE production_quotes')
    let queryText = '', params: unknown[] = []
    const query = async (text: string, values: unknown[]) => { queryText = text; params = values; return pool.query(text, values) }
    const started = performance.now()
    const rows = await loadProgressRows({ query } as never, date, 'follower')
    const elapsedMs = performance.now() - started
    assert.equal(rows.filter(row => row.sku.startsWith('CAPACITY-')).length, 2000)
    const plan = await pool.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${queryText}`, params)
    const fileStarted = performance.now()
    const workbook = await buildProgressWorkbook(date, rows)
    const workbookMs = performance.now() - fileStarted
    await fs.writeFile('output/production-progress-capacity.json', JSON.stringify({ syntheticProductionRecords: 12000, syntheticRelatedQuotes: 12000, expectedActive: 2000, returned: rows.length, elapsedMs, workbookMs, workbookBytes: workbook.length, plan: plan.rows[0]['QUERY PLAN'] }, null, 2))
    console.log(`Synthetic 12000 production records and 12000 related quotes, active 2000, single batch query ${elapsedMs.toFixed(1)}ms`)
  })
})
