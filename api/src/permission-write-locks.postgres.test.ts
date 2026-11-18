import assert from 'node:assert/strict'
import test from 'node:test'
import { permissionLockFixture } from '../test-helpers/permission-remediation.js'
import { other, postgresOnly, uuid } from '../test-helpers/test-record-bypass.js'
import { applyProductionAction } from './production-order-actions.js'
import { resubmitProductionOrder } from './production-order-resubmit.js'
import { registerQuoteCopyDeleteRoutes } from './quote-copy-delete-routes.js'
import { registerQuotePricingRoutes } from './quote-pricing.js'
import { registerProductionOrderRoutes } from './production-orders.js'

for (const operation of ['production_action', 'production_resubmit', 'silver_price', 'quote_delete'] as const) {
  for (const revoke of [true, false]) {
  test(`${operation} ${revoke ? 'rejects revocation' : 'retains current authority'} during its final lock wait`, postgresOnly, async t => {
    const { pool, request, waitForLock, app, config } = await permissionLockFixture(t)
    await registerQuoteCopyDeleteRoutes(app, config, pool)
    await registerQuotePricingRoutes(app, config, pool)
    await pool.query("UPDATE auth_sessions SET acting_as_role='sales'")
    const role = operation === 'silver_price' ? 'quoter' : 'sales'
    await pool.query('UPDATE auth_sessions SET acting_as_role=$1', [role])
    for (const workspace of ['production', 'quotation']) {
      for (const key of ['workspace.access', 'production.confirm_cad', 'production.order.edit_sales', 'production.order.create']) {
        await pool.query(`INSERT INTO permission_policies(workspace,role_code,action_key,effect,is_published)
          VALUES($1,$2,$3,'allow',true)`, [workspace, role, key])
      }
    }
    const id = uuid(10)
    await pool.query(`INSERT INTO production_orders(id,created_by,create_method,salesperson_union_id,workflow_status,void_status,payload)
      VALUES($1,$2,'manual',$3,$4,$5,'{}')`,
    [id, uuid(2), other, operation === 'production_resubmit' ? '已作废' : '待确认CAD', operation === 'production_resubmit' ? '作废' : null])
    await pool.query("INSERT INTO quotes(id,owner_id,status,payload) VALUES($1,$2,'business_confirmation','{}')", [id, uuid(2)])
    const blocker = await pool.connect()
    try {
      await blocker.query('BEGIN')
      if (operation === 'silver_price') {
        await blocker.query("SELECT pg_advisory_xact_lock(hashtextextended('aibj.silver_price_periods',0))")
      } else {
        await blocker.query(`SELECT id FROM ${operation.startsWith('production') ? 'production_orders' : 'quotes'} WHERE id=$1 FOR UPDATE`, [id])
      }
      const actor = { userId: uuid(2), unionId: other, actingAsRole: role }
      const pending = (operation === 'production_action'
        ? applyProductionAction(pool, id, actor, 'confirm_cad', { cadResult: '重画', reason: '需修改' })
        : operation === 'production_resubmit'
          ? resubmitProductionOrder(pool, id, actor, uuid(900), false)
          : operation === 'silver_price'
            ? request('/api/silver-prices', { price: '8.88' })
            : app.inject({ method: 'DELETE', url: `/api/quotes/${id}`, cookies: { permission_lock: 'session' } }))
        .then(value => ({ value, error: null }), (error: Error & { statusCode?: number }) => ({ value: null, error }))
      await waitForLock()
      if (revoke) {
        await blocker.query('UPDATE role_assignments SET is_active=false WHERE user_id=$1', [uuid(2)])
        await blocker.query('UPDATE auth_sessions SET acting_as_role=NULL')
      }
      await blocker.query('COMMIT')
      const result = await pending
      if (!revoke) {
        assert.equal(result.error, null, JSON.stringify(result))
        if (!operation.startsWith('production')) {
          assert.ok(result.value && 'statusCode' in result.value, JSON.stringify(result))
          assert.equal(result.value.statusCode, 200, 'body' in result.value ? result.value.body : '')
        }
        return
      }
      if (operation.startsWith('production')) assert.equal(result.error?.statusCode, 403, JSON.stringify(result))
      else {
        assert.ok(result.value && 'statusCode' in result.value, JSON.stringify(result))
        assert.equal(result.value.statusCode, 403, 'body' in result.value ? result.value.body : '')
      }
      assert.equal((await pool.query('SELECT count(*) FROM audit_logs')).rows[0].count, '0')
      assert.equal((await pool.query('SELECT count(*) FROM silver_price_periods')).rows[0].count, '0')
      assert.equal((await pool.query('SELECT count(*) FROM production_orders')).rows[0].count, '1')
      assert.equal((await pool.query('SELECT deleted_at FROM quotes')).rows[0].deleted_at, null)
      assert.equal((await pool.query('SELECT cad_result FROM production_orders')).rows[0].cad_result, null)
      assert.equal((await pool.query('SELECT count(*) FROM jobs')).rows[0].count, '0')
    } finally { await blocker.query('ROLLBACK'); blocker.release() }
  })
  }
}

