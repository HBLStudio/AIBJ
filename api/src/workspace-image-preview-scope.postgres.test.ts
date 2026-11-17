import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import cookie from '@fastify/cookie'
import Fastify from 'fastify'
import { Client, type Pool } from 'pg'
import sharp from 'sharp'
import { loadConfig } from '../../shared/config.js'
import { makePng } from '../../shared/test-image-bytes.js'
import { TEST_RECORD_OWNER_UNION_ID as owner } from '../../shared/test-records.js'
import { registerContractReadRoutes } from './contract-read.js'
import { registerLaborListRoutes } from './labor-list-routes.js'
import { registerLaborWorkspaceReadRoutes } from './labor-workspace-read-routes.js'
import { registerProductionWorkspaceRoutes } from './production-order-workspace.js'

const connectionString = process.env.TEST_DATABASE_URL
const isolated = { skip: !connectionString || process.env.AIBJ_IMAGE_SCOPE_ISOLATED !== '1' }
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const other = 'on_image_scope_other_admin'
const assetId = uuid(500)
const attachment = { asset_id: assetId, name: '产品图.png' }
const workspaces = ['production', 'labor', 'contract'] as const
type Workspace = typeof workspaces[number]
const endpoints = { production: 'production-workspace', labor: 'labor-fee-confirmations', contract: 'supplier-contracts' }
const recordId = (workspace: Workspace, index: number) => uuid(({ production: 100, labor: 300, contract: 400 })[workspace] + index)
const jobRoles = { production: 'sales', labor: 'quoter', contract: 'purchaser' }

