import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { Client, Pool } from 'pg'
import { buildApp } from './app.js'
import { loadConfig } from '../../shared/config.js'

test('all enabled quote materials can select, preview and apply quote and labor sources in an isolated database',
  { skip: !process.env.TEST_DATABASE_URL }, async t => {
    assert.equal(process.env.AIBJ_TEST_MODE, '1')
    const database = new URL(process.env.TEST_DATABASE_URL!)
    assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(database.hostname) && /test/i.test(database.pathname))
    const schema = 'sync_materials_' + randomUUID().replaceAll('-', '')
    const admin = new Client({ connectionString: database.href })
    await admin.connect()
    await admin.query(`CREATE SCHEMA ${schema}`)
    t.after(async () => { await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end() })
    database.searchParams.set('options', '-c search_path=' + schema + ',pg_catalog')
    const pool = new Pool({ connectionString: database.href, max: 4 })
    t.after(() => pool.end())
    for (const name of (await readdir('db/migrations')).filter(name => name.endsWith('.sql')).sort()) {
      await pool.query(await readFile('db/migrations/' + name, 'utf8'))
    }
    const actor = randomUUID(), union = 'test-sync-' + randomUUID()
    await pool.query("INSERT INTO users(id,feishu_union_id,name) VALUES($1,$2,'同步报价测试员')", [actor, union])
    await pool.query("INSERT INTO role_assignments(user_id,role_id) SELECT $1,id FROM roles WHERE code='quoter'", [actor])
    await pool.query("INSERT INTO auth_sessions(id,union_id,name,expires_at) VALUES('sync-materials',$1,'测试员',now()+interval '10 minutes')", [union])
    const app = await buildApp(loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'sync_test' }), pool)
    t.after(() => app.close())
    const headers = { cookie: 'sync_test=sync-materials' }
    const rows = [
      { id: 'source-chain', sourceType: 'custom', groupKey: '链条明细', unitPrice: '7', quantity: '1', subtotal: '7' },
      { id: 'source-other', sourceType: 'custom', groupKey: '其他费', unitPrice: '5', quantity: '1', subtotal: '5' },
      { id: 'source-casting', sourceType: 'custom', groupKey: '倒模费', unitPrice: '999', quantity: '1', subtotal: '999' },
    ]
    async function quote(material: string, style: string, marker: string, deleted = false) {
      const id = randomUUID(), recordId = 'rec-' + randomUUID()
      const fields = {
        材质: material, 款式: style, 产品描述: marker, 客户名称: '原目标客户',
        报价员: [{ union_id: union }], 倒模重量: '2', 银价: '14.5', 银价来源: 'manual', 足金金价: '800',
      }
      await pool.query(`INSERT INTO quotes(id,owner_id,feishu_record_id,status,payload,deleted_at)
        VALUES($1,$2,$3,'quote_review',$4,$5)`, [id, actor, recordId, { fields }, deleted ? new Date() : null])
      await pool.query('INSERT INTO quote_detail_sets(quote_id,rows) VALUES($1,$2)', [id, JSON.stringify(rows)])
      return { id, recordId, fields }
    }
    async function labor(material: string, style: string, marker: string, deleted = false) {
      const id = randomUUID(), productionId = randomUUID(), recordId = 'rec-' + randomUUID()
      const fields = { 材质: material, 款式: style, SKU: marker, 生产要求: marker, 银价: '999', 足金金价: '999' }
      await pool.query(`INSERT INTO production_quotes(id,source_base_token,source_table_id,feishu_record_id,
        labor_status,effective_quoter_union_id,payload) VALUES($1,'test','test',$2,'老板审核','other-quoter',$3)`,
      [productionId, recordId, { fields }])
      await pool.query('INSERT INTO labor_fee_confirmations(id,production_quote_id,final_amount,deleted_at) VALUES($1,$2,99999,$3)',
        [id, productionId, deleted ? new Date() : null])
      await pool.query('INSERT INTO labor_detail_sets(labor_fee_confirmation_id,rows) VALUES($1,$2)', [id, JSON.stringify(rows)])
      return { id, recordId, fields }
    }
    const newlyEnabled = [
      { material: '不锈钢', alias: 'SUS316不锈钢', peer: 'S925', otherGroup: 'PT950' },
      { material: 'PT950', alias: 'PT950金', peer: '14K', otherGroup: '不锈钢' },
      { material: 'PT900', alias: ' PT900 ', peer: 'PT950', otherGroup: 'S925' },
    ]
    for (const item of newlyEnabled) {
      for (const sourceType of ['quote', 'labor'] as const) {
        await t.test(`${item.material} ${sourceType} source, historical name, batch, apply and retry`, async () => {
          const marker = 'sync-' + randomUUID()
          const target = await quote(item.material, '素链-手链', '')
          const peer = await quote(item.peer, '素链-手链', '')
          const seed = sourceType === 'quote' ? quote : labor
          const source = await seed(item.alias, '素链-手链', marker)
          const wrongStyle = await seed(item.material, '耳钉', marker)
          const wrongGroup = await seed(item.otherGroup, '素链-手链', marker)
          await seed(item.material, '素链-手链', marker, true)
          const sourceTable = sourceType === 'quote' ? 'quotes' : 'labor_fee_confirmations'
          const sourceSnapshot = (await pool.query(`SELECT to_jsonb(s) AS data FROM ${sourceTable} s WHERE id=$1`, [source.id])).rows[0].data
          const candidates = await app.inject({ method: 'GET',
            url: `/api/quotes/${target.id}/sync-candidates?sourceType=${sourceType}&query=${marker}`, headers })
          assert.equal(candidates.statusCode, 200, candidates.body)
          assert.equal(candidates.json().total, 1)
          assert.deepEqual(candidates.json().candidates.map((row: { recordId: string }) => row.recordId), [source.recordId])
          const batch = await app.inject({ method: 'POST', url: '/api/quotes/batch-sync/preview', headers,
            payload: { recordIds: [target.id, peer.id] } })
          assert.equal(batch.statusCode, 200, batch.body)
          assert.equal(batch.json().targets.length, 2)
          const key = randomUUID(), draftHeaders = { ...headers, 'idempotency-key': key }
          const create = () => app.inject({ method: 'POST', url: `/api/quotes/${target.id}/sync-drafts`,
            headers: draftHeaders, payload: { sourceRecordId: source.recordId, sourceType } })
          const draft = await create()
          assert.equal(draft.statusCode, 200, draft.body)
          assert.deepEqual(draft.json().rows.map((row: { id: string }) => row.id), ['source-chain', 'source-other'])
          assert.equal((await pool.query('SELECT version FROM quotes WHERE id=$1', [target.id])).rows[0].version, '1')
          const apply = () => app.inject({ method: 'POST', url: `/api/quotes/${target.id}/sync-drafts/apply`,
            headers, payload: { draftId: draft.json().draftId } })
          const applied = await apply()
          assert.equal(applied.statusCode, 200, applied.body)
          const saved = (await pool.query('SELECT version,payload FROM quotes WHERE id=$1', [target.id])).rows[0]
          assert.equal(saved.version, '2')
          assert.equal(saved.payload.fields.材质, item.material)
          assert.equal(saved.payload.fields.款式, '素链-手链')
          assert.equal(saved.payload.fields.客户名称, '原目标客户')
          assert.equal(saved.payload.fields.银价, '14.5')
          assert.equal(saved.payload.fields.足金金价, '800')
          const stored = (await pool.query('SELECT rows FROM quote_detail_sets WHERE quote_id=$1', [target.id])).rows[0].rows
          assert.deepEqual(stored.map((row: { id: string }) => row.id), ['source-chain', 'source-other'])
          assert.equal((await create()).json().draftId, draft.json().draftId)
          assert.equal((await apply()).statusCode, 200)
          assert.equal((await pool.query('SELECT version FROM quotes WHERE id=$1', [target.id])).rows[0].version, '2')
          assert.equal((await pool.query("SELECT count(*)::int AS count FROM quote_save_records WHERE quote_id=$1 AND action='quote.sync.apply'", [target.id])).rows[0].count, 1)
          for (const [invalid, error] of [[wrongStyle, 'sync_material_style_mismatch'], [wrongGroup, 'sync_material_group_mismatch']] as const) {
            const response = await app.inject({ method: 'POST', url: `/api/quotes/${target.id}/sync-drafts`,
              headers, payload: { sourceRecordId: invalid.recordId, sourceType } })
            assert.equal(response.statusCode, 409, response.body)
            assert.equal(response.json().error, error)
          }
          assert.deepEqual((await pool.query(`SELECT to_jsonb(s) AS data FROM ${sourceTable} s WHERE id=$1`, [source.id])).rows[0].data, sourceSnapshot)
        })
      }
    }
    await t.test('opening materials preserves target write and role restrictions', async () => {
      for (const { material } of newlyEnabled) {
        const target = await quote(material, '素链-手链', '')
        const source = await quote(material, '素链-手链', '')
        const created = await app.inject({ method: 'POST', url: `/api/quotes/${target.id}/sync-drafts`,
          headers, payload: { sourceRecordId: source.recordId } })
        assert.equal(created.statusCode, 200, created.body)
        await pool.query("UPDATE quotes SET owner_id=NULL,payload=jsonb_set(payload,'{fields,报价员}',$2) WHERE id=$1",
          [target.id, JSON.stringify([{ union_id: 'other-quoter' }])])
        await pool.query('INSERT INTO quote_quoter_access(quote_id,quoter_union_id,can_write) VALUES($1,$2,false)', [target.id, union])
        const requests = [
          { method: 'GET' as const, url: `/api/quotes/${target.id}/sync-candidates` },
          { method: 'GET' as const, url: `/api/quotes/${target.id}/sync-candidates?sourceType=labor` },
          { method: 'POST' as const, url: '/api/quotes/batch-sync/preview', payload: { recordIds: [target.id] } },
          { method: 'POST' as const, url: `/api/quotes/${target.id}/sync-drafts`, payload: { sourceRecordId: source.recordId } },
          { method: 'POST' as const, url: `/api/quotes/${target.id}/sync-drafts/apply`, payload: { draftId: created.json().draftId } },
        ]
        for (const request of requests) {
          const response = await app.inject({ ...request, headers })
          assert.equal(response.statusCode, 403, response.body)
        }
      }
      const target = await quote('不锈钢', '素链-手链', '')
      await pool.query('DELETE FROM role_assignments WHERE user_id=$1', [actor])
      await pool.query("INSERT INTO role_assignments(user_id,role_id) SELECT $1,id FROM roles WHERE code='sales'", [actor])
      const sales = await app.inject({ method: 'GET', url: `/api/quotes/${target.id}/sync-candidates`, headers })
      assert.equal(sales.statusCode, 403, sales.body)
      const anonymous = await app.inject({ method: 'GET', url: `/api/quotes/${target.id}/sync-candidates` })
      assert.equal(anonymous.statusCode, 401, anonymous.body)
    })
  })
