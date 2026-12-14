import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import multipart from '@fastify/multipart'
import { Client, Pool, type PoolClient } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { TEST_RECORD_OWNER_UNION_ID } from '../../shared/test-records.js'
import { K_GOLD_PLAIN_CHAIN_TABLE } from '../../shared/reference-config.js'
import { registerFeishuAuth } from './feishu-auth.js'
import { registerQuoteRoutes } from './quotes.js'
import { registerQuoteDetailRoutes } from './quote-details.js'
import { registerQuotePricingRoutes } from './quote-pricing.js'
import { registerQuoteImageRoutes } from './quote-image-routes.js'
import { registerQuoteWorkflowRoutes } from './quote-workflow.js'
import { registerQuoteCommentRoutes } from './quote-comments.js'
import { registerQuoteExportRoute } from './quote-export.js'
import { registerQuoteListRoutes } from './quote-list-routes.js'

test('quotation workspace scopes enforce actual routes and persisted data after all migrations in isolated PostgreSQL',
  { skip: !process.env.TEST_DATABASE_URL }, async (t) => {
    assert.equal(process.env.AIBJ_TEST_MODE, '1')
    assert.equal(process.env.NODE_ENV, 'test')
    const url = new URL(process.env.TEST_DATABASE_URL!)
    assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && /test/i.test(decodeURIComponent(url.pathname)))
    const schema = 'quote_scopes_' + randomUUID().replaceAll('-', '')
    const admin = new Client({ connectionString: url.href })
    await admin.connect()
    let pool: Pool | undefined
    const app = Fastify({ logger: { level: 'error' } })
    t.after(async () => {
      try {
        await app.close()
        await pool?.end()
      } finally {
        try { await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`) }
        finally { await admin.end() }
      }
    })
    await admin.query(`CREATE SCHEMA ${schema}`)
    url.searchParams.set('options', '-c search_path=' + schema + ',pg_catalog')
    const db = pool = new Pool({ connectionString: url.href, max: 4, statement_timeout: 15_000, application_name: schema })
    const migrations = (await readdir('db/migrations')).filter((file) => file.endsWith('.sql')).sort()
    assert.ok(migrations.includes('128_personnel_workspace_scopes.sql'))
    for (const file of migrations) {
      const sql = await readFile('db/migrations/' + file, 'utf8')
      if (sql.startsWith('-- online-indexes')) {
        for (const statement of sql.split(';').map((item) => item.trim()).filter(Boolean)) await db.query(statement)
      } else {
        await db.query(sql)
      }
    }
    t.diagnostic(`Applied ${migrations.length} migrations including 128 in random schema ${schema}`)

    const people = {
      reader: randomUUID(), editor: randomUUID(), outside: randomUUID(), owner: randomUUID(),
      repairer: randomUUID(), picker: randomUUID(), formerQuoter: randomUUID(), currentQuoter: randomUUID(),
    }
    type Actor = keyof typeof people
    const unionId = (actor: Actor) => 'quote-scope-' + people[actor]
    const sessionId = (actor: Actor) => 'quote-scope-session-' + people[actor]
    for (const [actor, id] of Object.entries(people) as Array<[Actor, string]>) {
      await db.query('INSERT INTO users(id,feishu_union_id,name,is_active) VALUES($1,$2,$3,true)',
        [id, unionId(actor), '报价范围测试' + actor])
      await db.query("INSERT INTO auth_sessions(id,union_id,name,expires_at) VALUES($1,$2,$3,now()+interval '1 hour')",
        [sessionId(actor), unionId(actor), '报价范围测试' + actor])
    }
    async function assign(actor: Actor, role: string) {
      const result = await db.query(`INSERT INTO role_assignments(user_id,role_id,is_active)
        SELECT $1,id,true FROM roles WHERE code=$2`, [people[actor], role])
      assert.equal(result.rowCount, 1, 'migration must supply role ' + role)
    }
    await assign('reader', 'workspace_reader')
    await assign('editor', 'workspace_editor')
    await assign('outside', 'workspace_editor')
    await assign('repairer', 'workspace_reader')
    await assign('repairer', 'workspace_editor')
    await assign('picker', 'workspace_editor')
    await assign('picker', 'sales')
    await assign('formerQuoter', 'quoter')
    await assign('currentQuoter', 'quoter')
    await db.query(`INSERT INTO personnel_workspace_scopes(user_id,role_code,workspace) VALUES
      ($1,'workspace_reader','quotation'),($2,'workspace_editor','quotation'),($3,'workspace_editor','production')`,
    [people.reader, people.editor, people.outside])

    const quotes = {
      returned: randomUUID(), approved: randomUUID(), ordered: randomUUID(), review: randomUUID(), isolated: randomUUID(),
    }
    for (const [name, id] of Object.entries(quotes)) {
      const status = name === 'returned' ? 'returned' : name === 'review' ? 'quote_review' : 'approved'
      await db.query('INSERT INTO quotes(id,owner_id,status,payload) VALUES($1,$2,$3,$4)', [id, people.owner, status, {
        fields: { 材质: '铜', 款式: '戒指', 产品描述: '原描述', 倒模重量: '0', 报价数量: '1',
          业务员: [{ union_id: unionId('owner'), name: '其他业务员' }] },
        ...(name === 'isolated' ? { testRecordOwnerUnionId: TEST_RECORD_OWNER_UNION_ID } : {}),
      }])
      await db.query("INSERT INTO quote_detail_sets(quote_id,rows,casting_fee_suppressed) VALUES($1,'[]',true)", [id])
    }
    await db.query('INSERT INTO production_orders(quote_id,quote_version,created_by,payload) VALUES($1,1,$2,$3)',
      [quotes.ordered, people.owner, { remark: '既有生产资料保持' }])
    const productionBefore = (await db.query('SELECT * FROM production_orders ORDER BY id')).rows
    const config = loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'quote_scope_test' })
    await app.register(cookie)
    await app.register(multipart)
    await registerFeishuAuth(app, config, db)
    await registerQuoteRoutes(app, config, db)
    await registerQuoteListRoutes(app, config, db)
    await registerQuoteDetailRoutes(app, config, db)
    await registerQuotePricingRoutes(app, config, db)
    await registerQuoteImageRoutes(app, config, db)
    await registerQuoteWorkflowRoutes(app, config, db)
    await registerQuoteCommentRoutes(app, config, db)
    await registerQuoteExportRoute(app, config, db)
    await app.ready()
    const cookies = (actor: Actor) => ({ quote_scope_test: sessionId(actor) })
    const detail = (actor: Actor, id = quotes.ordered, suffix = '') =>
      app.inject({ url: `/api/quotes/${id}${suffix}`, cookies: cookies(actor) })
    function saves(actor: Actor, id: string) {
      const base = `/api/quotes/${id}`
      return [
        () => app.inject({ method: 'PATCH', url: base, cookies: cookies(actor), payload: { description: '实际产品保存', castingWeight: '0' } }),
        () => app.inject({ method: 'PUT', url: base + '/pricing-inputs', cookies: cookies(actor),
          payload: { quoteQuantity: '3', links: ['https://example.com/quote-scope'] } }),
        () => app.inject({ method: 'PUT', url: base + '/detail-rows', cookies: cookies(actor),
          payload: { castingFeeSuppressed: true, rows: [{ id: 'scope-fee', groupKey: '其他费', sourceType: 'custom',
            auxiliaryInfo: '', unitPrice: '12.5', quantity: '2', subtotal: '25', note: '真实数据库专项' }] } }),
        () => app.inject({ method: 'PUT', url: base + '/images', cookies: cookies(actor),
          headers: { 'content-type': 'multipart/form-data; boundary=quote-scope' },
          payload: '--quote-scope\r\nContent-Disposition: form-data; name="keep"\r\n\r\n[]\r\n--quote-scope--\r\n' }),
      ]
    }
    async function snapshot(connection: Pick<Pool, 'query'> = db) {
      return {
        quotes: (await connection.query('SELECT * FROM quotes ORDER BY id')).rows,
        details: (await connection.query('SELECT * FROM quote_detail_sets ORDER BY quote_id')).rows,
        records: (await connection.query('SELECT * FROM quote_save_records ORDER BY id')).rows,
        calculations: (await connection.query('SELECT * FROM quote_calculations ORDER BY id')).rows,
        snapshots: (await connection.query('SELECT * FROM quote_snapshots ORDER BY id')).rows,
        audits: (await connection.query('SELECT * FROM audit_logs ORDER BY id')).rows,
        jobs: (await connection.query('SELECT * FROM jobs ORDER BY id')).rows,
        production: (await connection.query('SELECT * FROM production_orders ORDER BY id')).rows,
      }
    }
    async function requestBehindLock<T>(id: string, request: () => PromiseLike<T>, change: (client: PoolClient) => Promise<void>) {
      const blocker = await db.connect()
      let pending: Promise<T> | undefined
      try {
        await blocker.query('BEGIN')
        await blocker.query('SELECT id FROM quotes WHERE id=$1 FOR UPDATE', [id])
        pending = Promise.resolve(request())
        const deadline = Date.now() + 5_000
        while (true) {
          const waiting = await db.query(`SELECT 1 FROM pg_stat_activity
            WHERE application_name=$1 AND wait_event_type='Lock'
              AND query LIKE '%FROM quotes%' AND query LIKE '%FOR UPDATE%'`, [schema])
          if (waiting.rowCount) break
          assert.ok(Date.now() < deadline, 'actual quote route must be waiting for the held row lock')
          await delay(10)
        }
        await change(blocker)
        const expected = await snapshot(blocker)
        await blocker.query('COMMIT')
        return { response: await pending, expected }
      } finally {
        await blocker.query('ROLLBACK')
        blocker.release()
        await pending?.catch(() => undefined)
      }
    }

    await t.test('transfers revoke the prior quoter from list, selection, detail, comments, and export', async () => {
      const review = randomUUID()
      const ref = `/api/quotes/${review}`
      const list = (actor: Actor, search = '') => app.inject({ url: `/api/quotes?status=${encodeURIComponent('报价核算中')}${search}`, cookies: cookies(actor) })
      await db.query(`INSERT INTO quotes(id,status,payload) VALUES($1,'quote_review',$2)`,
        [review, { fields: { 材质: '铜', 款式: '戒指', 报价员: [{ id: unionId('formerQuoter') }] } }])
      await db.query('INSERT INTO quote_quoter_access (quote_id, quoter_union_id, is_original, can_write) VALUES ($1,$2,true,true)',
        [review, unionId('formerQuoter')])
      const initial = await list('formerQuoter')
      assert.equal(initial.statusCode, 200, initial.body)
      assert.equal(initial.json().total, 1)
      assert.equal((await detail('formerQuoter', review)).statusCode, 200)

      const response = await app.inject({ method: 'POST', url: ref + '/actions', cookies: cookies('formerQuoter'),
        payload: { action: 'transfer', targetUnionId: unionId('currentQuoter'), reason: '转交回归' } })
      assert.equal(response.statusCode, 200, response.body)
      assert.equal(response.json().status, 'quote_review')
      assert.equal((await db.query('SELECT can_write FROM quote_quoter_access WHERE quote_id=$1 AND is_original', [review])).rows[0].can_write, false)
      const former = await list('formerQuoter')
      assert.equal(former.statusCode, 200, former.body)
      assert.deepEqual(former.json().quotes, [])
      assert.equal(former.json().summary.quoteReview, 0)
      const selected = await list('formerQuoter', '&idsOnly=1')
      assert.equal(selected.statusCode, 200, selected.body)
      assert.deepEqual(selected.json().ids, [])
      for (const suffix of ['', '/detail-rows', '/comments']) {
        assert.equal((await detail('formerQuoter', review, suffix)).statusCode, 404, suffix)
        assert.equal((await detail('currentQuoter', review, suffix)).statusCode, 200, suffix)
      }
      const exportResult = await app.inject({ method: 'POST', url: '/api/quotes/export', cookies: cookies('formerQuoter'), payload: { recordIds: [review] } })
      assert.equal(exportResult.statusCode, 403, exportResult.body)
      assert.equal(exportResult.json().error, 'quote_export_record_forbidden')
      const current = await list('currentQuoter')
      assert.equal(current.statusCode, 200, current.body)
      assert.equal(current.json().quotes[0]?.localId, review)
      assert.equal((await detail('currentQuoter', review)).json().canEdit, true)
    })

    await t.test('real auth exposes only migration-seeded data policies for the configured quotation scope', async () => {
      for (const actor of ['reader', 'editor', 'outside'] as const) {
        const response = await app.inject({ url: '/api/auth/me', cookies: cookies(actor) })
        assert.equal(response.statusCode, 200, response.body)
        const user = response.json().user
        assert.deepEqual(user.roles.map((role: { code: string }) => role.code), [actor === 'reader' ? 'workspace_reader' : 'workspace_editor'])
        assert.deepEqual(user.workspaceScopes, actor === 'reader' ? { read: ['quotation'], edit: [] }
          : { read: [], edit: [actor === 'editor' ? 'quotation' : 'production'] })
        const actions = user.permissions.filter((permission: { workspace: string }) => permission.workspace === 'quotation')
          .map((permission: { actionKey: string }) => permission.actionKey).sort()
        assert.deepEqual(actions, actor === 'outside' ? [] : actor === 'reader'
          ? ['workspace.access'] : ['quote.edit', 'workspace.access'])
      }
    })

    await t.test('reader reads another ordered quote and refuses all four saves without hidden writes or partition bypass', async () => {
      const before = await snapshot()
      for (const suffix of ['', '/pricing-inputs', '/detail-rows']) {
        const response = await detail('reader', quotes.ordered, suffix)
        assert.equal(response.statusCode, 200, response.body)
        if (!suffix) {
          assert.equal(response.json().canEdit, false)
          assert.equal(response.json().canEditImages, false)
          assert.equal(response.json().canEditForWorkflow, false)
        }
      }
      for (const save of saves('reader', quotes.ordered)) {
        const response = await save()
        assert.equal(response.statusCode, 403, response.body)
      }
      assert.equal((await detail('reader', quotes.isolated)).statusCode, 404)
      assert.deepEqual(await snapshot(), before)
    })

    await t.test('editor persists product pricing and detail data across ownership and terminal/ordered stages without advancing flow', async () => {
      for (const name of ['returned', 'approved', 'ordered'] as const) {
        const id = quotes[name]
        const before = (await db.query('SELECT owner_id,status,version FROM quotes WHERE id=$1', [id])).rows[0]!
        assert.notEqual(before.owner_id, people.editor)
        const access = await detail('editor', id)
        assert.equal(access.statusCode, 200, access.body)
        assert.equal(access.json().hasWorkspaceEditor, true)
        assert.equal(access.json().canEdit, true)
        assert.equal(access.json().canEditForWorkflow, false)
        for (const save of saves('editor', id).slice(0, 3)) {
          const response = await save()
          assert.equal(response.statusCode, 200, name + ': ' + response.body)
        }
        const saved = (await db.query('SELECT * FROM quotes WHERE id=$1', [id])).rows[0]!
        assert.equal(saved.owner_id, before.owner_id)
        assert.equal(saved.status, before.status)
        assert.equal(Number(saved.version), Number(before.version) + 3)
        assert.equal(saved.payload.fields.产品描述, '实际产品保存')
        assert.equal(saved.payload.fields.报价数量, '3')
        assert.deepEqual(saved.payload.fields.链接, ['https://example.com/quote-scope'])
        const details = (await db.query('SELECT rows,updated_by FROM quote_detail_sets WHERE quote_id=$1', [id])).rows[0]!
        assert.equal(details.updated_by, people.editor)
        assert.equal(details.rows[0].id, 'scope-fee')
        assert.equal(details.rows[0].unitPrice, '12.5')
        assert.equal(details.rows[0].quantity, '2')
        const calculation = (await db.query('SELECT version,result_amount FROM quote_calculations WHERE quote_id=$1 ORDER BY version DESC LIMIT 1', [id])).rows[0]!
        assert.equal(Number(calculation.version), Number(saved.version))
        assert.equal(Number(calculation.result_amount), Number(saved.final_amount))
        assert.ok(Number(saved.final_amount) > 0)
        const records = await db.query('SELECT actor_id FROM quote_save_records WHERE quote_id=$1', [id])
        assert.equal(records.rowCount, 3)
        assert.ok(records.rows.every((record) => record.actor_id === people.editor))
        const reloaded = await detail('editor', id)
        assert.equal(reloaded.statusCode, 200, reloaded.body)
        assert.equal(reloaded.json().description, '实际产品保存')
      }
      assert.deepEqual((await db.query('SELECT * FROM production_orders ORDER BY id')).rows, productionBefore)
      assert.equal((await detail('editor', quotes.isolated)).statusCode, 404)
    })

    await t.test('an editor scoped to another workspace cannot read or save quotations', async () => {
      const before = await snapshot()
      assert.equal((await detail('outside')).statusCode, 404)
      for (const save of saves('outside', quotes.ordered)) {
        const response = await save()
        assert.equal(response.statusCode, 404, response.body)
      }
      assert.deepEqual(await snapshot(), before)
    })

    for (const mode of ['revoked', 'reader', 'marked'] as const) {
      await t.test('automatic casting repair rechecks locked permissions and partition after ' + mode, async () => {
        await db.query('DELETE FROM personnel_workspace_scopes WHERE user_id=$1', [people.repairer])
        await db.query("INSERT INTO personnel_workspace_scopes VALUES($1,'workspace_editor','quotation')", [people.repairer])
        const id = randomUUID()
        await db.query("INSERT INTO quotes(id,owner_id,status,payload) VALUES($1,$2,'quote_review',$3)", [id, people.owner, {
          fields: { 材质: 'S925', 款式: '耳夹', 倒模重量: '1.5', 银价: '14.5', 银价来源: 'manual' },
        }])
        await db.query("INSERT INTO quote_detail_sets(quote_id,rows,casting_fee_suppressed) VALUES($1,'[]',false)", [id])
        const { response, expected } = await requestBehindLock(id, () => detail('repairer', id, '/detail-rows'), async (client) => {
          if (mode === 'marked') {
            await client.query("UPDATE quotes SET payload=jsonb_set(payload,'{testRecordOwnerUnionId}',to_jsonb($2::text)) WHERE id=$1",
              [id, TEST_RECORD_OWNER_UNION_ID])
          } else {
            await client.query('DELETE FROM personnel_workspace_scopes WHERE user_id=$1', [people.repairer])
            if (mode === 'reader') await client.query("INSERT INTO personnel_workspace_scopes VALUES($1,'workspace_reader','quotation')", [people.repairer])
          }
        })
        assert.equal(response.statusCode, mode === 'reader' ? 403 : 404, response.body)
        assert.deepEqual(await snapshot(), expected, 'a stale GET must not repair rows, prices, versions or history')
      })
    }

    await t.test('an authorized editor still repairs casting fees once and subsequent reads are idempotent', async () => {
      const id = randomUUID()
      await db.query("INSERT INTO quotes(id,owner_id,status,payload) VALUES($1,$2,'quote_review',$3)", [id, people.owner, {
        fields: { 材质: 'S925', 款式: '耳夹', 倒模重量: '1.5', 银价: '14.5', 银价来源: 'manual' },
      }])
      await db.query("INSERT INTO quote_detail_sets(quote_id,rows,casting_fee_suppressed) VALUES($1,'[]',false)", [id])
      const response = await detail('editor', id, '/detail-rows')
      assert.equal(response.statusCode, 200, response.body)
      const saved = (await db.query('SELECT version,rows,updated_by FROM quote_detail_sets WHERE quote_id=$1', [id])).rows[0]!
      assert.equal(Number(saved.version), 2)
      assert.equal(saved.updated_by, people.editor)
      assert.equal(saved.rows[0].groupKey, '倒模费')
      assert.equal(saved.rows[0].subtotal, '0.6')
      assert.equal(Number((await db.query('SELECT version FROM quotes WHERE id=$1', [id])).rows[0].version), 2)
      const before = await snapshot()
      assert.equal((await detail('editor', id, '/detail-rows')).statusCode, 200)
      assert.deepEqual(await snapshot(), before)
    })

    await t.test('catalog selection rechecks its exclusive permission after editor revocation while ordinary sales remains writable', async () => {
      await db.query("INSERT INTO personnel_workspace_scopes VALUES($1,'workspace_editor','quotation')", [people.picker])
      const id = randomUUID()
      await db.query("INSERT INTO quotes(id,owner_id,status,payload) VALUES($1,$2,'returned',$3)", [id, people.picker, {
        fields: { 材质: '18K', 款式: '素链-项链', 产品描述: '原描述', 足金金价: '800', 倒模重量: '0.5' },
      }])
      await db.query(`INSERT INTO reference_records(category,feishu_record_id,business_id,payload)
        VALUES($1,'catalog-race-reference','KGSL-RACE',$2)`, [K_GOLD_PLAIN_CHAIN_TABLE, {
        fields: { SKU: 'SCOPE-CHAIN', 确认工费: '30', 电镀费: '0', 预估金重: '0.5', 损耗: '1.03', '补口费/克': '5.4' },
      }])
      const select = () => app.inject({ method: 'PATCH', url: `/api/quotes/${id}`, cookies: cookies('picker'),
        payload: { kGoldPlainChainBusinessId: 'KGSL-RACE', material: '18K', style: '素链-项链', description: '不应保存' } })
      const { response, expected } = await requestBehindLock(id, select, async (client) => {
        await client.query('DELETE FROM personnel_workspace_scopes WHERE user_id=$1', [people.picker])
      })
      assert.equal(response.statusCode, 403, response.body)
      assert.equal(response.json().error, 'k_gold_plain_chain_forbidden')
      assert.deepEqual(await snapshot(), expected)
      const ordinary = await app.inject({ method: 'PATCH', url: `/api/quotes/${id}`, cookies: cookies('picker'),
        payload: { description: '普通业务资料仍可维护', material: '18K', style: '素链-项链' } })
      assert.equal(ordinary.statusCode, 200, ordinary.body)
      assert.equal((await db.query('SELECT payload FROM quotes WHERE id=$1', [id])).rows[0].payload.fields.上架款K金素链, undefined)
      await db.query("INSERT INTO personnel_workspace_scopes VALUES($1,'workspace_editor','quotation')", [people.picker])
      const allowed = await select()
      assert.equal(allowed.statusCode, 200, allowed.body)
      assert.equal((await db.query('SELECT payload FROM quotes WHERE id=$1', [id])).rows[0].payload.fields.上架款K金素链.businessId, 'KGSL-RACE')
    })

    await t.test('new roles have no workflows and mixing ordinary jobs never expands their original record scope', async () => {
      const before = await snapshot()
      const act = (actor: Actor, action: string, id: string) => app.inject({
        method: 'POST', url: `/api/quotes/${id}/actions`, cookies: cookies(actor),
        payload: { action, reason: '范围验证', targetUnionId: unionId('owner') },
      })
      for (const actor of ['reader', 'editor'] as const) {
        for (const action of ['submit_review', 'urgent', 'approve', 'return', 'transfer']) {
          const response = await act(actor, action, action === 'submit_review' ? quotes.returned : quotes.review)
          assert.equal(response.statusCode, 403, response.body)
          assert.equal(response.json().error, 'quote_action_forbidden')
        }
      }
      await assign('reader', 'sales')
      await assign('editor', 'quoter')
      for (const [actor, action, id] of [
        ['reader', 'submit_review', quotes.returned], ['reader', 'urgent', quotes.review],
        ['editor', 'approve', quotes.review], ['editor', 'return', quotes.review], ['editor', 'transfer', quotes.review],
      ] as const) {
        const response = await act(actor, action, id)
        assert.equal(response.statusCode, 404, response.body)
        assert.equal(response.json().error, 'quote_not_found')
      }
      assert.deepEqual(await snapshot(), before)
    })

    await t.test('deleting quotation scopes immediately revokes reads and all saves on the same live sessions', async () => {
      for (const actor of ['reader', 'editor'] as const) {
        assert.equal((await detail(actor)).statusCode, 200)
        await db.query("DELETE FROM personnel_workspace_scopes WHERE user_id=$1 AND workspace='quotation'", [people[actor]])
        const before = await snapshot()
        assert.equal((await detail(actor)).statusCode, 404)
        for (const save of saves(actor, quotes.ordered)) {
          const response = await save()
          assert.equal(response.statusCode, 404, response.body)
        }
        assert.deepEqual(await snapshot(), before)
      }
      assert.deepEqual((await db.query('SELECT * FROM production_orders ORDER BY id')).rows, productionBefore)
    })
  })
