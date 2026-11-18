import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import multipart from '@fastify/multipart'
import { makePng } from '../../shared/test-image-bytes.js'
import { registerLegacyRecordRoutes } from './legacy-record-routes.js'
import { registerPublicQuoteApi } from './public-quote-api.js'
import { quoteCreationFingerprint } from './quote-create-routes.js'
import { projectNotificationToFeishu } from './feishu-notification-projection.js'
import { sendBusinessNotification } from './feishu-business-notifications.js'
import { sendQuoteReviewNotification, sendQuoteUrgentNotification } from './feishu-notifications.js'
import { sendLaborSubmitReviewNotification, sendLaborUrgentNotification, sendLaborOrderCreatedNotification, sendLaborOutcomeNotification } from './labor-feishu-notifications.js'
import { writeNotification } from './notification-writer.js'
import { handleNotificationJob } from '../../worker/src/notification-jobs.js'
import { bypassFixture, marked, other, owner, postgresOnly, seedExports, seedRecords, uuid } from '../test-helpers/test-record-bypass.js'

async function grantArchiveRead(client: Parameters<typeof seedRecords>[0]) {
  // These cases test isolation after ordinary reading access is authorized.
  // Operations permission alone no longer authorizes the saved business file.
  await client.query(`INSERT INTO permission_policies(role_code,workspace,action_key,effect)
    VALUES('super_admin','contract','workspace.access','allow')`)
  await client.query("UPDATE production_quotes SET labor_status='审核通过'")
  // The shared legacy fixture predates archive content identity checks. Clone
  // the migrated asset structure locally rather than inventing a new column.
  await client.query(`ALTER TABLE file_assets RENAME TO old_archive_file_assets;
    CREATE TEMP TABLE file_assets (LIKE public.file_assets INCLUDING DEFAULTS)`)
  const bytes = Buffer.from('private-test-archive')
  await client.query(`INSERT INTO file_assets(id,storage_path,content_type,original_name,byte_size,sha256,access_scope,deleted_at)
    SELECT id,storage_path,COALESCE(content_type,'application/octet-stream'),COALESCE(original_name,'归档.xlsx'),
      $1,$2,'contract_export',deleted_at FROM old_archive_file_assets`,
  [bytes.length, createHash('sha256').update(bytes).digest('hex')])
}

test('ordinary operations searches exclude marked quotes, labor and contracts even for the owner', postgresOnly, async t => {
  const { client, request } = await bypassFixture(t)
  await seedRecords(client)
  for (const who of [owner, other]) {
    const response = await request('/api/admin/records?q=Bypass', who)
    assert.equal(response.statusCode, 200, response.body)
    const records = response.json().records
    assert.equal(records.length, 6)
    assert.ok(records.every((r: { recordId: string }) => r.recordId !== 'recBypass11'))
    assert.equal((await request('/api/admin/records?q=recBypass11', who)).json().records.length, 0)
  }
})

for (const kind of ['quote', 'labor', 'contract']) test(`direct ${kind} timelines protect marked and inherited test records from another administrator`, postgresOnly, async t => {
  const { client, request } = await bypassFixture(t)
  await seedRecords(client)
  const path = `/api/admin/records/${kind}/recBypass11/timeline`
  assert.equal((await request(path)).statusCode, 404)
  const mine = await request(path, owner)
  assert.equal(mine.statusCode, 200, mine.body)
  const formal = await request(`/api/admin/records/${kind}/recBypass10/timeline`)
  assert.equal(formal.statusCode, 200, formal.body)
  await client.query("UPDATE auth_sessions SET acting_as_role='super_admin' WHERE union_id=$1", [other])
  assert.equal((await request(path)).statusCode, 404)
})

test('archive list totals, pages and searches exclude a whole mixed batch for everyone', postgresOnly, async t => {
  const { client, request } = await bypassFixture(t)
  await seedRecords(client); await seedExports(client)
  for (const who of [owner, other]) {
    const first = await request('/api/admin/exports?limit=1', who)
    assert.equal(first.statusCode, 200, first.body)
    assert.equal(first.json().total, 2)
    const second = await request('/api/admin/exports?limit=1&page=2', who)
    assert.equal(second.json().total, 2)
    assert.equal(second.json().page, 2)
    assert.ok([...first.json().items, ...second.json().items].every(row => row.id !== uuid(61)))
    assert.equal((await request('/api/admin/exports?q=recBypass11', who)).json().total, 0)
  }
})

