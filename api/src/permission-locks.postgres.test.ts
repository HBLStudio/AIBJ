import assert from 'node:assert/strict'
import test from 'node:test'
import { permissionLockFixture } from '../test-helpers/permission-remediation.js'
import { marked, postgresOnly, uuid } from '../test-helpers/test-record-bypass.js'

test('role switching cannot restore simulation after real administrator revocation while waiting for the personnel lock', postgresOnly, async t => {
  const { pool, request, waitForLock } = await permissionLockFixture(t)
  const blocker = await pool.connect()
  try {
    await blocker.query('BEGIN')
    await blocker.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [uuid(2)])
    const pending = Promise.resolve(request('/api/auth/acting-role', { roleCode: 'sales' }))
    await waitForLock()
    await blocker.query('UPDATE role_assignments SET is_active=false WHERE user_id=$1', [uuid(2)])
    await blocker.query('COMMIT')
    const response = await pending
    assert.equal(response.statusCode, 403, response.body)
    assert.equal((await pool.query('SELECT acting_as_role FROM auth_sessions')).rows[0].acting_as_role, null)
    assert.equal((await pool.query('SELECT count(*) FROM audit_logs')).rows[0].count, '0')
  } finally { await blocker.query('ROLLBACK'); blocker.release() }
})

for (const change of ['scope', 'permission'] as const) {
  test(`direct retry rechecks ${change} after actually waiting for the task row lock`, postgresOnly, async t => {
    const { pool, request, waitForLock } = await permissionLockFixture(t)
    await pool.query("INSERT INTO quotes(id,payload) VALUES($1,'{}')", [uuid(10)])
    await pool.query(`INSERT INTO jobs(id,job_type,status,payload,last_error,dead_lettered_at)
      VALUES($1,'feishu.quote.sync','dead_letter',$2,'external_request_timeout',now())`, [uuid(950), { quoteId: uuid(10) }])
    const blocker = await pool.connect()
    try {
      await blocker.query('BEGIN')
      await blocker.query('SELECT id FROM jobs WHERE id=$1 FOR UPDATE', [uuid(950)])
      const pending = Promise.resolve(request(`/api/admin/jobs/${uuid(950)}/retry`))
      await waitForLock()
      if (change === 'scope') await blocker.query('UPDATE quotes SET payload=$1 WHERE id=$2', [marked, uuid(10)])
      else await blocker.query('UPDATE role_assignments SET is_active=false WHERE user_id=$1', [uuid(2)])
      await blocker.query('COMMIT')
      const response = await pending
      assert.equal(response.statusCode, change === 'scope' ? 404 : 403, response.body)
      assert.doesNotMatch(response.body, /recommendation/)
      assert.deepEqual((await pool.query('SELECT status,last_error FROM jobs')).rows, [{ status: 'dead_letter', last_error: 'external_request_timeout' }])
    } finally { await blocker.query('ROLLBACK'); blocker.release() }
  })
}