async function fixture(t: test.TestContext, workspace: Workspace) {
  assert.equal(process.env.AIBJ_TEST_MODE, '1')
  const target = new URL(connectionString!)
  assert.equal(target.hostname, '127.0.0.1')
  assert.match(target.pathname, /^\/aibj_image_scope_test_[a-f0-9]+$/)
  const db = new Client({ connectionString, statement_timeout: 10000 })
  await db.connect()
  t.after(() => db.end())
  await db.query('SET search_path TO pg_temp')
  // Every table is copied from the actually migrated schema; no public fallback
  // is reachable by route SQL, and no invented column can make a query pass.
  for (const table of [
    'users', 'auth_sessions', 'roles', 'role_assignments', 'personnel_workspace_scopes', 'permission_policies',
    'quotes', 'quote_calculations', 'business_record_ids', 'production_orders', 'production_quotes',
    'labor_fee_confirmations', 'supplier_contracts', 'labor_save_records', 'contract_export_items', 'audit_logs', 'file_assets',
  ]) await db.query(`CREATE TEMP TABLE ${table} (LIKE public.${table} INCLUDING DEFAULTS)`)
  const columns = (await db.query(`SELECT attname FROM pg_attribute
    WHERE attrelid='pg_temp.labor_fee_confirmations'::regclass AND attnum>0 AND NOT attisdropped`)).rows.map(r => r.attname)
  assert.ok(columns.includes('snapshot'))
  assert.ok(!columns.includes('payload'), 'labor inherits the production quote mark, not an invented payload')
  for (const [index, role] of ['super_admin', 'workspace_reader', 'workspace_editor', 'sales', 'quoter', 'purchaser'].entries()) {
    await db.query('INSERT INTO roles (id, code, name) VALUES ($1, $2, $2)', [uuid(20 + index), role])
    for (const area of workspaces) await db.query(`INSERT INTO permission_policies
      (role_code, workspace, action_key, effect, is_published) VALUES ($1, $2, 'workspace.access', 'allow', true)`, [role, area])
  }
  for (const [index, who] of [owner, other].entries()) {
    await db.query(`INSERT INTO users (id, feishu_union_id, name, is_active, gray_enabled)
      VALUES ($1, $2, $2, true, false)`, [uuid(1 + index), who])
    await db.query(`INSERT INTO auth_sessions (id, union_id, name, expires_at)
      VALUES ($1, $1, $1, now() + interval '1 day')`, [who])
  }
  for (const index of [0, 1, 2, 3]) {
    const who = index < 2 ? owner : other
    const mark = index % 2 ? { testRecordOwnerUnionId: owner } : {}
    await db.query(`INSERT INTO production_orders
      (id, create_method, workflow_status, sku, order_type, salesperson_union_id, handler_union_id, payload)
      VALUES ($1, 'manual', '待提交样品图', $2, '大货', $3, $3, $4)`,
    [uuid(100 + index), `IMAGE-${index}`, who, { ...mark, productImages: [attachment] }])
    await db.query(`INSERT INTO production_quotes
      (id, feishu_record_id, production_order_id, payload, supplier_name, labor_status, contract_status,
       source_base_token, source_table_id, purchaser_union_id, effective_quoter_union_id, sync_status, source_revision)
      VALUES ($1, $2, $3, $4, '图片验收供应商', '审核通过', '未下发', 'scope-base', 'scope-table', $5, $5, 'synced', 1)`,
    [uuid(200 + index), `recIMAGE${index}`, uuid(100 + index),
      { ...mark, fields: { SKU: `IMAGE-${index}`, 产品图片: [attachment], 产品图: [attachment] } }, who])
    await db.query(`INSERT INTO labor_fee_confirmations
      (id, production_quote_id, snapshot, final_price, final_plate_fee, version, sync_status)
      VALUES ($1, $2, '{"business":"original"}', 2, 0, 1, 'synced')`, [uuid(300 + index), uuid(200 + index)])
    await db.query(`INSERT INTO supplier_contracts (id, production_quote_id, payload, status, supplier_name)
      VALUES ($1, $2, '{"business":"original"}', '未下发', '图片验收供应商')`, [uuid(400 + index), uuid(200 + index)])
  }
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-image-scope-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const original = makePng(1200, 800)
  await fs.writeFile(path.join(directory, 'image.png'), original)
  await db.query(`INSERT INTO file_assets
    (id, storage_path, content_type, original_name, byte_size, sha256, access_scope)
    VALUES ($1, 'image.png', 'image/png', '产品图.png', $2, $3, 'production')`,
  [assetId, original.length, createHash('sha256').update(original).digest('hex')])
  // A single connection keeps TEMP tables private. All SQL goes to PostgreSQL,
  // including login, policies, assignment visibility, attachment membership.
  let pending: Promise<unknown> = Promise.resolve()
  let assetReads = 0
  const query = (sql: string, values?: unknown[]) => {
    const result = pending.then(() => {
      if (sql.includes('FROM file_assets')) assetReads++
      return db.query(sql, values)
    })
    pending = result.catch(() => undefined)
    return result
  }
  const pool = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool
  const app = Fastify({ logger: false })
  t.after(() => app.close())
  await app.register(cookie)
  const config = loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'image_scope_session',
    BUSINESS_DATA_DIR: directory, PRODUCTION_WORKSPACE_TEST_ONLY: 'false' })
  if (workspace === 'production') await registerProductionWorkspaceRoutes(app, config, pool)
  else {
    await registerLaborListRoutes(app, config, pool)
    if (workspace === 'labor') await registerLaborWorkspaceReadRoutes(app, config, pool)
    else await registerContractReadRoutes(app, config, pool)
  }
  const assign = async (who: string, role: string) => {
    await db.query('UPDATE auth_sessions SET acting_as_role=NULL WHERE union_id=$1', [who])
    const userId = who === owner ? uuid(1) : uuid(2)
    await db.query('DELETE FROM role_assignments WHERE user_id=$1', [userId])
    await db.query('DELETE FROM personnel_workspace_scopes WHERE user_id=$1', [userId])
    await db.query(`INSERT INTO role_assignments (user_id, role_id, is_active)
      SELECT $1, id, true FROM roles WHERE code=$2`, [userId, role])
    if (role === 'workspace_reader' || role === 'workspace_editor') {
      for (const area of workspaces) await db.query(`INSERT INTO personnel_workspace_scopes (user_id, role_code, workspace)
        VALUES ($1, $2, $3)`, [userId, role, area])
    }
  }
  await assign(owner, 'super_admin')
  await assign(other, 'super_admin')
  const get = (url: string, who = owner, etag?: string) => app.inject({
    url, headers: { cookie: `image_scope_session=${who}`, ...(etag ? { 'if-none-match': etag } : {}) },
  })
  const image = (index: number, who = owner, etag?: string, preview = 'thumb') =>
    get(`/api/${endpoints[workspace]}/${recordId(workspace, index)}/images/${assetId}${preview ? `?preview=${preview}` : ''}`, who, etag)
  const ids = async (scope: string, expected: number[], who = owner) => {
    const response = await get(`/api/${endpoints[workspace]}?idsOnly=true&scope=${scope}`, who)
    assert.equal(response.statusCode, 200, response.body)
    assert.deepEqual(response.json().ids.sort(), expected.map(i => recordId(workspace, i)).sort())
    assert.equal(response.json().total, expected.length)
  }
  const warm = async (index: number, who = owner) => {
    const source = await image(index, who, undefined, '')
    assert.equal(source.statusCode, 200, source.body)
    assert.deepEqual(source.rawPayload, original)
    const etags: Record<string, string> = {}
    for (const size of ['thumb', 'detail']) {
      const response = await image(index, who, undefined, size)
      assert.equal(response.statusCode, 200, response.body)
      assert.equal(response.headers['content-type'], 'image/webp')
      assert.equal((await sharp(response.rawPayload).metadata()).width, size === 'thumb' ? 256 : 1200)
      assert.equal(response.headers['cache-control'], 'private, no-cache')
      assert.equal(typeof response.headers.etag, 'string')
      etags[size] = String(response.headers.etag)
      assert.equal((await image(index, who, etags[size], size)).statusCode, 304)
    }
    return etags
  }
  const denied = async (index: number, status: number, etags: Record<string, string>, who = owner) => {
    const before = assetReads
    for (const [size, etag] of Object.entries(etags)) {
      const response = await image(index, who, etag, size)
      assert.equal(response.statusCode, status, `${size}: ${response.body}`)
      assert.equal(response.headers.etag, undefined, 'a denied request must never validate a warmed image')
      assert.match(String(response.headers['content-type']), /application\/json/)
      assert.equal(typeof response.json().error, 'string')
      assert.notDeepEqual(response.rawPayload, original)
    }
    const source = await image(index, who, undefined, '')
    assert.equal(source.statusCode, status, source.body)
    assert.equal(assetReads, before, 'denied reads stop before local file lookup, despite the shared warm cache')
  }
  const reassign = async (index: number, who: string) => {
    if (workspace === 'production') await db.query('UPDATE production_orders SET salesperson_union_id=$1 WHERE id=$2', [who, uuid(100 + index)])
    else await db.query(`UPDATE production_quotes SET ${workspace === 'labor' ? 'effective_quoter_union_id' : 'purchaser_union_id'}=$1 WHERE id=$2`,
      [who, uuid(200 + index)])
  }
  return { db, directory, original, assign, get, ids, image, warm, denied, reassign }
}