test('production resubmit rechecks authorization after waiting for an existing child order', postgresOnly, async t => {
  const { pool, waitForLock } = await permissionLockFixture(t)
  await pool.query(`INSERT INTO permission_policies(workspace,role_code,action_key,effect,is_published)
    VALUES('production','super_admin','workspace.access','allow',true),
      ('production','super_admin','production.order.create','allow',true)`)
  await pool.query(`INSERT INTO production_orders(id,created_by,create_method,salesperson_union_id,workflow_status,void_status,payload)
    VALUES($1,$2,'manual',$3,'已作废','作废','{}')`, [uuid(10), uuid(2), other])
  await pool.query(`INSERT INTO production_orders(id,created_by,create_method,salesperson_union_id,source_production_order_id,payload)
    VALUES($1,$2,'manual',$3,$4,$5)`,
  [uuid(11), uuid(2), other, uuid(10), { resubmittedFrom: uuid(10), resubmissionKey: 'existing' }])
  const blocker = await pool.connect()
  try {
    await blocker.query('BEGIN')
    await blocker.query('SELECT id FROM production_orders WHERE id=$1 FOR UPDATE', [uuid(11)])
    const pending = resubmitProductionOrder(pool, uuid(10), { userId: uuid(2), unionId: other }, uuid(900), false)
      .then(value => ({ value, error: null }), (error: Error & { statusCode?: number }) => ({ value: null, error }))
    await waitForLock()
    await blocker.query('UPDATE role_assignments SET is_active=false WHERE user_id=$1', [uuid(2)])
    await blocker.query('COMMIT')
    const result = await pending
    assert.equal(result.error?.statusCode, 403, JSON.stringify(result))
    assert.equal((await pool.query('SELECT count(*) FROM production_order_requests')).rows[0].count, '0')
  } finally { await blocker.query('ROLLBACK'); blocker.release() }
})

test('quote workflow rechecks authorization after waiting for the urgent quota row', postgresOnly, async t => {
  const { pool, request, waitForLock } = await permissionLockFixture(t)
  await pool.query(`INSERT INTO permission_policies(workspace,role_code,action_key,effect,is_published)
    VALUES('quotation','super_admin','workspace.access','allow',true),('quotation','super_admin','quote.urgent','allow',true)`)
  await pool.query("INSERT INTO quotes(id,status,payload) VALUES($1,'quote_review','{}')", [uuid(10)])
  const blocker = await pool.connect()
  try {
    await blocker.query('BEGIN')
    await blocker.query(`INSERT INTO quote_urgent_daily_usage(actor_union_id,used_on,used_count)
      VALUES($1,(timezone('Asia/Shanghai',now()))::date,1)`, [other])
    const pending = Promise.resolve(request(`/api/quotes/${uuid(10)}/actions`, { action: 'urgent' }))
    await waitForLock()
    await blocker.query('UPDATE role_assignments SET is_active=false WHERE user_id=$1', [uuid(2)])
    await blocker.query('COMMIT')
    const response = await pending
    assert.equal(response.statusCode, 403, response.body)
    assert.equal((await pool.query('SELECT urgent_at FROM quotes')).rows[0].urgent_at, null)
    assert.equal((await pool.query('SELECT count(*) FROM audit_logs')).rows[0].count, '0')
    assert.equal((await pool.query('SELECT used_count FROM quote_urgent_daily_usage')).rows[0].used_count, 1)
  } finally { await blocker.query('ROLLBACK'); blocker.release() }
})

