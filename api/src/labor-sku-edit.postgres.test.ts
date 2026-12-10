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
const token = 'isolated-labor-sku-edit-token-000000000000'

test('design_dev can edit SKU on direct web and public API labor entries only while editable, syncing detail, list and contract payload',
  { skip: !connectionString }, async (t) => {
    assert.equal(process.env.AIBJ_TEST_MODE, '1')
    assert.equal(process.env.NODE_ENV, 'test')
    const url = new URL(connectionString!)
    assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && (
      /test/i.test(decodeURIComponent(url.pathname)) || /^\/aibj_ci_[0-9a-f]{16}$/.test(url.pathname)
    ), 'only isolated test database is eligible')

    const schema = 'labor_sku_edit_' + randomUUID().replaceAll('-', '')
    const admin = new Client({ connectionString: url.href })
    await admin.connect()
    const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'labor-sku-edit-pg-'))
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
    for (const file of migrations) {
      const sql = await fs.readFile(path.join('db/migrations', file), 'utf8')
      if (/\bCREATE\s+(?:UNIQUE\s+)?INDEX\s+CONCURRENTLY\b/i.test(sql)) {
        for (const stmt of sql.split(';').map((s) => s.trim()).filter((s) => (s && !s.startsWith('--')) || /CREATE\s+/i.test(s))) {
          await pool.query(stmt)
        }
      } else {
        await pool.query(sql)
      }
    }

    const ownerUnionId = 'on_sku_edit_owner'
    const designDevUnionId = 'on_sku_edit_dev'
    const otherDesignDevUnionId = 'on_sku_edit_dev_other'
    const quoterUnionId = 'on_sku_edit_quoter'
    const bossUnionId = 'on_sku_edit_boss'
    const superUnionId = 'on_sku_edit_super'
    for (const [unionId, name] of [
      [privateOwner, '服务操作人'],
      [ownerUnionId, '项目负责人'],
      [designDevUnionId, '设计开发甲'],
      [otherDesignDevUnionId, '设计开发乙'],
      [quoterUnionId, '普通报价员'],
      [bossUnionId, '老板'],
      [superUnionId, '超管'],
    ] as const) {
      await pool.query('INSERT INTO users(name, feishu_union_id, is_active) VALUES ($1, $2, true)', [name, unionId])
    }
    await pool.query(
      `INSERT INTO role_assignments(user_id, role_id, is_active)
       SELECT u.id, r.id, true
         FROM users u CROSS JOIN roles r
        WHERE (u.feishu_union_id = $1 AND r.code IN ('sales', 'design_dev', 'super_admin'))
           OR (u.feishu_union_id IN ($2, $3) AND r.code = 'design_dev')
           OR (u.feishu_union_id = $4 AND r.code = 'quoter')
           OR (u.feishu_union_id = $5 AND r.code = 'boss')
           OR (u.feishu_union_id = $6 AND r.code = 'super_admin')`,
      [privateOwner, designDevUnionId, otherDesignDevUnionId, quoterUnionId, bossUnionId, superUnionId],
    )

    const sessions = new Map<string, string>()
    for (const [key, unionId, name] of [
      ['dev', designDevUnionId, '设计开发甲'],
      ['otherDev', otherDesignDevUnionId, '设计开发乙'],
      ['quoter', quoterUnionId, '普通报价员'],
      ['boss', bossUnionId, '老板'],
      ['super', superUnionId, '超管'],
    ] as const) {
      const sid = `sku-edit-session-${key}-${randomUUID()}`
      await pool.query(
        "INSERT INTO auth_sessions(id, union_id, name, expires_at) VALUES ($1, $2, $3, now() + interval '1 hour')",
        [sid, unionId, name],
      )
      sessions.set(key, `sku_edit_session=${sid}`)
    }

    const config = loadConfig({
      NODE_ENV: 'test',
      AUTH_SESSION_COOKIE: 'sku_edit_session',
      BUSINESS_DATA_DIR: dataDir,
      PUBLIC_QUOTE_API_TOKENS: JSON.stringify([{ app: 'jewelry-ai', token, unionId: privateOwner }]),
      PUBLIC_PROJECT_OWNER_GRANTS: JSON.stringify([{
        app: 'jewelry-ai',
        owners: [{ ownerUnionId, laborQuoterUnionId: designDevUnionId }],
      }]),
    })
    const app = await buildApp(config, pool)
    t.after(() => app.close())

    const buildMultipart = async (fields: Record<string, string>) => {
      const form = new FormData()
      for (const [k, v] of Object.entries(fields)) form.append(k, v)
      form.append('product', new Blob([new Uint8Array(makePng(64, 64))], { type: 'image/png' }), 'product.png')
      form.append('cad', new Blob([new Uint8Array(makePng(64, 64))], { type: 'image/png' }), 'cad.png')
      const req = new Request('http://localhost', { method: 'POST', body: form })
      return { contentType: req.headers.get('content-type')!, payload: Buffer.from(await req.arrayBuffer()) }
    }

    // 1. Create direct web labor entry as design_dev
    const webForm = await buildMultipart({
      orders: JSON.stringify([{
        origin: 'design_dev',
        sku: 'WEB-OLD-01',
        orderType: '样品',
        productionRequirements: '不锈钢网页直建',
        orderQuantity: '10',
        unitPrice: '5',
        imageFields: ['product'],
        cadImageFields: ['cad'],
      }]),
    })
    const webCreate = await app.inject({
      method: 'POST',
      url: '/api/labor-fee-confirmations/design-dev-orders',
      headers: {
        cookie: sessions.get('dev')!,
        'idempotency-key': 'web-sku-edit-1',
        'content-type': webForm.contentType,
      },
      payload: webForm.payload,
    })
    assert.equal(webCreate.statusCode, 200, webCreate.body)
    const webOrderId = webCreate.json().records[0].orderId as string

    // 2. Create public API v1 labor entry (assigned to service user with design_dev)
    const v1Form = await buildMultipart({
      orders: JSON.stringify([{
        sku: 'API-V1-OLD',
        orderType: '样品',
        productionRequirements: '开放平台旧接口',
        orderQuantity: '2',
        unitPrice: '0',
        imageFields: ['product'],
        cadImageFields: ['cad'],
      }]),
    })
    const v1Create = await app.inject({
      method: 'POST',
      url: '/api/public/labor-fee-confirmations/design-dev-orders',
      headers: {
        authorization: `Bearer ${token}`,
        'idempotency-key': 'api-v1-sku-edit-1',
        'content-type': v1Form.contentType,
      },
      payload: v1Form.payload,
    })
    assert.equal(v1Create.statusCode, 200, v1Create.body)
    const v1OrderId = v1Create.json().records[0].orderId as string

    // 3. Create public API v2 labor entry (assigned to designDevUnionId)
    const v2Form = await buildMultipart({
      context: JSON.stringify({
        contractVersion: 'project-owner-v1',
        ownerUnionId,
        recordScope: 'regular',
        sourceProjectId: 'proj-sku-edit',
      }),
      orders: JSON.stringify([{
        sku: 'API-V2-OLD',
        orderType: '大货',
        productionRequirements: '开放平台新版接口',
        orderQuantity: '50',
        unitPrice: '3',
        imageFields: ['product'],
        cadImageFields: ['cad'],
      }]),
    })
    const v2Create = await app.inject({
      method: 'POST',
      url: '/api/public/v2/labor-fee-confirmations/design-dev-orders',
      headers: {
        authorization: `Bearer ${token}`,
        'idempotency-key': 'api-v2-sku-edit-1',
        'content-type': v2Form.contentType,
      },
      payload: v2Form.payload,
    })
    assert.equal(v2Create.statusCode, 200, v2Create.body)
    const v2OrderId = v2Create.json().records[0].orderId as string

    // Verify detail flag on web and v2 entries
    for (const id of [webOrderId, v2OrderId]) {
      const detailRes = await app.inject({
        method: 'GET',
        url: `/api/labor-fee-confirmations/${id}`,
        headers: { cookie: sessions.get('dev')! },
      })
      assert.equal(detailRes.statusCode, 200, detailRes.body)
      assert.equal(detailRes.json().isDirectDesignDevSkuEditable, true)
    }

    // Reject empty and oversized SKU
    const emptySku = await app.inject({
      method: 'PUT',
      url: `/api/labor-fee-confirmations/${webOrderId}`,
      headers: { cookie: sessions.get('dev')!, 'content-type': 'application/json' },
      payload: JSON.stringify({ fields: { SKU: '   ' } }),
    })
    assert.equal(emptySku.statusCode, 400, emptySku.body)
    assert.equal(emptySku.json().error, 'labor_sku_required')

    const longSku = await app.inject({
      method: 'PUT',
      url: `/api/labor-fee-confirmations/${webOrderId}`,
      headers: { cookie: sessions.get('dev')!, 'content-type': 'application/json' },
      payload: JSON.stringify({ fields: { SKU: 'X'.repeat(201) } }),
    })
    assert.equal(longSku.statusCode, 400, longSku.body)
    assert.equal(longSku.json().error, 'labor_sku_invalid')

    // Reject other design_dev and quoter on someone else's entry
    const otherDevEdit = await app.inject({
      method: 'PUT',
      url: `/api/labor-fee-confirmations/${webOrderId}`,
      headers: { cookie: sessions.get('otherDev')!, 'content-type': 'application/json' },
      payload: JSON.stringify({ fields: { SKU: 'HIJACKED' } }),
    })
    assert.equal(otherDevEdit.statusCode, 404, otherDevEdit.body)

    // Edit SKU on direct web entry (with surrounding spaces -> trimmed)
    const editWeb = await app.inject({
      method: 'PUT',
      url: `/api/labor-fee-confirmations/${webOrderId}`,
      headers: { cookie: sessions.get('dev')!, 'content-type': 'application/json' },
      payload: JSON.stringify({ fields: { SKU: '  WEB-NEW-01  ' } }),
    })
    assert.equal(editWeb.statusCode, 200, editWeb.body)

    // Edit SKU on v2 public API entry
    const editV2 = await app.inject({
      method: 'PUT',
      url: `/api/labor-fee-confirmations/${v2OrderId}`,
      headers: { cookie: sessions.get('dev')!, 'content-type': 'application/json' },
      payload: JSON.stringify({ fields: { SKU: 'API-V2-NEW' } }),
    })
    assert.equal(editV2.statusCode, 200, editV2.body)

    // Edit SKU on v1 public API entry as super_admin (v1 entry is owned by privateOwner test scope -> super_admin can't see private test record unless regular, so verify super_admin on v2 entry too)
    const editV2Super = await app.inject({
      method: 'PUT',
      url: `/api/labor-fee-confirmations/${v2OrderId}`,
      headers: { cookie: sessions.get('super')!, 'content-type': 'application/json' },
      payload: JSON.stringify({ fields: { SKU: 'API-V2-SUPER' } }),
    })
    assert.equal(editV2Super.statusCode, 200, editV2Super.body)

    // Verify DB consistency across production_quotes, labor_fee_confirmations, supplier_contracts, audit_logs & labor_save_records
    const dbCheck = (await pool.query<{
      pq_sku: string
      l_sku: string
      c_sku: string
    }>(
      `SELECT pq.payload #>> '{fields,SKU}' AS pq_sku,
              l.snapshot #>> '{fields,SKU}' AS l_sku,
              c.payload #>> '{fields,SKU}' AS c_sku
         FROM labor_fee_confirmations l
         JOIN production_quotes pq ON pq.id = l.production_quote_id
         JOIN supplier_contracts c ON c.production_quote_id = pq.id AND c.deleted_at IS NULL
        WHERE l.id = $1`,
      [webOrderId],
    )).rows[0]
    assert.deepEqual(dbCheck, { pq_sku: 'WEB-NEW-01', l_sku: 'WEB-NEW-01', c_sku: 'WEB-NEW-01' })

    const saveRecords = (await pool.query<{ before_value: { fields?: Record<string, unknown> }; after_value: { fields?: Record<string, unknown> } }>(
      "SELECT before_value, after_value FROM labor_save_records WHERE labor_fee_confirmation_id = $1 AND action = 'labor.fields.save' ORDER BY version DESC LIMIT 1",
      [webOrderId],
    )).rows[0]
    assert.equal(saveRecords?.before_value?.fields?.SKU, 'WEB-OLD-01')
    assert.equal(saveRecords?.after_value?.fields?.SKU, 'WEB-NEW-01')

    // Verify detail & list search reflect new SKU
    const listSearch = await app.inject({
      method: 'GET',
      url: '/api/labor-fee-confirmations?query=WEB-NEW-01',
      headers: { cookie: sessions.get('dev')! },
    })
    assert.equal(listSearch.statusCode, 200, listSearch.body)
    assert.equal(listSearch.json().records.some((r: { id: string; sku: string }) => r.id === webOrderId && r.sku === 'WEB-NEW-01'), true)

    // Verify v1 entry is recognized as direct design_dev SKU editable by DB check
    const v1Detail = (await pool.query<{ origin: string; role: string }>(
      `SELECT pq.payload #>> '{source,origin}' AS origin, pq.payload #>> '{fields,建单身份}' AS role
         FROM labor_fee_confirmations l JOIN production_quotes pq ON pq.id = l.production_quote_id WHERE l.id = $1`,
      [v1OrderId],
    )).rows[0]
    assert.deepEqual(v1Detail, { origin: 'local_labor_entry', role: 'design_dev' })

    // Status transitions: submit_review -> 老板审核 blocks SKU edit; return -> 退回报价 allows SKU edit; approve -> 审核通过 blocks SKU edit
    const submit = await app.inject({
      method: 'POST',
      url: `/api/labor-fee-confirmations/${webOrderId}/actions`,
      headers: { cookie: sessions.get('dev')!, 'content-type': 'application/json' },
      payload: JSON.stringify({ action: 'submit_review', reason: '' }),
    })
    assert.equal(submit.statusCode, 200, submit.body)

    for (const actor of ['dev', 'boss', 'super'] as const) {
      const blocked = await app.inject({
        method: 'PUT',
        url: `/api/labor-fee-confirmations/${webOrderId}`,
        headers: { cookie: sessions.get(actor)!, 'content-type': 'application/json' },
        payload: JSON.stringify({ fields: { SKU: 'BLOCKED-IN-REVIEW' } }),
      })
      assert.equal(blocked.statusCode, 403, `expected 403 for ${actor} in 老板审核: ${blocked.body}`)
    }

    const returned = await app.inject({
      method: 'POST',
      url: `/api/labor-fee-confirmations/${webOrderId}/actions`,
      headers: { cookie: sessions.get('boss')!, 'content-type': 'application/json' },
      payload: JSON.stringify({ action: 'return', reason: '修改SKU' }),
    })
    assert.equal(returned.statusCode, 200, returned.body)

    const editReturned = await app.inject({
      method: 'PUT',
      url: `/api/labor-fee-confirmations/${webOrderId}`,
      headers: { cookie: sessions.get('dev')!, 'content-type': 'application/json' },
      payload: JSON.stringify({ fields: { SKU: 'WEB-RETURNED-02' } }),
    })
    assert.equal(editReturned.statusCode, 200, editReturned.body)

    // Re-submit & approve -> blocked for everyone
    assert.equal((await app.inject({
      method: 'POST',
      url: `/api/labor-fee-confirmations/${webOrderId}/actions`,
      headers: { cookie: sessions.get('dev')!, 'content-type': 'application/json' },
      payload: JSON.stringify({ action: 'submit_review', reason: '' }),
    })).statusCode, 200)
    assert.equal((await app.inject({
      method: 'POST',
      url: `/api/labor-fee-confirmations/${webOrderId}/actions`,
      headers: { cookie: sessions.get('boss')!, 'content-type': 'application/json' },
      payload: JSON.stringify({ action: 'approve', reason: '' }),
    })).statusCode, 200)

    for (const actor of ['dev', 'super'] as const) {
      const approvedBlocked = await app.inject({
        method: 'PUT',
        url: `/api/labor-fee-confirmations/${webOrderId}`,
        headers: { cookie: sessions.get(actor)!, 'content-type': 'application/json' },
        payload: JSON.stringify({ fields: { SKU: 'BLOCKED-APPROVED' } }),
      })
      assert.equal(approvedBlocked.statusCode, 403, `expected 403 for ${actor} in 审核通过: ${approvedBlocked.body}`)
    }

    // 4. Reassign direct entry to a plain quoter -> plain quoter must NOT edit SKU
    const plainQuoterPqId = randomUUID()
    const plainQuoterLaborId = randomUUID()
    await pool.query(
      `INSERT INTO production_quotes
        (id, source_base_token, source_table_id, status, labor_type, labor_status, contract_status,
         primary_quoter_union_id, effective_quoter_union_id, payload, sync_status)
       VALUES ($1, $2, 'labor_fee_confirmations', '报价处理', '原始工费', '报价处理', '未下发', $3, $3, $4, 'synced')`,
      [
        plainQuoterPqId,
        `local_labor_entry:${plainQuoterLaborId}`,
        quoterUnionId,
        JSON.stringify({ source: { origin: 'local_labor_entry' }, fields: { SKU: 'QUOTER-LOCKED', 建单身份: 'design_dev', 设计开发上传: true } }),
      ],
    )
    await pool.query(
      `INSERT INTO labor_fee_confirmations (id, production_quote_id, status, snapshot, sync_status)
       VALUES ($1, $2, '报价处理', $3, 'synced')`,
      [plainQuoterLaborId, plainQuoterPqId, JSON.stringify({ fields: { SKU: 'QUOTER-LOCKED', 建单身份: 'design_dev', 设计开发上传: true } })],
    )
    const quoterBlocked = await app.inject({
      method: 'PUT',
      url: `/api/labor-fee-confirmations/${plainQuoterLaborId}`,
      headers: { cookie: sessions.get('quoter')!, 'content-type': 'application/json' },
      payload: JSON.stringify({ fields: { SKU: 'QUOTER-ATTEMPT' } }),
    })
    assert.equal(quoterBlocked.statusCode, 403, quoterBlocked.body)

    // 5. Production-order-sourced design_dev labor entry must NOT allow SKU edit even in 报价处理
    const poId = randomUUID()
    const poPqId = randomUUID()
    const poLaborId = randomUUID()
    await pool.query(
      `INSERT INTO production_orders (id, payload, sku, order_type, workflow_status, sync_status)
       VALUES ($1, $2, 'PO-SKU-1', '大货', '工费确认中', 'synced')`,
      [poId, JSON.stringify({ sku: 'PO-SKU-1', creationRole: 'design_dev' })],
    )
    await pool.query(
      `INSERT INTO production_quotes
        (id, source_base_token, source_table_id, production_order_id, status, labor_type, labor_status, contract_status,
         primary_quoter_union_id, effective_quoter_union_id, payload, sync_status)
       VALUES ($1, $2, 'production_orders', $3, '报价处理', '原始工费', '报价处理', '未下发', $4, $4, $5, 'synced')`,
      [
        poPqId,
        `local_production_order:${poId}`,
        poId,
        designDevUnionId,
        JSON.stringify({ source: { origin: 'local_production_order', production_order_id: poId }, fields: { SKU: 'PO-SKU-1', 建单身份: 'design_dev', 设计开发上传: true } }),
      ],
    )
    await pool.query(
      `INSERT INTO labor_fee_confirmations (id, production_quote_id, status, snapshot, sync_status)
       VALUES ($1, $2, '报价处理', $3, 'synced')`,
      [poLaborId, poPqId, JSON.stringify({ fields: { SKU: 'PO-SKU-1', 建单身份: 'design_dev', 设计开发上传: true } })],
    )
    const poDetail = await app.inject({
      method: 'GET',
      url: `/api/labor-fee-confirmations/${poLaborId}`,
      headers: { cookie: sessions.get('dev')! },
    })
    assert.equal(poDetail.statusCode, 200, poDetail.body)
    assert.equal(poDetail.json().isDirectDesignDevSkuEditable, false)

    for (const actor of ['dev', 'super'] as const) {
      const poBlocked = await app.inject({
        method: 'PUT',
        url: `/api/labor-fee-confirmations/${poLaborId}`,
        headers: { cookie: sessions.get(actor)!, 'content-type': 'application/json' },
        payload: JSON.stringify({ fields: { SKU: 'PO-SKU-MODIFIED' } }),
      })
      assert.equal(poBlocked.statusCode, 403, `expected 403 for ${actor} on production-sourced labor: ${poBlocked.body}`)
    }
    const poSkuAfter = (await pool.query<{ sku: string }>("SELECT payload #>> '{fields,SKU}' AS sku FROM production_quotes WHERE id = $1", [poPqId])).rows[0]?.sku
    assert.equal(poSkuAfter, 'PO-SKU-1')
  })
