import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import cookie from '@fastify/cookie'
import multipart from '@fastify/multipart'
import Fastify from 'fastify'
import { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { registerProductionWorkspaceRoutes } from './production-order-workspace.js'

const isolatedUrl = process.env.AIBJ_TEST_MODE === '1' && process.env.NODE_ENV === 'test' ? process.env.DATABASE_URL : undefined

test('production workspace keeps only completed voids in the void view, including direct void', { skip: !isolatedUrl }, async (context) => {
  const url = new URL(isolatedUrl!)
  assert.equal(url.hostname, '127.0.0.1')
  assert.match(url.pathname, /^\/aibj_ci_[0-9a-f]{16}$/)
  const dataDir = process.env.BUSINESS_DATA_DIR
  assert.ok(dataDir)
  const pool = new Pool({ connectionString: isolatedUrl, statement_timeout: 7_000 })
  const app = Fastify()
  context.after(async () => { await app.close(); await pool.end() })
  const config = loadConfig({ NODE_ENV: 'test', FEISHU_APP_ID: 'production-void-view-test', FEISHU_APP_SECRET: 'test', PRODUCTION_WORKSPACE_TEST_ONLY: 'false', BUSINESS_DATA_DIR: dataDir })
  await app.register(cookie)
  await app.register(multipart)
  await registerProductionWorkspaceRoutes(app, config, pool)

  async function person(unionId: string, role: string) {
    const session = randomUUID()
    const user = await pool.query<{ id: string }>('INSERT INTO users (name, feishu_union_id) VALUES ($1, $1) RETURNING id', [unionId])
    await pool.query('INSERT INTO role_assignments (user_id, role_id) SELECT $1, id FROM roles WHERE code = $2', [user.rows[0]!.id, role])
    await pool.query("INSERT INTO auth_sessions (id, union_id, name, expires_at) VALUES ($1, $2, $2, now() + interval '1 hour')", [session, unionId])
    return { unionId, session }
  }
  const sales = await person('void-view-sales', 'sales')
  const follower = await person('void-view-follower', 'order_follower')
  const design = await person('void-view-design', 'design_dev')
  const other = await person('void-view-other', 'sales')
  const tag = 'VOIDVIEW-' + randomUUID().slice(0, 8)

  async function order(sku: string, status: string, options: { owner?: string; follower?: string; draft?: string; voidStatus?: string; remake?: string; deleted?: boolean } = {}) {
    const id = randomUUID()
    await pool.query(
      "INSERT INTO production_orders (id, salesperson_union_id, handler_union_id, create_method, payload, sku, order_type, workflow_status, void_status, remake_result, deleted_at) VALUES ($1, $2, $3, 'manual', $4, $5, '样品', $6, $7, $8, CASE WHEN $9 THEN now() END)",
      [id, options.owner ?? sales.unionId, options.follower ?? null, { ...(options.draft ? { handlerId: options.draft } : {}), remark: '保留备注', orderQuantity: 0 }, tag + '-' + sku, status, options.voidStatus ?? null, options.remake ?? null, options.deleted ?? false],
    )
    return id
  }
  const direct = await order('DIRECT', '待指派跟单员', { draft: follower.unionId })
  const requested = await order('REQUESTED', '工费确认中', { follower: follower.unionId })
  const designed = await order('DESIGN', '待确认供应商', { owner: design.unionId, follower: design.unionId })
  const legacy = await order('LEGACY', '待确认供应商', { voidStatus: '作废' })
  const returned = await order('RETURNED', '已作废', { voidStatus: '作废', remake: '确认退货' })
  const open = await order('OPEN', '待确认供应商')
  await order('DELETED', '已作废', { voidStatus: '作废', deleted: true })

  const root = '/api/production-workspace'
  const headers = (session: string) => ({ cookie: config.AUTH_SESSION_COOKIE + '=' + session })
  const get = (path: string, session = sales.session) => app.inject({ method: 'GET', url: root + path, headers: headers(session) })
  const read = async <T>(path: string, session = sales.session) => {
    const result = await get(path, session)
    assert.equal(result.statusCode, 200, result.body)
    return result.json<T>()
  }
  const post = async <T = unknown>(path: string, payload: Record<string, unknown>, session = sales.session) => {
    const result = await app.inject({ method: 'POST', url: root + path, headers: headers(session), payload })
    assert.equal(result.statusCode, 200, result.body)
    return result.json<T>()
  }
  const list = (params = '', session = sales.session) => read<{
    records: { id: string }[]; total: number; summary: Record<string, number>; categories: Record<string, number>
  }>('?query=' + tag + params, session)
  const ids = (result: Awaited<ReturnType<typeof list>>) => result.records.map(record => record.id).sort()

  assert.deepEqual(ids(await list()), [direct, requested, returned, open].sort())
  assert.deepEqual(ids(await list('&view=void')), [legacy])
  assert.equal((await get('/' + direct, follower.session)).statusCode, 404)
  await post('/' + requested + '/actions', { action: 'void', reason: '取消生产' })
  assert.deepEqual(ids(await list('&view=void_pending', follower.session)), [requested])
  assert.ok(ids(await list()).includes(requested))
  assert.deepEqual(ids(await list('&view=void')), [legacy])

  await post('/' + direct + '/actions', { action: 'void' })
  const confirmationUrl = root + '/' + requested + '/actions'
  const confirmationHeaders = headers(follower.session)
  const withoutScreenshot = await app.inject({ method: 'POST', url: confirmationUrl, headers: confirmationHeaders, payload: { action: 'confirm_void' } })
  assert.equal(withoutScreenshot.statusCode, 400, withoutScreenshot.body)
  assert.equal(withoutScreenshot.json().error, 'production_order_supplier_screenshot_required')
  const screenshot = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jryIAAAAASUVORK5CYII=', 'base64')
  const form = new FormData()
  form.set('payload', JSON.stringify({ action: 'confirm_void' }))
  form.set('confirmationImages', new Blob([Uint8Array.from(screenshot)], { type: 'image/png' }), tag + '.png')
  const encoded = new Response(form)
  const confirmed = await app.inject({ method: 'POST', url: confirmationUrl,
    headers: { ...confirmationHeaders, 'content-type': encoded.headers.get('content-type')! }, payload: Buffer.from(await encoded.arrayBuffer()),
  })
  assert.equal(confirmed.statusCode, 200, confirmed.body)
  const screenshotAsset = await pool.query<{ storage_path: string }>('SELECT storage_path FROM file_assets WHERE original_name = $1', [tag + '.png'])
  assert.equal(screenshotAsset.rows.length, 1)
  assert.deepEqual(await readFile(path.join(dataDir, screenshotAsset.rows[0]!.storage_path)), screenshot)
  await post('/' + designed + '/actions', { action: 'void', reason: '设计取消' }, design.session)
  const regular = await list('&category=sample_order')
  assert.deepEqual(ids(regular), [returned, open].sort())
  assert.equal(regular.total, 2)
  assert.equal(regular.summary.all, 2)
  assert.equal(regular.summary.void, 3)
  assert.equal(regular.summary.void_pending, 0)
  assert.equal(regular.categories.sample_order, 2)
  assert.deepEqual(ids(await list('&view=supplier')), [open])
  assert.deepEqual(ids(await list('&view=returned')), [returned])
  assert.deepEqual(ids(await list('&view=void', design.session)), [designed])
  assert.deepEqual(ids(await list('&view=void', follower.session)), [requested])
  assert.deepEqual(ids(await list('&view=void', other.session)), [])
  assert.equal((await get('/' + direct, follower.session)).statusCode, 404)
  assert.deepEqual(ids(await list('&view=void')), [direct, requested, legacy].sort())

  for (const [view, expected] of [['all', [returned, open]], ['void', [direct, requested, legacy]]] as const) {
    const selected: string[] = []
    let cursor = ''
    do {
      const page = await read<{ ids: string[]; total: number; nextAfterId: string | null }>('?query=' + tag + '&view=' + view + '&idsOnly=1&idsPageSize=1' + (cursor ? '&afterId=' + cursor : ''))
      assert.equal(page.total, expected.length)
      selected.push(...page.ids)
      assert.ok(selected.length <= expected.length)
      cursor = page.nextAfterId ?? ''
    } while (cursor)
    assert.deepEqual(selected.sort(), [...expected].sort())
  }

  const detail = await read<{ status: string; canResubmit: boolean; payload: { remark: string } }>('/' + direct)
  assert.equal(detail.status, '已作废')
  assert.equal(detail.canResubmit, true)
  assert.equal(detail.payload.remark, '保留备注')
  const original = (await pool.query('SELECT deleted_at, void_confirmed_at, handler_union_id FROM production_orders WHERE id = $1', [direct])).rows[0]
  assert.equal(original.deleted_at, null)
  assert.ok(original.void_confirmed_at instanceof Date)
  assert.equal(original.handler_union_id, null)
  const resubmitted = await post<{ id: string }>('/' + direct + '/resubmit', { idempotencyKey: randomUUID() })
  const fresh = (await pool.query('SELECT workflow_status, handler_union_id, payload FROM production_orders WHERE id = $1', [resubmitted.id])).rows[0]
  assert.equal(fresh.workflow_status, '待指派跟单员')
  assert.equal(fresh.handler_union_id, follower.unionId)
  assert.equal(fresh.payload.orderQuantity, 0)
  assert.equal((await get('/' + resubmitted.id, follower.session)).statusCode, 404)
  assert.deepEqual(ids(await list('&view=void')), [direct, requested, legacy].sort())
})