for (const operation of ['quote_copy', 'silver_price'] as const) {
  test(`${operation} idempotent success rechecks revocation after waiting for the request receipt`, postgresOnly, async t => {
    const { pool, waitForLock, app, config } = await permissionLockFixture(t)
    await registerQuoteCopyDeleteRoutes(app, config, pool)
    await registerQuotePricingRoutes(app, config, pool)
    await pool.query(`INSERT INTO permission_policies(workspace,role_code,action_key,effect,is_published)
      VALUES('quotation','super_admin','workspace.access','allow',true)`)
    await pool.query("INSERT INTO quotes(id,owner_id,status,payload) VALUES($1,$3,'business_confirmation','{}'),($2,$3,'business_confirmation','{}')",
      [uuid(10), uuid(11), uuid(2)])
    const blocker = await pool.connect()
    try {
      await blocker.query('BEGIN')
      if (operation === 'quote_copy') {
        await blocker.query(`INSERT INTO quote_copy_requests(idempotency_key,source_quote_id,owner_union_id,copied_quote_id)
          VALUES('lock-replay',$1,$2,$3)`, [uuid(10), other, uuid(11)])
      } else {
        await blocker.query("INSERT INTO silver_price_periods(id,price,created_by,updated_by) VALUES($1,8.88,$2,$2)", [uuid(20), uuid(2)])
        await blocker.query(`INSERT INTO silver_price_requests(idempotency_key,owner_union_id,price,period_id)
          VALUES('lock-replay',$1,'8.88',$2)`, [other, uuid(20)])
      }
      const pending = Promise.resolve(app.inject({
        method: 'POST', url: operation === 'quote_copy' ? `/api/quotes/${uuid(10)}/copy` : '/api/silver-prices',
        cookies: { permission_lock: 'session' }, headers: { 'idempotency-key': 'lock-replay' },
        ...(operation === 'silver_price' ? { payload: { price: '8.88' } } : {}),
      }))
      await waitForLock()
      await blocker.query('UPDATE role_assignments SET is_active=false WHERE user_id=$1', [uuid(2)])
      await blocker.query('COMMIT')
      const response = await pending
      assert.equal(response.statusCode, 403, response.body)
      assert.equal((await pool.query('SELECT count(*) FROM audit_logs')).rows[0].count, '0')
      assert.equal((await pool.query('SELECT count(*) FROM quotes')).rows[0].count, '2')
    } finally { await blocker.query('ROLLBACK'); blocker.release() }
  })
}

for (const action of ['approve', 'return', 'transfer'] as const) {
  test(`an authorized alternate quoter can ${action} without their own access update invalidating the action`, postgresOnly, async t => {
    const { pool, request } = await permissionLockFixture(t)
    await pool.query("UPDATE roles SET code='quoter' WHERE id=$1", [uuid(3)])
    await pool.query(`INSERT INTO permission_policies(workspace,role_code,action_key,effect,is_published)
      VALUES('quotation','quoter','workspace.access','allow',true),('quotation','quoter',$1,'allow',true)`, [`quote.${action}`])
    await pool.query(`INSERT INTO quotes(id,status,payload) VALUES($1,'quote_review',$2)`,
      [uuid(10), { fields: { 报价员: [{ id: 'on_original' }] } }])
    await pool.query('INSERT INTO quote_quoter_access(quote_id,quoter_union_id,can_write) VALUES($1,$2,true)', [uuid(10), other])
    await pool.query("INSERT INTO users(id,feishu_union_id,name) VALUES($1,'on_target','目标报价员')", [uuid(5)])
    await pool.query('INSERT INTO role_assignments(user_id,role_id) VALUES($1,$2)', [uuid(5), uuid(3)])
    const response = await request(`/api/quotes/${uuid(10)}/actions`, { action, reason: '正式办理', targetUnionId: 'on_target' })
    assert.equal(response.statusCode, 200, response.body)
    assert.equal((await pool.query('SELECT count(*) FROM audit_logs')).rows[0].count, '1')
  })
}

test('production action rejects revocation during a later comment write and rolls back all earlier changes', postgresOnly, async t => {
  const { pool, waitForLock } = await permissionLockFixture(t)
  await pool.query(`INSERT INTO permission_policies(workspace,role_code,action_key,effect,is_published)
    VALUES('production','super_admin','workspace.access','allow',true),
      ('production','super_admin','production.confirm_cad','allow',true)`)
  await pool.query(`INSERT INTO production_orders(id,created_by,create_method,salesperson_union_id,workflow_status,payload)
    VALUES($1,$2,'manual',$3,'待确认CAD','{}')`, [uuid(10), uuid(2), other])
  const blocker = await pool.connect()
  try {
    await blocker.query('BEGIN')
    await blocker.query('LOCK TABLE production_order_comments IN ACCESS EXCLUSIVE MODE')
    const pending = applyProductionAction(pool, uuid(10), { userId: uuid(2), unionId: other }, 'confirm_cad', { cadResult: '重画', reason: '正式原因' })
      .then(value => ({ value, error: null }), (error: Error & { statusCode?: number }) => ({ value: null, error }))
    await waitForLock()
    await blocker.query('UPDATE role_assignments SET is_active=false WHERE user_id=$1', [uuid(2)])
    await blocker.query('COMMIT')
    const result = await pending
    assert.equal(result.error?.statusCode, 403, JSON.stringify(result))
    assert.equal((await pool.query('SELECT cad_result FROM production_orders')).rows[0].cad_result, null)
    assert.equal((await pool.query('SELECT count(*) FROM production_order_comments')).rows[0].count, '0')
    assert.equal((await pool.query('SELECT count(*) FROM audit_logs')).rows[0].count, '0')
  } finally { await blocker.query('ROLLBACK'); blocker.release() }
})