test('direct archive bytes are available only to the real owner when any item is test, including deleted contracts', postgresOnly, async t => {
  const { client, request } = await bypassFixture(t)
  await seedRecords(client); await seedExports(client)
  await grantArchiveRead(client)
  assert.equal((await request(`/api/admin/exports/${uuid(61)}/file`)).statusCode, 404)
  const mine = await request(`/api/admin/exports/${uuid(61)}/file`, owner)
  assert.equal(mine.statusCode, 200, mine.body)
  assert.equal(mine.body, 'private-test-archive')
  assert.equal((await request(`/api/admin/exports/${uuid(60)}/file`)).statusCode, 200)
  await client.query('UPDATE supplier_contracts SET deleted_at=now() WHERE id=$1', [uuid(51)])
  assert.equal((await request(`/api/admin/exports/${uuid(61)}/file`)).statusCode, 404)
})

test('a formal contract timeline cannot reveal a mixed test archive or its download link', postgresOnly, async t => {
  const { client, request } = await bypassFixture(t)
  await seedRecords(client); await seedExports(client)
  const response = await request('/api/admin/records/contract/recBypass10/timeline')
  assert.equal(response.statusCode, 200, response.body)
  assert.deepEqual(response.json().events.map((e: { id: string }) => e.id), [uuid(60)])
})

for (const entry of ['timeline', 'archive']) test(`${entry} requests recheck records that become test while the response is being prepared`, postgresOnly, async t => {
  const { client, pool, request } = await bypassFixture(t)
  await seedRecords(client); await seedExports(client)
  if (entry === 'archive') await grantArchiveRead(client)
  const query = pool.query.bind(pool)
  let timelineChanged = false
  let archiveChanged = false
  pool.query = (async (sql: string, values?: unknown[]) => {
    const result = await query(sql, values)
    if (!timelineChanged && sql.includes('FROM quotes q') && values?.[0] === 'recBypass10') {
      timelineChanged = true
      await client.query('UPDATE quotes SET payload=$1 WHERE id=$2', [marked, uuid(10)])
    }
    if (!archiveChanged && sql.includes('a.storage_path') && sql.includes('FROM contract_export_records')) {
      archiveChanged = true
      await client.query('UPDATE production_quotes SET payload=$1 WHERE id=$2', [marked, uuid(20)])
    }
    return result
  }) as typeof pool.query
  const url = entry === 'timeline' ? '/api/admin/records/quote/recBypass10/timeline' : `/api/admin/exports/${uuid(60)}/file`
  assert.equal((await request(url)).statusCode, 404)
})

test('parent markers, duplicate display names and missing operations permission never bypass ownership', postgresOnly, async t => {
  const { client, request } = await bypassFixture(t)
  await seedRecords(client); await seedExports(client)
  await grantArchiveRead(client)
  await client.query('UPDATE production_quotes SET payload=$1 WHERE id=$2', [marked, uuid(20)])
  await client.query("UPDATE users SET name='黄彬琳' WHERE feishu_union_id=$1", [other])
  for (const kind of ['labor', 'contract']) assert.equal((await request(`/api/admin/records/${kind}/recBypass10/timeline`)).statusCode, 404)
  assert.equal((await request(`/api/admin/exports/${uuid(60)}/file`)).statusCode, 404)
  assert.equal((await request(`/api/admin/exports/${uuid(60)}/file`, owner)).statusCode, 200)
  await client.query("UPDATE permission_policies SET is_published=false WHERE workspace='operations'")
  assert.equal((await request(`/api/admin/exports/${uuid(60)}/file`, owner)).statusCode, 403)
})