for (const change of ['scope', 'permission', 'session'] as const) {
  test(`direct retry rechecks ${change} after waiting for the final outbox row lock`, postgresOnly, async t => {
    const { pool, request, waitForLock } = await permissionLockFixture(t)
    await pool.query("INSERT INTO quotes(id,payload) VALUES($1,'{}'),($2,$3)", [uuid(10), uuid(11), marked])
    await pool.query(`INSERT INTO outbox_messages(id,topic,aggregate_type,aggregate_id,payload,status,last_error)
      VALUES($1,'isolated','quote',$2,'{}','dead_letter','external_request_timeout')`, [uuid(800), uuid(10)])
    await pool.query(`INSERT INTO jobs(id,job_type,status,payload,last_error,dead_lettered_at)
      VALUES($1,'feishu.quote.sync','dead_letter',$2,'external_request_timeout',now())`,
    [uuid(950), { quoteId: uuid(10), outboxId: uuid(800) }])
    const blocker = await pool.connect()
    try {
      await blocker.query('BEGIN')
      await blocker.query('SELECT id FROM outbox_messages WHERE id=$1 FOR UPDATE', [uuid(800)])
      const pending = Promise.resolve(request(`/api/admin/jobs/${uuid(950)}/retry`))
      await waitForLock()
      if (change === 'scope') await blocker.query('UPDATE outbox_messages SET aggregate_id=$1 WHERE id=$2', [uuid(11), uuid(800)])
      else if (change === 'permission') await blocker.query('UPDATE role_assignments SET is_active=false WHERE user_id=$1', [uuid(2)])
      else await blocker.query('DELETE FROM auth_sessions')
      await blocker.query('COMMIT')
      const response = await pending
      assert.equal(response.statusCode, change === 'scope' ? 404 : change === 'permission' ? 403 : 401, response.body)
      assert.doesNotMatch(response.body, /recommendation/)
      for (const table of ['jobs', 'outbox_messages']) {
        assert.deepEqual((await pool.query(`SELECT status,last_error FROM ${table}`)).rows,
          [{ status: 'dead_letter', last_error: 'external_request_timeout' }])
      }
    } finally { await blocker.query('ROLLBACK'); blocker.release() }
  })
}

test('pure database health failures remain visible and can be retried without a business association', postgresOnly, async t => {
  const { pool, request } = await permissionLockFixture(t)
  await pool.query(`INSERT INTO jobs(id,job_type,status,payload,last_error,dead_lettered_at)
    VALUES($1,'ops.database.check','dead_letter','{}','external_request_timeout',now())`, [uuid(950)])
  const response = await request(`/api/admin/jobs/${uuid(950)}/retry`)
  assert.equal(response.statusCode, 200, response.body)
  assert.equal((await pool.query('SELECT status FROM jobs')).rows[0].status, 'pending')
})

for (const action of ['submit_review', 'approve', 'return', 'transfer', 'urgent', 'urgent_replay'] as const) {
  test(`quote ${action} rechecks a revoked real administrator after waiting for the quote lock`, postgresOnly, async t => {
    const { pool, request, waitForLock } = await permissionLockFixture(t)
    const role = action === 'submit_review' || action.startsWith('urgent') ? 'sales' : 'quoter'
    const policy = action === 'urgent_replay' ? 'urgent' : action
    await pool.query("INSERT INTO roles(id,code,name) VALUES($1,'quoter','报价员')", [uuid(4)])
    await pool.query("INSERT INTO users(id,feishu_union_id,name) VALUES($1,'on_target','目标报价员')", [uuid(5)])
    await pool.query('INSERT INTO role_assignments(user_id,role_id) VALUES($1,$2)', [uuid(5), uuid(4)])
    await pool.query(`INSERT INTO permission_policies(workspace,role_code,action_key,effect,is_published)
      VALUES('quotation',$1,'workspace.access','allow',true),('quotation',$1,$2,'allow',true)`, [role, `quote.${policy}`])
    await pool.query('UPDATE auth_sessions SET acting_as_role=$1', [role])
    await pool.query(`INSERT INTO quotes(id,owner_id,status,payload,urgent_at)
      VALUES($1,$2,$3,$4,$5)`, [uuid(10), uuid(2), action === 'submit_review' ? 'business_confirmation' : 'quote_review',
      { fields: { 业务员: [{ id: 'on_other_admin' }], 报价员: [{ id: 'on_other_admin' }] } },
      action === 'urgent_replay' ? new Date('2026-11-17T01:00:00Z') : null])
    const blocker = await pool.connect()
    try {
      await blocker.query('BEGIN')
      await blocker.query('SELECT id FROM quotes WHERE id=$1 FOR UPDATE', [uuid(10)])
      const pending = Promise.resolve(request(`/api/quotes/${uuid(10)}/actions`,
        { action: policy, reason: '办理原因', targetUnionId: 'on_target' }))
      await waitForLock()
      await blocker.query('UPDATE role_assignments SET is_active=false WHERE user_id=$1', [uuid(2)])
      await blocker.query('UPDATE auth_sessions SET acting_as_role=NULL')
      await blocker.query('COMMIT')
      const response = await pending
      assert.equal(response.statusCode, 403, response.body)
      const quote = (await pool.query('SELECT status,urgent_at,version FROM quotes WHERE id=$1', [uuid(10)])).rows[0]
      assert.equal(quote.status, action === 'submit_review' ? 'business_confirmation' : 'quote_review')
      assert.equal(quote.version, '1')
      assert.equal(quote.urgent_at?.toISOString() ?? null, action === 'urgent_replay' ? '2026-11-17T01:00:00.000Z' : null)
      for (const table of ['audit_logs', 'quote_save_records', 'quote_comments', 'quote_urgent_daily_usage', 'jobs', 'notifications', 'outbox_messages']) {
        assert.equal((await pool.query(`SELECT count(*) FROM ${table}`)).rows[0].count, '0', table)
      }
    } finally { await blocker.query('ROLLBACK'); blocker.release() }
  })
}

