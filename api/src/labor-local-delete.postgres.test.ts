import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { Client, Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { makePng } from '../../shared/test-image-bytes.js'
import { TEST_RECORD_OWNER_UNION_ID as privateOwner } from '../../shared/test-records.js'
import { buildApp } from './app.js'

const connectionString = process.env.TEST_DATABASE_URL
  ?? (process.env.AIBJ_TEST_MODE === '1' && process.env.NODE_ENV === 'test' ? process.env.DATABASE_URL : undefined)
const token = 'isolated-hard-delete-token-000000000000'

test('local design-dev labor hard delete removes records, assets, and idempotency keys while preserving audit log and immutability guards',
  { skip: !connectionString }, async (t) => {
    assert.equal(process.env.AIBJ_TEST_MODE, '1')
    assert.equal(process.env.NODE_ENV, 'test')
    const url = new URL(connectionString!)
    assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && (
      /test/i.test(decodeURIComponent(url.pathname)) || /^\/aibj_ci_[0-9a-f]{16}$/.test(url.pathname)
    ), 'only isolated test database is eligible')

    const schema = 'labor_hard_delete_' + randomUUID().replaceAll('-', '')
    const admin = new Client({ connectionString: url.href })
    await admin.connect()
    const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'labor-hard-delete-pg-'))
    await admin.query(`CREATE SCHEMA ${schema}`)
    url.searchParams.set('options', '-c search_path=' + schema + ',public,pg_catalog')
    const pool = new Pool({ connectionString: url.href, max: 6, statement_timeout: 15_000, application_name: schema })
    t.after(async () => {
      try {
        await pool.end()
      } finally {
        await fs.rm(dataDir, { recursive: true, force: true }).catch(() => undefined)
        try { await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`) }
        finally { await admin.end() }
      }
    })
    const migrations = (await fs.readdir('db/migrations')).filter((file) => file.endsWith('.sql')).sort()
    assert.ok(migrations.includes('146_labor_local_hard_delete_registry_cleanup.sql'))
    for (const file of migrations) {
      const sql = await fs.readFile(path.join('db/migrations', file), 'utf8')
      if (/\bCREATE\s+(?:UNIQUE\s+)?INDEX\s+CONCURRENTLY\b/i.test(sql)) {
        for (const stmt of sql.split(';').map((s) => s.trim()).filter((s) => s && !s.startsWith('--') || /CREATE\s+/i.test(s))) {
          await pool.query(stmt)
        }
      } else {
        await pool.query(sql)
      }
    }

    const ownerUnionId = 'on_hard_delete_owner'
    const quoterUnionId = 'on_hard_delete_quoter'
    for (const [unionId, name] of [[privateOwner, '服务操作人'], [ownerUnionId, '项目负责人'], [quoterUnionId, '工费报价员']] as const) {
      await pool.query('INSERT INTO users(name, feishu_union_id, is_active) VALUES ($1, $2, true)', [name, unionId])
    }
    await pool.query(
      `INSERT INTO role_assignments(user_id, role_id, is_active)
       SELECT u.id, r.id, true
         FROM users u CROSS JOIN roles r
        WHERE (u.feishu_union_id = $1 AND r.code IN ('sales', 'design_dev', 'super_admin'))
           OR (u.feishu_union_id = $2 AND r.code = 'design_dev')`,
      [privateOwner, quoterUnionId],
    )
    const sessionId = 'hard-delete-session-' + randomUUID()
    await pool.query(
      "INSERT INTO auth_sessions(id, union_id, name, expires_at) VALUES ($1, $2, '工费报价员', now() + interval '1 hour')",
      [sessionId, quoterUnionId],
    )

    const config = loadConfig({
      NODE_ENV: 'test',
      AUTH_SESSION_COOKIE: 'hard_delete_session',
      BUSINESS_DATA_DIR: dataDir,
      PUBLIC_QUOTE_API_TOKENS: JSON.stringify([{ app: 'jewelry-ai', token, unionId: privateOwner }]),
      PUBLIC_PROJECT_OWNER_GRANTS: JSON.stringify([{
        app: 'jewelry-ai',
        owners: [{ ownerUnionId, laborQuoterUnionId: quoterUnionId }],
      }]),
    })
    const app = await buildApp(config, pool)
    t.after(() => app.close())

    const postLabor = async (options: { v2: boolean; key: string; sku: string; supplierRemark?: string }) => {
      const form = new FormData()
      if (options.v2) {
        form.append('context', JSON.stringify({
          contractVersion: 'project-owner-v1',
          ownerUnionId,
          recordScope: 'regular',
          sourceProjectId: 'proj-hard-delete',
        }))
      }
      form.append('orders', JSON.stringify([{
        sku: options.sku,
        orderType: '样品',
        productionRequirements: '不锈钢测试要求',
        supplierRemark: options.supplierRemark ?? '',
        orderQuantity: '1',
        unitPrice: '0',
        imageFields: ['product'],
        cadImageFields: ['cad'],
      }]))
      form.append('product', new Blob([new Uint8Array(makePng(64, 64))], { type: 'image/png' }), 'product.png')
      form.append('cad', new Blob([new Uint8Array(makePng(66, 64))], { type: 'image/png' }), 'cad.png')
      const req = new Request('http://localhost', { method: 'POST', body: form })
      return app!.inject({
        method: 'POST',
        url: options.v2 ? '/api/public/v2/labor-fee-confirmations/design-dev-orders' : '/api/public/labor-fee-confirmations/design-dev-orders',
        headers: {
          authorization: `Bearer ${token}`,
          'idempotency-key': options.key,
          'content-type': req.headers.get('content-type')!,
        },
        payload: Buffer.from(await req.arrayBuffer()),
      })
    }

    // 1. V2 creation -> immutability check -> hard delete -> verify full cleanup & same-key recreate
    const v2Key = 'jai-v2-hard-delete-1'
    const createdV2 = await postLabor({ v2: true, key: v2Key, sku: 'HT-HD-V2', supplierRemark: '首单供应商备注' })
    assert.equal(createdV2.statusCode, 200, createdV2.body)
    const firstOrderId = createdV2.json().records[0].orderId as string
    const pqRow = (await pool.query<{ production_quote_id: string }>('SELECT production_quote_id FROM labor_fee_confirmations WHERE id = $1', [firstOrderId])).rows[0]
    assert.ok(pqRow)
    const assetsBefore = (await pool.query<{ id: string; storage_path: string }>('SELECT id, storage_path FROM file_assets')).rows
    assert.equal(assetsBefore.length, 2)
    for (const a of assetsBefore) await fs.access(path.resolve(dataDir, a.storage_path))

    // Arbitrary DELETE on public_business_creations must STILL be rejected
    await assert.rejects(pool.query('DELETE FROM public_business_creations WHERE entity_id = $1', [pqRow.production_quote_id]), /immutable/)
    // Even with the session GUC enabled while business rows still exist, DELETE must STILL be rejected
    const guardClient = await pool.connect()
    try {
      await guardClient.query('BEGIN')
      await guardClient.query("SELECT set_config('aibj.allow_deleted_labor_registry_cleanup', 'on', true)")
      await assert.rejects(
        guardClient.query('DELETE FROM public_business_creations WHERE entity_id = $1', [pqRow.production_quote_id]),
        /immutable/,
      )
      await guardClient.query('ROLLBACK')
    } finally {
      guardClient.release()
    }

    const delV2 = await app.inject({
      method: 'DELETE',
      url: `/api/labor-fee-confirmations/${firstOrderId}`,
      headers: { cookie: `hard_delete_session=${sessionId}` },
    })
    assert.equal(delV2.statusCode, 200, delV2.body)
    assert.equal(delV2.json().hardDeleted, true)

    assert.equal((await pool.query('SELECT count(*)::int AS c FROM production_quotes WHERE id = $1', [pqRow.production_quote_id])).rows[0].c, 0)
    assert.equal((await pool.query('SELECT count(*)::int AS c FROM labor_fee_confirmations WHERE id = $1', [firstOrderId])).rows[0].c, 0)
    assert.equal((await pool.query('SELECT count(*)::int AS c FROM supplier_contracts WHERE production_quote_id = $1', [pqRow.production_quote_id])).rows[0].c, 0)
    assert.equal((await pool.query('SELECT count(*)::int AS c FROM public_business_creations WHERE entity_id = $1', [pqRow.production_quote_id])).rows[0].c, 0)
    assert.equal((await pool.query('SELECT count(*)::int AS c FROM file_assets WHERE id = ANY($1::uuid[])', [assetsBefore.map((a) => a.id)])).rows[0].c, 0)
    for (const a of assetsBefore) await assert.rejects(fs.access(path.resolve(dataDir, a.storage_path)))

    const audit = (await pool.query(
      "SELECT after_value FROM audit_logs WHERE action = 'labor.local_entry.delete' AND entity_id = $1",
      [firstOrderId],
    )).rows
    assert.equal(audit.length, 1)
    assert.equal(audit[0].after_value.hardDeleted, true)
    assert.equal(audit[0].after_value.removedAssetCount, 2)

    // Receipt now returns 404 and re-creating with the EXACT SAME idempotency key succeeds!
    const receiptAfterDelete = await app.inject({
      method: 'GET',
      url: '/api/public/v2/creation-receipts/labor',
      headers: { authorization: `Bearer ${token}`, 'idempotency-key': v2Key },
    })
    assert.equal(receiptAfterDelete.statusCode, 404, receiptAfterDelete.body)

    const recreatedV2 = await postLabor({ v2: true, key: v2Key, sku: 'HT-HD-V2-NEW' })
    assert.equal(recreatedV2.statusCode, 200, recreatedV2.body)
    assert.notEqual(recreatedV2.json().records[0].orderId, firstOrderId)

    // 2. V1 creation -> hard delete -> same-key recreate succeeds
    const superSession = 'hard-delete-super-' + randomUUID()
    await pool.query(
      "INSERT INTO auth_sessions(id, union_id, name, expires_at) VALUES ($1, $2, '服务操作人', now() + interval '1 hour')",
      [superSession, privateOwner],
    )
    const v1Key = 'jai-v1-hard-delete-1'
    const createdV1 = await postLabor({ v2: false, key: v1Key, sku: 'HT-HD-V1' })
    assert.equal(createdV1.statusCode, 200, createdV1.body)
    const v1OrderId = createdV1.json().records[0].orderId as string
    const delV1 = await app.inject({
      method: 'DELETE',
      url: `/api/labor-fee-confirmations/${v1OrderId}`,
      headers: { cookie: `hard_delete_session=${superSession}` },
    })
    assert.equal(delV1.statusCode, 200, delV1.body)
    assert.equal((await pool.query('SELECT count(*)::int AS c FROM design_dev_order_requests WHERE idempotency_key = $1', [v1Key])).rows[0].c, 0)
    const recreatedV1 = await postLabor({ v2: false, key: v1Key, sku: 'HT-HD-V1-NEW' })
    assert.equal(recreatedV1.statusCode, 200, recreatedV1.body)
    assert.notEqual(recreatedV1.json().records[0].orderId, v1OrderId)

    // 3. Rollback safety: if contract_export_items exists, delete rejects 409 and preserves rows + files
    const protectedOrderId = recreatedV2.json().records[0].orderId as string
    const protectedPq = (await pool.query<{ production_quote_id: string }>('SELECT production_quote_id FROM labor_fee_confirmations WHERE id = $1', [protectedOrderId])).rows[0]
    const protectedContract = (await pool.query<{ id: string }>('SELECT id FROM supplier_contracts WHERE production_quote_id = $1', [protectedPq.production_quote_id])).rows[0]
    const exportRec = (await pool.query<{ id: string }>(
      "INSERT INTO contract_export_records(file_name, record_count, exported_at) VALUES ('archive.xlsx', 1, now()) RETURNING id",
    )).rows[0]
    await pool.query(
      'INSERT INTO contract_export_items(export_id, contract_id, production_quote_id) VALUES ($1, $2, $3)',
      [exportRec.id, protectedContract.id, protectedPq.production_quote_id],
    )
    const blocked = await app.inject({
      method: 'DELETE',
      url: `/api/labor-fee-confirmations/${protectedOrderId}`,
      headers: { cookie: `hard_delete_session=${sessionId}` },
    })
    assert.equal(blocked.statusCode, 409, blocked.body)
    assert.equal(blocked.json().error, 'labor_local_delete_contract_in_use')
    assert.equal((await pool.query('SELECT count(*)::int AS c FROM labor_fee_confirmations WHERE id = $1', [protectedOrderId])).rows[0].c, 1)
  })