for (const kind of ['quote', 'labor']) test(`the ${kind} legacy bridge checks isolation for bodies and images and rechecks after upstream returns`, postgresOnly, async t => {
  const { client, pool, app, config, request } = await bypassFixture(t)
  await seedRecords(client)
  await client.query(`UPDATE quotes SET payload=payload || jsonb_build_object('fields',jsonb_build_object('旧系统ID',feishu_record_id))`)
  let reads = 0
  let changeDuringRead = false
  await registerLegacyRecordRoutes(app, config, pool, {
    readRecord: async (_c, k, recordId) => {
      reads++
      if (changeDuringRead) {
        const table = kind === 'quote' ? 'quotes' : 'production_quotes'
        await client.query(`UPDATE ${table} SET payload=payload || $1::jsonb WHERE feishu_record_id=$2`, [marked, recordId])
      }
      return { kind: k, recordId, fields: [{ label: 'SKU', value: '0' }], images: [] }
    },
    readImage: async () => { reads++; return { buffer: Buffer.from('private-image'), contentType: 'image/png' } },
  })
  for (const suffix of ['', '/images/file-token']) {
    const denied = await request(`/api/legacy-records/${kind}/recBypass11${suffix}`)
    assert.equal(denied.statusCode, 404, denied.body)
  }
  assert.equal(reads, 0)
  assert.equal((await request(`/api/legacy-records/${kind}/recBypass11`, owner)).statusCode, 200)
  changeDuringRead = true
  assert.equal((await request(`/api/legacy-records/${kind}/recBypass10`)).statusCode, 403)
})

test('migrated labor schema has snapshot but no payload, and isolation follows only the production quote parent', postgresOnly, async t => {
  const { client, request } = await bypassFixture(t)
  const columns = await client.query(`SELECT attname FROM pg_attribute
    WHERE attrelid='pg_temp.labor_fee_confirmations'::regclass AND attnum>0 AND NOT attisdropped`)
  assert.ok(columns.rows.some(row => row.attname === 'snapshot'))
  assert.ok(columns.rows.every(row => row.attname !== 'payload'))
  await seedRecords(client); await seedExports(client)
  await grantArchiveRead(client)
  await client.query('UPDATE labor_fee_confirmations SET snapshot=$1 WHERE id=$2', [marked, uuid(40)])
  await client.query('UPDATE supplier_contracts SET payload=$1 WHERE id=$2', [marked, uuid(50)])
  const found = await request('/api/admin/records?q=recBypass10')
  assert.equal(found.statusCode, 200, found.body)
  assert.equal(found.json().records.length, 3)
  assert.equal((await request(`/api/admin/exports/${uuid(60)}/file`)).statusCode, 200)
})

test('inbox bodies, unread totals, search, cursors and read endpoints exclude tests for every recipient without deleting notices', postgresOnly, async t => {
  const { client, request } = await bypassFixture(t)
  await seedRecords(client)
  for (const who of [owner, other]) {
    for (const [index, type, n] of [[0, 'quote', 11], [1, 'production_order', 31], [2, 'labor_fee_confirmation', 41], [3, 'supplier_contract', 51], [4, 'quote', 10]] as const) {
      await client.query(`INSERT INTO notifications(id,recipient_union_id,notification_type,entity_type,entity_id,title)
        VALUES($1,$2,'action.failure',$3,$4,$5)`, [uuid(100 + index + (who === owner ? 10 : 0)), who, type, uuid(n), index < 4 ? '测试私密正文' : '正式通知'])
    }
    const first = await request('/api/notifications?limit=1', who)
    assert.equal(first.statusCode, 200, first.body)
    assert.equal(first.json().unreadCount, 1)
    assert.equal(first.json().notifications.length, 1)
    assert.equal(first.json().notifications[0].title, '正式通知')
    assert.equal(first.json().nextCursor, null)
    for (const role of ['workspace_reader', 'workspace_editor']) {
      await client.query('UPDATE auth_sessions SET acting_as_role=$2 WHERE union_id=$1', [who, role])
      const scoped = await request('/api/notifications', who)
      assert.equal(scoped.statusCode, 200, scoped.body)
      assert.equal(scoped.json().unreadCount, 1)
      assert.equal(scoped.json().notifications.length, 1)
    }
    const searched = await request('/api/notifications?' + new URLSearchParams({ query: '测试私密正文', unread: 'true' }), who)
    assert.equal(searched.json().notifications.length, 0)
    const hidden = uuid(who === owner ? 110 : 100)
    assert.equal((await request(`/api/notifications/${hidden}`, who)).statusCode, 404)
    assert.equal((await request(`/api/notifications/${hidden}/read`, who, 'POST')).statusCode, 404)
    assert.equal((await request('/api/notifications/read-all', who, 'POST')).json().updatedCount, 1)
    assert.equal((await client.query('SELECT read_at FROM notifications WHERE id=$1', [hidden])).rows[0].read_at, null)
  }
  assert.equal((await client.query('SELECT count(*) FROM notifications')).rows[0].count, '10')
})