for (const workspace of workspaces) {
  test(`${workspace} isolates warmed previews by real identity, inherited marks and role preview`, isolated, async t => {
    const f = await fixture(t, workspace)
    const etags = await f.warm(1)
    await f.ids('', [0, 2])
    await f.ids('regular', [0, 2])
    await f.ids('test', [1, 3])
    await f.ids('regular', [0, 2], other)
    assert.equal((await f.get(`/api/${endpoints[workspace]}?scope=test&idsOnly=true`, other)).statusCode, 403)
    await f.denied(1, 404, etags, other)
    // The same file remains accessible on an independently authorized formal row.
    assert.equal((await f.image(0, other, etags.thumb)).statusCode, 304)
    for (const role of ['super_admin', 'workspace_reader', 'workspace_editor']) {
      await f.assign(other, role)
      await f.db.query('UPDATE auth_sessions SET acting_as_role=$1 WHERE union_id=$2', [role, other])
      await f.denied(1, 404, etags, other)
      assert.equal((await f.image(0, other, etags.thumb)).statusCode, 304)
    }
    await f.assign(owner, 'workspace_reader')
    await f.db.query("UPDATE auth_sessions SET acting_as_role='workspace_reader' WHERE union_id=$1", [owner])
    assert.equal((await f.image(1, owner, etags.thumb)).statusCode, 304)
    await f.ids('regular', [0, 2])
    await f.ids('test', [1, 3])
  })

  test(`${workspace} rechecks current job ownership for formal and test images after reassignment`, isolated, async t => {
    const f = await fixture(t, workspace)
    await f.assign(owner, jobRoles[workspace])
    await f.ids('regular', [0])
    await f.ids('test', [1])
    for (const index of [0, 1]) {
      const etags = await f.warm(index)
      // Owning the test identity alone cannot grant somebody else's job record.
      await f.denied(index + 2, 404, etags)
      await f.reassign(index, other)
      await f.denied(index, 404, etags)
      await f.ids(index === 0 ? 'regular' : 'test', [])
      await f.reassign(index, owner)
      assert.equal((await f.image(index, owner, etags.thumb)).statusCode, 304)
    }
  })

  test(`${workspace} rechecks revoked scope, role, policy and login before warmed ETag responses`, isolated, async t => {
    const f = await fixture(t, workspace)
    for (const role of ['workspace_reader', 'workspace_editor']) {
      await f.assign(owner, role)
      const etags = [await f.warm(0), await f.warm(1)]
      const denyBoth = async (status: number) => {
        for (const index of [0, 1]) await f.denied(index, status, etags[index])
      }
      await f.db.query('DELETE FROM personnel_workspace_scopes WHERE user_id=$1 AND workspace=$2', [uuid(1), workspace])
      await denyBoth(403)
      await f.db.query('UPDATE auth_sessions SET acting_as_role=$1 WHERE union_id=$2', [role, owner])
      await denyBoth(403)
      assert.equal((await f.get(`/api/${endpoints[workspace]}?idsOnly=true&scope=test`)).statusCode, 403)
      await f.assign(owner, role)
      for (const index of [0, 1]) assert.equal((await f.image(index, owner, etags[index].thumb)).statusCode, 304)
      await f.db.query('UPDATE role_assignments SET is_active=false WHERE user_id=$1', [uuid(1)])
      await denyBoth(403)
      await f.db.query('UPDATE auth_sessions SET acting_as_role=$1 WHERE union_id=$2', [role, owner])
      await denyBoth(403)
      await f.assign(owner, role)
      await f.db.query(`UPDATE permission_policies SET is_published=false
        WHERE role_code=$1 AND workspace=$2`, [role, workspace])
      await denyBoth(403)
      await f.db.query('UPDATE permission_policies SET is_published=true WHERE role_code=$1 AND workspace=$2', [role, workspace])
      await f.db.query("UPDATE auth_sessions SET expires_at=now()-interval '1 second' WHERE union_id=$1", [owner])
      await denyBoth(401)
      await f.db.query("UPDATE auth_sessions SET expires_at=now()+interval '1 day' WHERE union_id=$1", [owner])
      await f.db.query('UPDATE users SET is_active=false WHERE feishu_union_id=$1', [owner])
      await denyBoth(401)
      await f.db.query('UPDATE users SET is_active=true WHERE feishu_union_id=$1', [owner])
      for (const index of [0, 1]) assert.equal((await f.image(index, owner, etags[index].thumb)).statusCode, 304)
    }
  })

  test(`${workspace} rejects a newly marked record and cleared attachment despite a warmed image`, isolated, async t => {
    const f = await fixture(t, workspace)
    const etags = await f.warm(0, other)
    const table = workspace === 'production' ? 'production_orders' : 'production_quotes'
    const id = uuid(workspace === 'production' ? 100 : 200)
    await f.db.query(`UPDATE ${table} SET payload=jsonb_set(payload, '{testRecordOwnerUnionId}', to_jsonb($1::text)) WHERE id=$2`, [owner, id])
    await f.denied(0, 404, etags, other)
    // Owner details use actual record scope; default lists still exclude tests.
    assert.equal((await f.image(0, owner, etags.thumb)).statusCode, 304)
    await f.ids('regular', [2])
    await f.ids('test', [0, 1, 3])
    if (workspace === 'production') await f.db.query(`UPDATE production_orders SET payload=jsonb_set(payload, '{productImages}', '[]') WHERE id=$1`, [id])
    else await f.db.query(`UPDATE production_quotes SET payload=jsonb_set(jsonb_set(payload, '{fields,产品图片}', '[]'), '{fields,产品图}', '[]') WHERE id=$1`, [id])
    await f.denied(0, 404, etags)
    assert.deepEqual(await fs.readFile(path.join(f.directory, 'image.png')), f.original, 'membership clearing preserves the original file')
    assert.equal((await f.db.query('SELECT count(*)::int AS n FROM file_assets WHERE deleted_at IS NULL')).rows[0].n, 1)
    assert.deepEqual((await f.db.query('SELECT snapshot FROM labor_fee_confirmations WHERE id=$1', [uuid(300)])).rows[0].snapshot, { business: 'original' })
    assert.deepEqual((await f.db.query('SELECT payload FROM supplier_contracts WHERE id=$1', [uuid(400)])).rows[0].payload, { business: 'original' })
  })
}
