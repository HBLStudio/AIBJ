import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { TestContext } from 'node:test'
import { Client, Pool } from 'pg'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { loadConfig } from '../../shared/config.js'
import { makePng } from '../../shared/test-image-bytes.js'
import { TEST_RECORD_OWNER_UNION_ID } from '../../shared/test-records.js'
import { registerProductionWorkspaceRoutes } from '../src/production-order-workspace.js'
import { registerAdminExportRoutes } from '../src/admin-exports.js'
import { registerContractExportDownloadRoute } from '../src/contract-export-download.js'

export const postgresOnly = { skip: !process.env.TEST_DATABASE_URL }
export const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
export const actor = 'attachment-admin'
export const owner = TEST_RECORD_OWNER_UNION_ID
export const marked = { testRecordOwnerUnionId: owner }

export async function attachmentContractFixture(t: TestContext) {
  assert.equal(process.env.AIBJ_TEST_MODE, '1')
  const url = new URL(process.env.TEST_DATABASE_URL!)
  assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname) && /test/.test(url.pathname))
  const schema = 'attachment_contract_' + randomUUID().replaceAll('-', '')
  const admin = new Client({ connectionString: url.href })
  await admin.connect()
  await admin.query(`CREATE SCHEMA ${schema}`)
  const tables = ['users', 'roles', 'role_assignments', 'auth_sessions', 'personnel_workspace_scopes',
    'permission_policies', 'production_orders', 'production_quotes', 'supplier_contracts',
    'contract_export_records', 'contract_export_items', 'file_assets', 'audit_logs', 'labor_fee_confirmations',
    'business_record_ids', 'quotes', 'quote_calculations']
  for (const table of tables) {
    await admin.query(`CREATE TABLE ${schema}.${table} (LIKE public.${table} INCLUDING ALL)`)
  }
  // LIKE does not copy foreign keys. Copy the real migrated constraints too, so
  // the missing-member regression exercises an actual contract DELETE cascade.
  const constraints = await admin.query<{ conname: string; definition: string }>(`SELECT conname, pg_get_constraintdef(oid) AS definition
    FROM pg_constraint WHERE conrelid='public.contract_export_items'::regclass AND contype='f'`)
  for (const row of constraints.rows) {
    const definition = row.definition.replace(/REFERENCES (?:public\.)?(\w+)\(/g, `REFERENCES ${schema}.$1(`)
    await admin.query(`ALTER TABLE ${schema}.contract_export_items ADD CONSTRAINT ${row.conname} ${definition}`)
  }
  url.searchParams.set('options', `-c search_path=${schema},pg_catalog -c statement_timeout=8000`)
  const pool = new Pool({ connectionString: url.href, max: 4 })
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-attachment-contract-'))
  const app = Fastify({ logger: false })
  t.after(async () => {
    await app.close()
    await pool.end()
    await admin.query(`DROP SCHEMA ${schema} CASCADE`)
    await admin.end()
    const relative = path.relative(os.tmpdir(), directory)
    assert.ok(relative.startsWith('aibj-attachment-contract-') && !relative.includes(path.sep))
    await fs.rm(directory, { recursive: true, force: true })
  })
  for (const [i, role] of ['super_admin', 'sales', 'purchaser', 'workspace_reader'].entries()) {
    await pool.query('INSERT INTO roles(id,code,name) VALUES($1,$2,$2)', [uuid(10 + i), role])
    for (const workspace of ['production', 'contract', 'operations']) {
      await pool.query(`INSERT INTO permission_policies(workspace,role_code,action_key,effect,is_published)
        VALUES($1,$2,'workspace.access','allow',true)`, [workspace, role])
    }
  }
  const assign = async (unionId: string, role: string) => {
    await pool.query('DELETE FROM role_assignments WHERE user_id=(SELECT id FROM users WHERE feishu_union_id=$1)', [unionId])
    await pool.query(`INSERT INTO role_assignments(user_id,role_id)
      SELECT u.id,r.id FROM users u CROSS JOIN roles r WHERE u.feishu_union_id=$1 AND r.code=$2`, [unionId, role])
    if (role === 'workspace_reader') {
      await pool.query(`INSERT INTO personnel_workspace_scopes(user_id,role_code,workspace)
        SELECT id,$2,workspace FROM users CROSS JOIN unnest(ARRAY['production','contract']) workspace
        WHERE feishu_union_id=$1 ON CONFLICT DO NOTHING`, [unionId, role])
    }
  }
  for (const [i, unionId] of [actor, owner].entries()) {
    await pool.query('INSERT INTO users(id,feishu_union_id,name) VALUES($1,$2,$2)', [uuid(i + 1), unionId])
    await pool.query(`INSERT INTO auth_sessions(id,union_id,name,expires_at)
      VALUES($1,$1,$1,now()+interval '1 hour')`, [unionId])
    await assign(unionId, 'super_admin')
  }
  const config = loadConfig({
    NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'attachment_contract',
    BUSINESS_DATA_DIR: directory, PRODUCTION_WORKSPACE_TEST_ONLY: 'false',
  })
  await app.register(cookie)
  await registerProductionWorkspaceRoutes(app, config, pool)
  await registerAdminExportRoutes(app, config, pool)
  await registerContractExportDownloadRoute(app, config, pool)
  const original = makePng(1200, 800)
  const absolute = path.join(directory, 'original.png')
  await fs.writeFile(absolute, original)
  await pool.query(`INSERT INTO file_assets(id,storage_path,content_type,original_name,byte_size,sha256,access_scope)
    VALUES($1,'original.png','image/png','原图.png',$2,$3,'production')`, [uuid(80), original.length, '0'.repeat(64)])
  const attachment = { asset_id: uuid(80), name: '原图.png' }
  const payload = { productImages: [attachment] }
  await pool.query(`INSERT INTO production_orders(id,create_method,payload,salesperson_union_id)
    VALUES($1,'manual',$2,$3)`, [uuid(30), payload, actor])
  await pool.query(`INSERT INTO audit_logs(id,action,entity_type,entity_id,before_value,source)
    VALUES($1,'production_order.fields.save','production_order',$2,$3,'web')`, [uuid(90), uuid(30), payload])
  const request = (url: string, unionId = actor, headers: Record<string, string> = {}) =>
    app.inject({ url, cookies: { attachment_contract: unionId }, headers })
  const mediaUrl = (source: 'current' | 'history') => source === 'current'
    ? `/api/production-workspace/${uuid(30)}/images/${uuid(80)}`
    : `/api/production-workspace/${uuid(30)}/history/${uuid(90)}/attachments/productImages/before/0`
  const archive = Buffer.from('original formal and private archive')
  const archivePath = path.join(directory, 'archive.xlsx')
  const seedArchive = async () => {
    await fs.writeFile(archivePath, archive)
    await pool.query(`INSERT INTO file_assets(id,storage_path,content_type,original_name,byte_size,sha256,access_scope)
      VALUES($1,'archive.xlsx','application/octet-stream','归档.xlsx',$2,$3,'contract_export')`,
    [uuid(81), archive.length, '1'.repeat(64)])
    await pool.query(`INSERT INTO contract_export_records(id,file_name,file_asset_id,record_count,exported_at)
      VALUES($1,'归档.xlsx',$2,2,now())`, [uuid(60), uuid(81)])
    for (const i of [0, 1]) {
      await pool.query(`INSERT INTO production_quotes(id,feishu_record_id,payload,source_base_token,source_table_id,labor_status,purchaser_union_id)
        VALUES($1,$2,'{}','isolated-base','isolated-table','审核通过',$3)`, [uuid(20 + i), `recFixture${i}`, actor])
      await pool.query(`INSERT INTO supplier_contracts(id,production_quote_id,supplier_name,status)
        VALUES($1,$2,'供应商','已下发')`, [uuid(50 + i), uuid(20 + i)])
      await pool.query(`INSERT INTO contract_export_items(export_id,contract_id,production_quote_id,feishu_record_id)
        VALUES($1,$2,$3,$4)`, [uuid(60), uuid(50 + i), uuid(20 + i), `recFixture${i}`])
    }
  }
  return { app, pool, config, directory, absolute, original, payload, attachment, assign, request, mediaUrl,
    archive, archivePath, seedArchive }
}

/** Pause only a real local file/cache read, while the other DB connection edits isolated rows. */
export async function duringFileRead(
  t: TestContext, matches: (file: unknown) => boolean,
  request: () => ReturnType<Awaited<ReturnType<typeof attachmentContractFixture>>['request']>,
  change: () => Promise<unknown>,
) {
  const entered = Promise.withResolvers<void>(), released = Promise.withResolvers<void>()
  const originalRead = fs.readFile
  let paused = false
  const mock = t.mock.method(fs, 'readFile', async (...args: Parameters<typeof fs.readFile>) => {
    if (!paused && matches(args[0])) {
      paused = true
      entered.resolve()
      await released.promise
    }
    return originalRead(...args)
  })
  const pending = Promise.resolve(request())
  const timeout = setTimeout(() => entered.reject(new Error('The route did not reach the expected real file read')), 4000)
  timeout.unref()
  try {
    await Promise.race([entered.promise, pending.then(response => {
      throw new Error(`Returned before the read pause: ${response.statusCode} ${response.body}`)
    })])
    await change()
  } finally {
    clearTimeout(timeout)
    released.resolve()
  }
  try { return await pending } finally { mock.mock.restore() }
}