test('new common notices retain persistence semantics but remain hidden and undelivered for other test recipients', postgresOnly, async t => {
  const { client, pool, request, config } = await bypassFixture(t)
  await seedRecords(client)
  const input = { recipientUnionId: other, notificationType: 'action.success', title: '保存成功', entityId: uuid(11), dedupeKey: 'blocked', deliveryChannel: 'feishu' as const }
  const id = await writeNotification(pool, input)
  assert.ok(id)
  assert.equal((await request('/api/notifications')).json().unreadCount, 0)
  assert.equal(await sendBusinessNotification(pool, config, id), null)
  const ownerId = await writeNotification(pool, { ...input, recipientUnionId: owner })
  const formalId = await writeNotification(pool, { ...input, entityId: uuid(10), dedupeKey: 'formal' })
  assert.ok(ownerId); assert.ok(formalId)
  for (const allowedId of [ownerId, formalId]) {
    await client.query("UPDATE notifications SET feishu_message_id='existing-allowed-receipt' WHERE id=$1", [allowedId])
    assert.equal(await sendBusinessNotification(pool, config, allowedId), 'existing-allowed-receipt')
  }
  assert.equal((await request('/api/notifications', owner)).json().unreadCount, 0)
  assert.equal((await client.query('SELECT count(*) FROM notifications')).rows[0].count, '3')
})

test('operations notification logs exclude test bodies and totals even for the owner', postgresOnly, async t => {
  const { client, request } = await bypassFixture(t)
  await seedRecords(client)
  for (const n of [10, 11, 12]) await client.query(`INSERT INTO notifications(id,recipient_union_id,notification_type,entity_type,entity_id)
    VALUES($1,$2,'quote.submit_review','quote',$3)`, [uuid(100 + n), other, uuid(n)])
  for (const who of [owner, other]) {
    const first = await request('/api/admin/logs?category=notification&limit=1', who)
    assert.equal(first.statusCode, 200, first.body)
    assert.equal(first.json().total, 2)
    const page = await request('/api/admin/logs?category=notification&limit=1&page=2', who)
    assert.equal(page.json().total, 2)
    assert.ok([...first.json().items, ...page.json().items].every(row => row.id !== uuid(111)))
  }
})

test('historical local test origin alone does not hide formal records or their notifications', postgresOnly, async t => {
  const { client, request } = await bypassFixture(t)
  await seedRecords(client)
  for (const [table, n] of [['quotes', 10], ['production_quotes', 20], ['production_orders', 30]] as const) {
    await client.query(`UPDATE ${table} SET payload='{"origin":"test"}'::jsonb WHERE id=$1`, [uuid(n)])
  }
  assert.equal((await request('/api/admin/records?q=recBypass10')).json().records.length, 3)
  await client.query(`INSERT INTO notifications(id,recipient_union_id,notification_type,entity_type,entity_id)
    VALUES($1,$2,'action.success','production_order',$3)`, [uuid(200), other, uuid(30)])
  const notices = await request('/api/notifications')
  assert.equal(notices.statusCode, 200, notices.body)
  assert.equal(notices.json().unreadCount, 1)
  assert.equal(notices.json().notifications[0].id, uuid(200))
})