for (const change of ['session', 'expiry', 'action', 'owner', 'test', 'write_access'] as const) {
  test(`quote workflow rechecks current ${change} after waiting for the quote lock`, postgresOnly, async t => {
    const { pool, request, waitForLock } = await permissionLockFixture(t)
    const action = change === 'write_access' ? 'approve' : 'urgent'
    const role = action === 'approve' ? 'quoter' : 'sales'
    await pool.query('UPDATE roles SET code=$1 WHERE id=$2', [role, uuid(3)])
    await pool.query(`INSERT INTO permission_policies(workspace,role_code,action_key,effect,is_published)
      VALUES('quotation',$1,'workspace.access','allow',true),('quotation',$1,$2,'allow',true)`, [role, `quote.${action}`])
    await pool.query(`INSERT INTO quotes(id,owner_id,status,payload)
      VALUES($1,$2,'quote_review',$3)`, [uuid(10), uuid(2), { fields: { 业务员: [{ id: 'on_other_admin' }] } }])
    await pool.query('INSERT INTO quote_quoter_access(quote_id,quoter_union_id,can_write) VALUES($1,$2,true)', [uuid(10), 'on_other_admin'])
    const blocker = await pool.connect()
    try {
      await blocker.query('BEGIN')
      await blocker.query('SELECT id FROM quotes WHERE id=$1 FOR UPDATE', [uuid(10)])
      const pending = Promise.resolve(request(`/api/quotes/${uuid(10)}/actions`, { action }))
      await waitForLock()
      if (change === 'session') await blocker.query('DELETE FROM auth_sessions')
      else if (change === 'expiry') await blocker.query('UPDATE auth_sessions SET expires_at=clock_timestamp()')
      else if (change === 'action') await blocker.query("UPDATE permission_policies SET is_published=false WHERE action_key=$1", [`quote.${action}`])
      else if (change === 'owner') await blocker.query("UPDATE quotes SET owner_id=NULL,payload='{}' WHERE id=$1", [uuid(10)])
      else if (change === 'test') await blocker.query('UPDATE quotes SET payload=$1 WHERE id=$2', [marked, uuid(10)])
      else await blocker.query('UPDATE quote_quoter_access SET can_write=false')
      await blocker.query('COMMIT')
      const response = await pending
      assert.equal(response.statusCode, change === 'session' || change === 'expiry' ? 401 : change === 'owner' || change === 'test' ? 404 : 403, response.body)
      assert.equal((await pool.query('SELECT count(*) FROM audit_logs')).rows[0].count, '0')
      assert.equal((await pool.query('SELECT count(*) FROM quote_urgent_daily_usage')).rows[0].count, '0')
    } finally { await blocker.query('ROLLBACK'); blocker.release() }
  })
}
