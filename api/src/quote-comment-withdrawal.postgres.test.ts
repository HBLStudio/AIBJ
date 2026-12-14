import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { TEST_RECORD_OWNER_FIELD, TEST_RECORD_OWNER_UNION_ID } from '../../shared/test-records.js'
import { COMMENT_WITHDRAWAL_READY_SQL, handleNotificationJob } from '../../worker/src/notification-jobs.js'
import { enqueueCommentFeishuNotifications } from './comment-notifications.js'
import { registerNotificationRoutes } from './notifications.js'
import { registerQuoteCommentRoutes } from './quote-comments.js'

const isolatedUrl = process.env.AIBJ_TEST_MODE === '1' && process.env.NODE_ENV === 'test' ? process.env.DATABASE_URL : undefined

test('real quote routes and delivery preserve withdrawal scope and original recipients', { skip: !isolatedUrl }, async t => {
  const url = new URL(isolatedUrl!)
  assert.equal(url.hostname, '127.0.0.1')
  assert.match(url.pathname, /^\/aibj_ci_[0-9a-f]{16}$/)
  const pool = new Pool({ connectionString: isolatedUrl, statement_timeout: 7_000 })
  const app = Fastify()
  t.after(async () => { await app.close(); await pool.end() })
  const config = loadConfig({ NODE_ENV: 'test', FEISHU_APP_ID: 'withdrawal-test-app', FEISHU_APP_SECRET: 'test' })
  await app.register(cookie)
  await registerQuoteCommentRoutes(app, config, pool)
  await registerNotificationRoutes(app, config, pool)
  const migration = await readFile(new URL('../../db/migrations/140_restore_admin_comment_read.sql', import.meta.url), 'utf8')
  const quoteId = randomUUID()
  const author = randomUUID(), admin = randomUUID(), viewer = randomUUID()
  const sessions = Object.fromEntries(['author', 'admin', 'viewer', 'simulation', 'pending', 'racing'].map(name => [name, randomUUID()]))
  for (const [id, name, role] of [[author, 'author', 'sales'], [admin, 'admin', 'super_admin'], [viewer, 'viewer', 'quoter'], [randomUUID(), 'pending', 'quoter'], [randomUUID(), 'racing', 'quoter']] as const) {
    await pool.query('INSERT INTO users (id, name, feishu_union_id) VALUES ($1, $2, $2)', [id, name])
    await pool.query('INSERT INTO role_assignments (user_id, role_id) SELECT $1, id FROM roles WHERE code = $2', [id, role])
    await pool.query("INSERT INTO auth_sessions (id, union_id, name, expires_at) VALUES ($1, $2, $2, now() + interval '1 hour')", [sessions[name], name])
  }
  await pool.query("INSERT INTO auth_sessions (id, union_id, name, expires_at, acting_as_role) VALUES ($1, 'admin', 'admin', now() + interval '1 hour', 'quoter')", [sessions.simulation])
  await pool.query(`INSERT INTO quotes (id, owner_id, status, payload) VALUES ($1, $2, 'quote_review', $3)`, [quoteId, author, { fields: { 业务员: [{ union_id: 'author' }], 报价员: [{ union_id: 'viewer' }] } }])
  await pool.query('INSERT INTO quote_quoter_access (quote_id, quoter_union_id, can_write) VALUES ($1, $2, true), ($1, $3, true)', [quoteId, 'viewer', 'admin'])
  const base = `/api/quotes/${quoteId}/comments`
  const headers = (name: string) => ({ cookie: `${config.AUTH_SESSION_COOKIE}=${sessions[name]}` })
  const list = (name: string) => app.inject({ method: 'GET', url: base, headers: headers(name) })
  const withdraw = (id: string, name = 'author') => app.inject({ method: 'POST', url: `${base}/${id}/withdraw`, headers: headers(name) })
  const makeComment = async (type = 'general') => {
    const id = randomUUID()
    await pool.query('INSERT INTO quote_comments (id, quote_id, author_union_id, author_name, body, comment_type) VALUES ($1, $2, $3, $3, $4, $5)', [id, quoteId, 'author', '不应出现在撤回提醒里的原评论', type])
    return id
  }
  const jobs = (id: string) => pool.query(`SELECT queued_job.job_type, queued_job.payload, ${COMMENT_WITHDRAWAL_READY_SQL} AS ready
    FROM jobs queued_job WHERE payload->>'commentId' = $1 ORDER BY id`, [id]).then(result => result.rows)
  const send = (job: Awaited<ReturnType<typeof jobs>>[number]) => handleNotificationJob(pool, config, job, job.payload)
  const projected = () => pool.query(`SELECT visible_to_union_id FROM quote_comments WHERE quote_id = $1
    AND source_key LIKE 'notification:%' AND starts_with(body, '报价评论撤回提醒') ORDER BY visible_to_union_id`, [quoteId])
    .then(result => result.rows.map(row => row.visible_to_union_id))
  const seesWithdrawalNotice = async (name: string) => {
    const response = await app.inject({ method: 'GET', url: '/api/notifications', headers: headers(name) })
    assert.equal(response.statusCode, 200, response.body)
    return response.json().notifications.some((notice: { type: string }) => notice.type === 'quote.comment_withdrawn')
  }
  const published = await makeComment()
  await enqueueCommentFeishuNotifications(pool, { kind: 'quote', authorUnionId: 'author', authorName: 'author',
    body: '不应出现在撤回提醒里的原评论', entityId: quoteId, actionUrl: `https://aibj.example/quotes/${quoteId}`, commentId: published,
    recipients: ['viewer', 'mentioned', 'pending', 'failed', 'racing'] })
  const originalJobs = await jobs(published)
  const recorded = (await pool.query('SELECT id, recipient_union_id FROM notifications WHERE entity_id = $1', [quoteId])).rows
  const original = (name: string) => recorded.find(row => row.recipient_union_id === name).id as string
  await pool.query("UPDATE notifications SET feishu_status = 'sent', feishu_message_id = 'original-receipt' WHERE id = ANY($1::uuid[])", [[original('viewer'), original('mentioned')]])
  await pool.query("UPDATE notifications SET feishu_status = 'failed' WHERE id = $1", [original('failed')])
  await pool.query("UPDATE quotes SET payload = jsonb_set(payload, '{fields,报价员}', $2::jsonb) WHERE id = $1", [quoteId, JSON.stringify([{ union_id: 'new-owner' }])])
  const deliveries: Array<{ receive_id: string; content: string }> = []
  let releaseDelivery!: () => void
  let announceDelivery!: () => void
  const blocked = new Promise<void>(resolve => { releaseDelivery = resolve })
  const sending = new Promise<void>(resolve => { announceDelivery = resolve })
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    if (String(input).includes('/auth/')) return Response.json({ code: 0, tenant_access_token: 'test-token', expire: 7200 })
    const body = JSON.parse(String(init?.body))
    if (body.receive_id === 'racing' && body.content.includes('评论内容')) { announceDelivery(); await blocked }
    deliveries.push(body)
    return Response.json({ code: 0, data: { message_id: randomUUID() } })
  })
  const sendingOriginal = send(originalJobs.find(job => job.payload.notificationId === original('racing'))!)
  const started = await Promise.race([sending.then(() => true), sendingOriginal.then(() => false)])
  assert.equal(started, true)
  try {
    assert.equal((await withdraw(published, 'admin')).statusCode, 403)
    const results = await Promise.all([withdraw(published), withdraw(published)])
    for (const response of results) assert.equal(response.statusCode, 200, response.body)
    const queued = (await jobs(published)).filter(job => job.payload.originalCommentNotificationId)
    assert.equal(queued.length, 4)
    assert.equal(queued.find(job => job.payload.originalCommentNotificationId === original('racing')).ready, false)
    assert.deepEqual(await projected(), ['mentioned', 'viewer'])
    assert.equal(await seesWithdrawalNotice('racing'), false)
    assert.equal(await seesWithdrawalNotice('viewer'), true)
  } finally { releaseDelivery(); await sendingOriginal }
  await send(originalJobs.find(job => job.payload.notificationId === original('pending'))!)
  const withdrawals = (await jobs(published)).filter(job => job.payload.originalCommentNotificationId)
  assert.ok(withdrawals.every(job => job.ready))
  for (const job of withdrawals) { await send(job); await send(job) }
  const sentWithdrawals = deliveries.filter(delivery => delivery.content.includes('评论撤回提醒'))
  assert.deepEqual(sentWithdrawals.map(delivery => delivery.receive_id).sort(), ['mentioned', 'racing', 'viewer'])
  assert.deepEqual(await projected(), ['mentioned', 'racing', 'viewer'])
  assert.equal(await seesWithdrawalNotice('racing'), true)
  assert.equal(await seesWithdrawalNotice('pending'), false)
  assert.ok(sentWithdrawals.every(delivery => !delivery.content.includes('不应出现在') && delivery.content.includes(quoteId) && /原评论时间（北京时间）：\d{4}-\d{2}-\d{2}/.test(delivery.content)))
  assert.equal(deliveries.length, 4)
  assert.equal((await withdraw(await makeComment('private'))).statusCode, 200)
  assert.equal((await pool.query("SELECT count(*)::int AS total FROM notifications WHERE notification_type = 'quote.comment_withdrawn' AND entity_id = $1", [quoteId])).rows[0].total, 4)

  const rollbackComment = await makeComment()
  await enqueueCommentFeishuNotifications(pool, { kind: 'quote', authorUnionId: 'author', authorName: 'author', body: '失败须回滚',
    entityId: quoteId, actionUrl: 'https://aibj.example', commentId: rollbackComment, recipients: ['viewer'] })
  await pool.query("UPDATE notifications SET feishu_status = 'sent', feishu_message_id = 'rollback-test-receipt' WHERE dedupe_key = $1", [`quote.comment:${rollbackComment}:viewer`])
  await pool.query(`ALTER TABLE outbox_messages ADD CONSTRAINT withdrawal_test_failure
    CHECK (NOT (payload ? 'originalCommentNotificationId' AND payload->>'commentId' = '${rollbackComment}')) NOT VALID`)
  assert.equal((await withdraw(rollbackComment)).statusCode, 500)
  assert.equal((await pool.query('SELECT withdrawn_at FROM quote_comments WHERE id = $1', [rollbackComment])).rows[0].withdrawn_at, null)
  assert.equal((await jobs(rollbackComment)).length, 1)
  await pool.query('ALTER TABLE outbox_messages DROP CONSTRAINT withdrawal_test_failure')
  assert.equal((await withdraw(rollbackComment)).statusCode, 200)
  assert.equal((await jobs(rollbackComment)).length, 2)

  await pool.query("DELETE FROM permission_policies WHERE role_code = 'super_admin' AND action_key = 'comment.private.read'")
  const shows = async (name: string) => {
    const response = await list(name)
    assert.equal(response.statusCode, 200, response.body)
    return response.json().comments.some((comment: { id: string; withdrawnAt?: string }) => comment.id === published && comment.withdrawnAt)
  }
  assert.equal(await shows('admin'), false)
  await pool.query(migration)
  assert.equal(await shows('admin'), true)
  assert.equal(await shows('author'), true)
  assert.equal(await shows('viewer'), false)
  assert.equal(await shows('simulation'), false)
  await pool.query('UPDATE quotes SET payload = payload || $2::jsonb WHERE id = $1', [quoteId, { [TEST_RECORD_OWNER_FIELD]: TEST_RECORD_OWNER_UNION_ID }])
  assert.equal((await list('admin')).statusCode, 404)
})