for (const [type, entityType, n, send] of [
  ['quote.submit_review', 'quote', 11, sendQuoteReviewNotification],
  ['quote.urgent', 'quote', 11, sendQuoteUrgentNotification],
  ['labor.submit_review', 'labor_fee_confirmation', 41, sendLaborSubmitReviewNotification],
  ['labor.urgent', 'labor_fee_confirmation', 41, sendLaborUrgentNotification],
  ['labor.order_created', 'labor_fee_confirmation', 41, sendLaborOrderCreatedNotification],
  ['labor.approve', 'labor_fee_confirmation', 41, sendLaborOutcomeNotification],
  ['production.comment', 'production_order', 31, sendBusinessNotification],
] as const) test(`queued ${type} delivery cannot send test content or urgency to another recipient`, postgresOnly, async t => {
  const { client, pool, config } = await bypassFixture(t)
  await seedRecords(client)
  await client.query(`INSERT INTO notifications(id,recipient_union_id,notification_type,entity_type,entity_id,feishu_image_key)
    VALUES($1,$2,$3,$4,$5,'already-cached-image')`, [uuid(100), other, type, entityType, uuid(n)])
  let externalCalls = 0
  t.mock.method(globalThis, 'fetch', async () => { externalCalls++; throw new Error('external_send_must_not_happen') })
  for (const receipt of [null, 'already-sent-before-isolation']) {
    await client.query("UPDATE notifications SET feishu_message_id=$2,feishu_status='pending' WHERE id=$1", [uuid(100), receipt])
    assert.equal(await send(pool, config, uuid(100)), null)
  }
  assert.equal(externalCalls, 0)
  const notice = (await client.query('SELECT feishu_status,feishu_message_id FROM notifications WHERE id=$1', [uuid(100)])).rows[0]
  assert.equal(notice.feishu_status, 'not_applicable')
  assert.equal(notice.feishu_message_id, 'already-sent-before-isolation')
})

test('public creation replay cannot expose a quote subsequently marked as test to another API identity', postgresOnly, async t => {
  const { client, pool, config, app } = await bypassFixture(t)
  await seedRecords(client)
  await client.query("INSERT INTO roles VALUES($1,'sales')", [uuid(4)])
  await client.query("INSERT INTO permission_policies(role_code,workspace,action_key,effect) VALUES('sales','quotation','workspace.access','allow')")
  await client.query('INSERT INTO role_assignments(user_id,role_id) VALUES($1,$2)', [uuid(2), uuid(4)])
  await client.query(`CREATE TEMP TABLE quote_creation_requests(idempotency_key text PRIMARY KEY,owner_union_id text,request_fingerprint text,quote_ids uuid[] DEFAULT '{}')`)
  const image = { filename: 'product.png', mimetype: 'image/png', buffer: makePng(64, 64) }
  const product = { description: '戒指', material: 'S925', style: '戒指', customer: '客户', sku: '0', images: [image], cadImages: [] }
  await client.query('INSERT INTO quote_creation_requests VALUES($1,$2,$3,$4)', ['replay', other, quoteCreationFingerprint([product]), [uuid(10), uuid(11)]])
  const token = 'a'.repeat(40)
  config.PUBLIC_QUOTE_API_TOKENS = JSON.stringify([{ app: 'isolated-partner', token, unionId: other }])
  await app.register(multipart)
  await registerPublicQuoteApi(app, config, pool)
  const form = new FormData()
  form.append('product', new Blob([new Uint8Array(image.buffer)], { type: image.mimetype }), image.filename)
  form.append('products', JSON.stringify([{ ...product, images: undefined, cadImages: undefined, imageFields: ['product'], cadImageFields: [] }]))
  const wire = new Request('http://localhost', { method: 'POST', body: form })
  const response = await app.inject({ method: 'POST', url: '/api/public/quotes',
    headers: { authorization: `Bearer ${token}`, 'idempotency-key': 'replay', 'content-type': wire.headers.get('content-type')! },
    payload: Buffer.from(await wire.arrayBuffer()) })
  assert.equal(response.statusCode, 200, response.body)
  assert.deepEqual(response.json().records.map((r: { localId: string }) => r.localId), [uuid(10)])
})