test('creating production from a quote rechecks authority after the source quote row lock', postgresOnly, async t => {
  const { pool, app, config, request, waitForLock } = await permissionLockFixture(t)
  await registerProductionOrderRoutes(app, config, pool)
  await pool.query(`INSERT INTO permission_policies(workspace,role_code,action_key,effect,is_published)
    VALUES('quotation','super_admin','workspace.access','allow',true)`)
  await pool.query("INSERT INTO quotes(id,status,payload) VALUES($1,'approved','{}')", [uuid(10)])
  const blocker = await pool.connect()
  try {
    await blocker.query('BEGIN')
    await blocker.query('SELECT id FROM quotes WHERE id=$1 FOR UPDATE', [uuid(10)])
    const pending = Promise.resolve(request(`/api/quotes/${uuid(10)}/production-orders`, { orderType: ['样品'], needsCadConfirmation: false }))
    await waitForLock()
    await blocker.query('UPDATE role_assignments SET is_active=false WHERE user_id=$1', [uuid(2)])
    await blocker.query('COMMIT')
    const response = await pending
    const count = (await pool.query('SELECT count(*) FROM production_orders')).rows[0].count
    assert.equal(response.statusCode, 403, JSON.stringify({ body: response.body, committedOrders: count }))
    assert.equal(count, '0')
    assert.equal((await pool.query('SELECT count(*) FROM jobs')).rows[0].count, '0')
  } finally { await blocker.query('ROLLBACK'); blocker.release() }
})

for (const action of ['submit_review', 'approve', 'return', 'transfer', 'urgent'] as const) {
  test(`quote ${action} rejects revocation during a later audit write and rolls back the workflow`, postgresOnly, async t => {
    const { pool, request, waitForLock } = await permissionLockFixture(t)
    await pool.query(`INSERT INTO permission_policies(workspace,role_code,action_key,effect,is_published)
      VALUES('quotation','super_admin','workspace.access','allow',true),('quotation','super_admin',$1,'allow',true)`, [`quote.${action}`])
    await pool.query("INSERT INTO quotes(id,status,payload) VALUES($1,$2,'{}')",
      [uuid(10), action === 'submit_review' ? 'business_confirmation' : 'quote_review'])
    await pool.query("INSERT INTO users(id,feishu_union_id,name) VALUES($1,'on_target','目标报价员')", [uuid(5)])
    await pool.query('INSERT INTO role_assignments(user_id,role_id) VALUES($1,$2)', [uuid(5), uuid(3)])
    const blocker = await pool.connect()
    try {
      await blocker.query('BEGIN')
      await blocker.query('LOCK TABLE audit_logs IN ACCESS EXCLUSIVE MODE')
      const pending = Promise.resolve(request(`/api/quotes/${uuid(10)}/actions`, { action, reason: '办理原因', targetUnionId: 'on_target' }))
      await waitForLock()
      await blocker.query('UPDATE role_assignments SET is_active=false WHERE user_id=$1', [uuid(2)])
      await blocker.query('COMMIT')
      const response = await pending
      assert.equal(response.statusCode, 403, response.body)
      assert.equal((await pool.query('SELECT count(*) FROM audit_logs')).rows[0].count, '0')
      assert.equal((await pool.query('SELECT count(*) FROM quote_comments')).rows[0].count, '0')
      assert.equal((await pool.query('SELECT count(*) FROM jobs')).rows[0].count, '0')
      assert.equal((await pool.query('SELECT count(*) FROM notifications')).rows[0].count, '0')
      assert.equal((await pool.query('SELECT version::text FROM quotes')).rows[0].version, '1')
      assert.equal((await pool.query('SELECT urgent_at FROM quotes')).rows[0].urgent_at, null)
    } finally { await blocker.query('ROLLBACK'); blocker.release() }
  })
}
