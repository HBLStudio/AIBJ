import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { Client, Pool } from 'pg'
import { enqueueIncreaseLaborNewQuoteAfterProductionSync, increaseLaborFee } from './labor-increase.js'
import { applyLaborAction } from './labor-actions.js'
import type { LaborQueryRow } from './labor-workspace-access.js'

test('real local and external increases retain their routes, full records, update behavior and atomic rollback', { skip: !process.env.TEST_DATABASE_URL }, async t => {
  assert.equal(process.env.AIBJ_TEST_MODE, '1')
  const url = new URL(process.env.TEST_DATABASE_URL!)
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && /test/i.test(url.pathname))
  const schema = 'labor_route_' + randomUUID().replaceAll('-', '')
  const admin = new Client({ connectionString: url.href })
  await admin.connect()
  await admin.query(`CREATE SCHEMA ${schema}`)
  t.after(async () => { await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end() })
  url.searchParams.set('options', '-c search_path=' + schema)
  const db = new Pool({ connectionString: url.href, max: 3 })
  t.after(() => db.end())
  for (const table of [
    'production_orders', 'production_quotes', 'labor_fee_confirmations', 'labor_detail_sets', 'supplier_contracts',
    'audit_logs', 'labor_save_records', 'outbox_messages', 'jobs', 'roles', 'role_assignments', 'permission_policies',
  ]) await db.query(`CREATE TABLE ${table} (LIKE public.${table} INCLUDING DEFAULTS INCLUDING INDEXES)`)
  const actor = { userId: randomUUID(), unionId: 'quoter', name: '报价员' }
  const roleId = randomUUID()
  await db.query("INSERT INTO roles (id, code, name) VALUES ($1, 'quoter', 'quoter')", [roleId])
  await db.query('INSERT INTO role_assignments (user_id, role_id, is_active) VALUES ($1, $2, true)', [actor.userId, roleId])
  for (const action of ['workspace.access', 'labor.increase_labor', 'labor.update_labor']) {
    await db.query(`INSERT INTO permission_policies (role_code, workspace, action_key, effect, is_published)
      VALUES ('quoter', 'labor', $1, 'allow', true)`, [action])
  }
  const picture = { asset_id: randomUUID(), name: '原图.png' }
  const originalJewelryQuote = randomUUID()
  async function seed(external: boolean, hasOrder: boolean, origin: string) {
    const quoteId = randomUUID(), laborId = randomUUID(), orderId = hasOrder ? randomUUID() : null
    const productionRecordId = external ? 'rec' + quoteId.replaceAll('-', '') : null
    const fields = { SKU: '0', 数量: 0, 下单数量: 0, 工费: 0, 给供应商的版费: 0, 业务备注: '',
      生产要求: '抛光\n勿磨圆', 产品图: [picture], CAD图: [], 最终确认图片: [], 订单类型: ['大货'],
      业务员: [{ id: 'sales', id_type: 'union_id', name: '业务员甲' }],
      跟单员: [{ id: 'follower', id_type: 'union_id', name: '跟单员甲' }],
      关联报价ID: 'rec-jewelry-original', 工费类型: '原始工费', 确认工费状态: '审核通过', 合同状态: '已下发' }
    const payload = { source: { origin, ...(orderId ? { production_order_id: orderId } : {}) }, fields }
    const orderPayload = { sku: '0', followerSku: '0', followerRequirements: '', productionRequirements: '生产资料', orderQuantity: 0,
      productImages: [picture], cadImages: [], finalConfirmationImages: [], salePriceRmb: 0, customerVersionFee: '', supplier: '供应商',
      fields: { 采购下单完成的时间: 1760000000000 } }
    if (orderId) await db.query(`INSERT INTO production_orders(id,quote_id,quote_version,handler_union_id,payload,
      salesperson_union_id,sku,order_type,feishu_record_id,workflow_status) VALUES($1,$2,3,'follower',$3,'sales','0','大货',$4,'待合同下单')`,
    [orderId, originalJewelryQuote, orderPayload, productionRecordId])
    await db.query(`INSERT INTO production_quotes(id,source_base_token,source_table_id,feishu_record_id,production_record_id,
      status,labor_type,labor_status,contract_status,primary_quoter_union_id,effective_quoter_union_id,purchaser_union_id,
      supplier_name,payload,sync_status,production_order_id) VALUES($1,'source','table',$2,$3,'审核通过','原始工费','审核通过','已下发',
      'quoter','quoter','buyer','供应商',$4,'synced',$5)`,[quoteId,external?'rec'+laborId.replaceAll('-',''):null,productionRecordId,payload,orderId])
    await db.query(`INSERT INTO labor_fee_confirmations(id,production_quote_id,status,owner_id,final_amount,snapshot,sync_status,final_price,final_plate_fee,quote_id)
      VALUES($1,$2,'审核通过',$3,0,$4,'synced',0,0,$5)`,[laborId,quoteId,actor.userId,{ fields },originalJewelryQuote])
    await db.query('INSERT INTO labor_detail_sets VALUES($1,2,$2,$3)',[laborId,JSON.stringify([{ description: '石头', quantity: 0, subtotal: 0, note: '' }]),actor.userId])
    await db.query(`INSERT INTO supplier_contracts (production_quote_id,status,supplier_name,owner_id,final_amount,payload,sync_status,deleted_at) VALUES($1,'已下发','供应商',$2,0,$3,'synced',NULL)`,[quoteId,actor.userId,{ fields }])
    return { row: { id: laborId, production_quote_id: quoteId } as LaborQueryRow, orderId, fields, orderPayload }
  }
  async function snapshot(id: string) {
    return (await db.query(`SELECT to_jsonb(pq) AS quote,to_jsonb(l) AS labor,to_jsonb(c) AS contract,to_jsonb(po) AS production
      FROM production_quotes pq JOIN labor_fee_confirmations l ON l.production_quote_id=pq.id
      JOIN supplier_contracts c ON c.production_quote_id=pq.id LEFT JOIN production_orders po ON po.id=pq.production_order_id WHERE pq.id=$1`,[id])).rows[0]
  }
  for (const [external, hasOrder, origin] of [
    [false, true, 'local_production_order'], [false, false, 'local_labor_entry'],
    [false, false, 'legacy_labor_import'], [true, true, 'feishu'], [true, false, 'feishu'],
  ] as const) {
    await t.test(`${origin} ${hasOrder ? 'with' : 'without'} production association`, async () => {
      const f = await seed(external, hasOrder, origin)
      const original = await snapshot(f.row.production_quote_id)
      const result = await increaseLaborFee(db, f.row, actor, ['quoter'])
      assert.deepEqual(await snapshot(f.row.production_quote_id), original)
      const fresh = await snapshot(result.productionQuoteId)
      assert.equal(fresh.quote.sync_status, external ? 'pending' : 'synced')
      assert.equal(fresh.labor.sync_status, external ? 'pending' : 'synced')
      assert.equal(fresh.contract.sync_status, external ? 'pending' : 'synced')
      assert.equal(fresh.production.sync_status, external ? 'pending' : 'synced')
      assert.equal(fresh.quote.labor_type, '涨价工费')
      assert.equal(fresh.labor.status, '报价处理')
      assert.equal(fresh.contract.status, '未下发')
      assert.equal(fresh.labor.final_price, 0)
      assert.equal(fresh.labor.final_plate_fee, 0)
      assert.equal(fresh.labor.quote_id, originalJewelryQuote)
      for (const key of ['SKU', '数量', '下单数量', '工费', '业务备注', '产品图', 'CAD图', '生产要求']) {
        assert.deepEqual(fresh.quote.payload.fields[key], f.fields[key as keyof typeof f.fields])
      }
      assert.deepEqual(fresh.production.payload.productImages, [picture])
      assert.equal(fresh.production.payload.orderQuantity, 0)
      assert.equal(fresh.production.handler_union_id, 'follower')
      if (hasOrder) {
        assert.equal(fresh.production.source_production_order_id, f.orderId)
        assert.equal(fresh.production.payload.followerRequirements, '')
      }
      const details = (await db.query('SELECT rows FROM labor_detail_sets WHERE labor_fee_confirmation_id=$1',[result.laborId])).rows[0].rows
      assert.deepEqual(details, [{ description: '石头', quantity: 0, subtotal: 0, note: '' }])
      let tasks = (await db.query(`SELECT job_type FROM jobs WHERE payload->>'orderId'=$1`,[result.productionOrderId])).rows
      assert.deepEqual(tasks.map(r => r.job_type), external ? ['feishu.production_order.create'] : [])
      await enqueueIncreaseLaborNewQuoteAfterProductionSync(db, result.productionOrderId, 'rec-new-production')
      const afterCallback = await snapshot(result.productionQuoteId)
      assert.equal(afterCallback.quote.production_record_id, external ? 'rec-new-production' : null)
      tasks = (await db.query(`SELECT job_type FROM jobs WHERE payload->>'productionQuoteId'=$1`,[result.productionQuoteId])).rows
      assert.deepEqual(tasks.map(r => r.job_type).sort(), external ? ['feishu.new_quote.create','feishu.production_order.create'] : [])
      const updated = await applyLaborAction(db, f.row, actor, 'update_labor', '', { roles: ['quoter'] })
      assert.equal(updated.laborType, '更新工费')
      const afterUpdate = await snapshot(f.row.production_quote_id)
      assert.equal(afterUpdate.quote.labor_status, '报价处理')
      assert.equal(afterUpdate.quote.labor_type, '更新工费')
      assert.equal(afterUpdate.quote.contract_status, '已撤回')
      assert.equal(afterUpdate.contract.status, '已撤回')
      if (hasOrder) {
        assert.equal(afterUpdate.production.workflow_status, '工费确认中')
        assert.equal(afterUpdate.production.payload.fields['采购下单完成的时间'], null)
      }
      const updateJobs = (await db.query(`SELECT job_type FROM jobs WHERE payload->>'laborId'=$1`,[f.row.id])).rows
      assert.deepEqual(updateJobs.map(r=>r.job_type), external ? ['feishu.new_quote.update'] : [])
      assert.equal((await snapshot(f.row.production_quote_id)).quote.production_order_id, f.orderId)
    })
  }
  for (const action of ['increase_labor', 'update_labor']) await t.test(`${action} rejects an actual lock-wait reassignment`, async () => {
    const f = await seed(false, true, 'local_production_order')
    const blocker = await db.connect()
    const blockerPid = (await blocker.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0].pid
    let completion: Promise<unknown> | undefined
    try {
      await blocker.query('BEGIN')
      await blocker.query('UPDATE production_quotes SET effective_quoter_union_id=$2 WHERE id=$1', [f.row.production_quote_id, 'new-quoter'])
      completion = (action === 'increase_labor'
        ? increaseLaborFee(db, f.row, actor, ['quoter'])
        : applyLaborAction(db, f.row, actor, action, '', { roles: ['quoter'] }))
        .then(() => null, (error: unknown) => error)
      let waiting = false
      const deadline = Date.now() + 5000
      while (Date.now() < deadline) {
        const active = await db.query(`SELECT EXISTS(
          SELECT 1 FROM pg_stat_activity WHERE datname=current_database()
            AND pid<>pg_backend_pid() AND $1=ANY(pg_blocking_pids(pid))
        ) AS waiting`, [blockerPid])
        if (active.rows[0].waiting) { waiting = true; break }
        await delay(20)
      }
      assert.equal(waiting, true, 'the action must really wait behind the reassignment lock')
      await blocker.query('COMMIT')
      const error = await completion
      assert.ok(error instanceof Error)
      assert.equal(error.message, 'labor_action_forbidden')
      const current = await snapshot(f.row.production_quote_id)
      assert.equal(current.quote.labor_status, '审核通过')
      assert.equal(current.quote.effective_quoter_union_id, 'new-quoter')
      assert.equal((await db.query('SELECT count(*)::int AS count FROM production_quotes WHERE source_production_quote_id=$1', [f.row.production_quote_id])).rows[0].count, 0)
      assert.equal((await db.query("SELECT count(*)::int AS count FROM jobs WHERE payload->>'laborId'=$1", [f.row.id])).rows[0].count, 0)
    } finally {
      await blocker.query('ROLLBACK')
      blocker.release()
      await completion
    }
  })
  await t.test('audit failure leaves no copies or queued operations', async () => {
    const f = await seed(false, true, 'local_production_order')
    const before = await snapshot(f.row.production_quote_id)
    await db.query(`CREATE FUNCTION fail_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'audit_failed'; END $$;
      CREATE TRIGGER fail_audit BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION fail_audit();`)
    await assert.rejects(increaseLaborFee(db, f.row, actor, ['quoter']), /audit_failed/)
    assert.deepEqual(await snapshot(f.row.production_quote_id), before)
    assert.equal((await db.query('SELECT count(*)::int AS count FROM production_quotes WHERE source_production_quote_id=$1',[f.row.production_quote_id])).rows[0].count,0)
    assert.equal((await db.query('SELECT count(*)::int AS count FROM production_orders WHERE source_production_order_id=$1',[f.orderId])).rows[0].count,0)
  })
})