test('test notification projection never writes private content into the shared external notification table, including owner notifications', postgresOnly, async t => {
  const { client, pool, config } = await bypassFixture(t)
  await seedRecords(client)
  config.FEISHU_ROLE_BASE_TOKEN = 'isolated-base'
  let externalCalls = 0
  t.mock.method(globalThis, 'fetch', async () => { externalCalls++; throw new Error('external_projection_must_not_happen') })
  for (const who of [owner, other]) {
    await client.query(`INSERT INTO notifications(id,recipient_union_id,notification_type,entity_type,entity_id)
      VALUES($1,$2,'quote.return','quote',$3)`, [uuid(who === owner ? 200 : 201), who, uuid(11)])
    assert.equal(await projectNotificationToFeishu(pool, config, uuid(who === owner ? 200 : 201)), null)
  }
  assert.equal(externalCalls, 0)
})

test('actual worker dispatch suppresses every test business notification without removing notices, jobs or outbox records', postgresOnly, async t => {
  const { client, pool, config } = await bypassFixture(t)
  await seedRecords(client)
  await client.query(`DROP TABLE pg_temp.outbox_messages;
    CREATE TEMP TABLE outbox_messages(id uuid PRIMARY KEY,status text,last_error text,processed_at timestamptz)`)
  let externalCalls = 0
  t.mock.method(globalThis, 'fetch', async () => { externalCalls++; throw new Error('external_dispatch_must_not_happen') })
  const cases = [
    ['quote.submit_review', 'quote', 11, 'quote.submit_review'],
    ['quote.urgent', 'quote', 11, 'quote.urgent'],
    ['quote.comment', 'quote', 11, 'quote.comment'],
    ['quote.recognition_success', 'quote', 11, 'quote.recognition_success'],
    ['quote.status', 'quote', 11, 'quote.approve'],
    ['production.text', 'production_order', 31, 'production.confirm_order'],
    ['production.comment', 'production_order', 31, 'production.comment'],
    ['labor.comment', 'labor_fee_confirmation', 41, 'labor.comment'],
    ['labor.submit_review', 'labor_fee_confirmation', 41, 'labor.submit_review'],
    ['labor.urgent', 'labor_fee_confirmation', 41, 'labor.urgent'],
    ['labor.order_created', 'labor_fee_confirmation', 41, 'labor.order_created'],
    ['labor.approve', 'labor_fee_confirmation', 41, 'labor.approve'],
    ['labor.return', 'labor_fee_confirmation', 41, 'labor.return'],
    ['labor.return_to_follower', 'labor_fee_confirmation', 41, 'labor.return_to_follower'],
    ['labor.supplier_contract', 'labor_fee_confirmation', 41, 'labor.supplier_contract'],
    ['quote.recognition_timeout', 'quote', 11, 'quote.recognition_timeout'],
  ] as const
  for (const [index, [suffix, entityType, n, notificationType]] of cases.entries()) {
    const id = uuid(500 + index)
    const outboxId = uuid(600 + index)
    const type = `feishu.notification.${suffix}`
    await client.query(`INSERT INTO notifications(id,recipient_union_id,notification_type,entity_type,entity_id)
      VALUES($1,$2,$3,$4,$5)`, [id, other, notificationType, entityType, uuid(n)])
    await client.query("INSERT INTO outbox_messages(id,status) VALUES($1,'pending')", [outboxId])
    await client.query("INSERT INTO jobs(id,job_type,status,payload) VALUES($1,$2,'pending',$3)", [id, type, { notificationId: id, outboxId }])
    const job = (await client.query('SELECT job_type,payload FROM jobs WHERE id=$1', [id])).rows[0]
    assert.equal(await handleNotificationJob(pool, config, job, job.payload), true, type)
    assert.equal((await client.query('SELECT feishu_status FROM notifications WHERE id=$1', [id])).rows[0].feishu_status, 'not_applicable', type)
    assert.equal((await client.query('SELECT status FROM outbox_messages WHERE id=$1', [outboxId])).rows[0].status, 'completed', type)
  }
  assert.equal(externalCalls, 0)
  for (const table of ['notifications', 'jobs', 'outbox_messages']) {
    assert.equal(Number((await client.query(`SELECT count(*) FROM ${table}`)).rows[0].count), cases.length)
  }
})
