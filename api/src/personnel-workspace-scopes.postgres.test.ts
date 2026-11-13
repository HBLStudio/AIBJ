import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { Client, Pool } from 'pg'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { loadConfig } from '../../shared/config.js'
import { getPolicyActionKeys, getPolicyRoles, hasPolicyAction } from './permission-policies.js'
import { assignPersonnelRole } from './personnel-role.js'
import { loadPersonnelWorkspaceScopes } from './personnel-workspace-scopes.js'
import { registerFeishuAuth } from './feishu-auth.js'
import { registerAdminPeopleRoutes } from './admin-people.js'
import { grantRequestedRole, type AccessRequestRow } from './access-request-store.js'
import { grantAccessRequestAndNotify } from './access-request-jobs.js'
import { applyAccessRequestDecision } from './access-requests.js'

test('scoped personnel migration, policy enforcement, saves and real auth agree in an isolated database',
  { skip: !process.env.TEST_DATABASE_URL }, async (t) => {
    assert.equal(process.env.AIBJ_TEST_MODE, '1')
    const url = new URL(process.env.TEST_DATABASE_URL!)
    assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && /test/i.test(url.pathname))
    const schema = 'personnel_scopes_' + randomUUID().replaceAll('-', '')
    const admin = new Client({ connectionString: url.href })
    await admin.connect()
    await admin.query(`CREATE SCHEMA ${schema}`)
    t.after(async () => { await admin.query(`DROP SCHEMA ${schema} CASCADE`); await admin.end() })
    url.searchParams.set('options', '-c search_path=' + schema + ',pg_catalog')
    const pool = new Pool({ connectionString: url.href, max: 4 })
    t.after(() => pool.end())
    const files = (await readdir('db/migrations')).filter((file) => file.endsWith('.sql')).sort()
    for (const file of files.filter((file) => file < '128_')) await pool.query(await readFile('db/migrations/' + file, 'utf8'))
    const people = Object.fromEntries(['admin', 'both', 'labor', 'production', 'partial', 'departed', 'departedActive', 'editor', 'pendingGrant', 'lateApproval', 'failedGrant'].map((name) => [name, randomUUID()]))
    for (const [name, id] of Object.entries(people)) {
      await pool.query('INSERT INTO users(id,feishu_union_id,name,is_active) VALUES($1,$2,$3,$4)',
        [id, 'scope-' + name, '范围测试' + name, !name.startsWith('departed')])
    }
    async function assign(name: string, code: string, active = true) {
      await pool.query('INSERT INTO role_assignments(user_id,role_id,is_active) SELECT $1,id,$3 FROM roles WHERE code=$2',
        [people[name], code, active])
    }
    await assign('admin', 'super_admin')
    await assign('both', 'labor_fee_reader')
    await assign('both', 'production_reader')
    await assign('both', 'sales')
    await assign('labor', 'labor_fee_reader')
    await assign('production', 'production_reader')
    await assign('partial', 'labor_fee_reader')
    await assign('partial', 'production_reader', false)
    await assign('partial', 'purchaser', false)
    await assign('departed', 'production_reader', false)
    await assign('departedActive', 'labor_fee_reader')
    await pool.query(await readFile('db/migrations/128_personnel_workspace_scopes.sql', 'utf8'))
    const session = (name: string, actingAsRole?: string) => ({
      userId: people[name]!, unionId: 'scope-' + name, actingAsRole,
    })

    await t.test('legacy readers retain only their original ranges and ordinary jobs', async () => {
      assert.deepEqual(await loadPersonnelWorkspaceScopes(pool, people.both!), { read: ['production', 'labor'], edit: [] })
      assert.deepEqual(await loadPersonnelWorkspaceScopes(pool, people.labor!), { read: ['labor'], edit: [] })
      assert.deepEqual(await loadPersonnelWorkspaceScopes(pool, people.production!), { read: ['production'], edit: [] })
      assert.deepEqual(await loadPersonnelWorkspaceScopes(pool, people.departed!), { read: ['production'], edit: [] })
      const assigned = await pool.query('SELECT r.code FROM role_assignments ra JOIN roles r ON r.id=ra.role_id WHERE user_id=$1 ORDER BY r.code', [people.both])
      assert.deepEqual(assigned.rows.map((row) => row.code), ['sales', 'workspace_reader'])
      assert.equal(Number((await pool.query("SELECT count(*) FROM audit_logs WHERE action='admin.user.workspace_scopes.migrate'")).rows[0].count), 6)
      assert.deepEqual([...await getPolicyRoles(pool, session('labor'), ['quotation'])], [])
      assert.deepEqual([...await getPolicyRoles(pool, session('labor'), ['labor'])], ['workspace_reader'])
      assert.deepEqual([...await getPolicyRoles(pool, session('departed'), ['production'])], [])
    })

    await t.test('departed people keep the old configuration without an active migrated assignment', async () => {
      assert.deepEqual(await loadPersonnelWorkspaceScopes(pool, people.departedActive!), { read: ['labor'], edit: [] })
      const role = await pool.query('SELECT is_active FROM role_assignments WHERE user_id=$1', [people.departedActive])
      assert.deepEqual(role.rows, [{ is_active: false }])
    })

    await t.test('merging an active and an inactive legacy role does not activate the inactive range', async () => {
      assert.deepEqual(await loadPersonnelWorkspaceScopes(pool, people.partial!), { read: ['labor'], edit: [] })
      assert.deepEqual([...await getPolicyRoles(pool, session('partial'), ['labor'])], ['workspace_reader'])
      assert.deepEqual([...await getPolicyRoles(pool, session('partial'), ['production'])], [])
    })

    await t.test('changing only workspace ranges preserves inactive ordinary assignments unchanged', async () => {
      const before = await pool.query('SELECT ra.id, r.code, ra.is_active FROM role_assignments ra JOIN roles r ON r.id=ra.role_id WHERE user_id=$1 ORDER BY r.code', [people.partial])
      await assignPersonnelRole(pool, {
        unionId: 'scope-partial', roleCodes: ['workspace_reader'], actorUserId: people.admin!,
        workspaceScopes: { read: ['labor', 'contract'], edit: [] },
      })
      const after = await pool.query('SELECT ra.id, r.code, ra.is_active FROM role_assignments ra JOIN roles r ON r.id=ra.role_id WHERE user_id=$1 ORDER BY r.code', [people.partial])
      assert.deepEqual(after.rows, before.rows)
    })

    await t.test('a new editor has no default scope and cannot inherit workflow policies', async () => {
      await assign('editor', 'workspace_editor')
      assert.deepEqual([...await getPolicyRoles(pool, session('editor'), ['quotation', 'production', 'labor', 'contract'])], [])
      await assignPersonnelRole(pool, {
        unionId: 'scope-editor', roleCodes: ['workspace_editor'], actorUserId: people.admin!,
        workspaceScopes: { read: [], edit: ['quotation', 'production', 'labor', 'contract'] },
      })
      for (const workspace of ['quotation', 'production', 'labor', 'contract']) {
        assert.deepEqual([...await getPolicyRoles(pool, session('editor'), [workspace])], ['workspace_editor'])
      }
      assert.equal(await hasPolicyAction(pool, session('editor'), 'quotation', 'quote.edit'), true)
      assert.equal(await hasPolicyAction(pool, session('editor'), 'labor', 'labor.save'), true)
      assert.equal(await hasPolicyAction(pool, session('editor'), 'contract', 'contract.save'), true)
      for (const [workspace, action] of [['quotation', 'quote.approve'], ['quotation', 'quote.submit_review'], ['production', 'production.void'], ['labor', 'labor.approve'], ['contract', 'contract.withdraw'], ['contract', 'contract.export']]) {
        assert.equal(await hasPolicyAction(pool, session('editor'), workspace!, action!), false, workspace + action)
      }
    })

    await t.test('scope cancellation, role deactivation and departure revoke existing sessions immediately', async () => {
      await assignPersonnelRole(pool, {
        unionId: 'scope-editor', roleCodes: ['workspace_editor'], actorUserId: people.admin!,
        workspaceScopes: { read: [], edit: ['contract'] },
      })
      assert.deepEqual([...await getPolicyActionKeys(pool, session('editor'), 'labor')], [])
      assert.deepEqual([...await getPolicyRoles(pool, session('editor'), ['contract'])], ['workspace_editor'])
      await pool.query("UPDATE role_assignments SET is_active=false WHERE user_id=$1", [people.editor])
      assert.deepEqual([...await getPolicyRoles(pool, session('editor'), ['contract'])], [])
      assert.deepEqual([...await getPolicyRoles(pool, session('editor', 'workspace_editor'), ['contract'])], [])
      await pool.query("UPDATE role_assignments SET is_active=true WHERE user_id=$1", [people.editor])
      await pool.query("UPDATE users SET is_active=false WHERE id=$1", [people.editor])
      assert.deepEqual([...await getPolicyRoles(pool, session('editor', 'workspace_editor'), ['contract'])], [])
      await pool.query("UPDATE users SET is_active=true WHERE id=$1", [people.editor])
      await assignPersonnelRole(pool, { unionId: 'scope-editor', roleCodes: [], actorUserId: people.admin! })
      assert.deepEqual(await loadPersonnelWorkspaceScopes(pool, people.editor!), { read: [], edit: [] })
    })

    await t.test('concurrent personnel saves preserve one complete role and range combination', async () => {
      const options = [
        { roleCodes: ['workspace_reader'], workspaceScopes: { read: ['quotation'] as const, edit: [] } },
        { roleCodes: ['workspace_editor'], workspaceScopes: { read: [], edit: ['production'] as const } },
      ].map((item) => ({
        ...item,
        workspaceScopes: { read: [...item.workspaceScopes.read], edit: [...item.workspaceScopes.edit] },
      }))
      await Promise.all(options.map((item) => assignPersonnelRole(pool, {
        unionId: 'scope-editor', actorUserId: people.admin!, ...item,
      })))
      const roles = await pool.query('SELECT r.code FROM role_assignments ra JOIN roles r ON r.id=ra.role_id WHERE user_id=$1 AND ra.is_active=true ORDER BY r.code', [people.editor])
      const actual = { roleCodes: roles.rows.map((row) => row.code), workspaceScopes: await loadPersonnelWorkspaceScopes(pool, people.editor!) }
      assert.ok(options.some((item) => JSON.stringify(item) === JSON.stringify(actual)), JSON.stringify(actual))
    })

    await t.test('simulated roles use their configured range and never the real administrator range', async () => {
      assert.deepEqual([...await getPolicyRoles(pool, session('admin', 'workspace_reader'), ['production'])], [])
      await assignPersonnelRole(pool, {
        unionId: 'scope-admin', roleCodes: ['super_admin', 'workspace_reader'], actorUserId: people.admin!,
        workspaceScopes: { read: ['production'], edit: [] },
      })
      assert.deepEqual([...await getPolicyRoles(pool, session('admin', 'workspace_reader'), ['production'])], ['workspace_reader'])
      assert.deepEqual([...await getPolicyRoles(pool, session('admin', 'workspace_reader'), ['labor'])], [])
      assert.equal(await hasPolicyAction(pool, session('admin', 'workspace_reader'), 'production', 'production.void'), false)
    })

    await t.test('failed scope audits roll back both the role and the configured ranges', async () => {
      const before = await loadPersonnelWorkspaceScopes(pool, people.labor!)
      const brokenPool = {
        connect: async () => {
          const client = await pool.connect()
          return {
            query: (sql: string, values?: unknown[]) => sql.includes('INSERT INTO audit_logs')
              ? Promise.reject(new Error('isolated audit failure')) : client.query(sql, values),
            release: () => client.release(),
          }
        },
      } as unknown as Pool
      await assert.rejects(assignPersonnelRole(brokenPool, {
        unionId: 'scope-labor', roleCodes: ['workspace_editor'], actorUserId: people.admin!,
        workspaceScopes: { read: [], edit: ['contract'] },
      }), /admin_role_save_failed/)
      assert.deepEqual(await loadPersonnelWorkspaceScopes(pool, people.labor!), before)
      assert.deepEqual([...await getPolicyRoles(pool, session('labor'), ['labor'])], ['workspace_reader'])
    })

    async function approvedLegacyRequest(name: string) {
      const result = await pool.query<AccessRequestRow>(
        `INSERT INTO access_requests(id,applicant_union_id,applicant_name,role_code,role_name,status,reviewed_at,grant_status)
         VALUES($1,$2,$3,'production_reader','生产数据只读','approved',now(),'pending') RETURNING *`,
        [randomUUID(), 'scope-' + name, '测试申请' + name],
      )
      return result.rows[0]!
    }

    await t.test('an old queued grant cannot restore a range after a newer personnel decision', async () => {
      const request = await approvedLegacyRequest('pendingGrant')
      await assignPersonnelRole(pool, {
        unionId: 'scope-pendingGrant', roleCodes: ['workspace_reader'], actorUserId: people.admin!,
        workspaceScopes: { read: [], edit: [] },
      })
      await grantRequestedRole(pool, request)
      assert.deepEqual(await loadPersonnelWorkspaceScopes(pool, people.pendingGrant!), { read: [], edit: [] })
      assert.deepEqual([...await getPolicyRoles(pool, session('pendingGrant'), ['production'])], [])
    })

    await t.test('a legacy grant waiting for a personnel save cannot restore the removed role', { timeout: 15_000 }, async subtest => {
      let onLocked = () => {}, resume = () => {}, onGrantAttempt = () => {}
      const locked = new Promise<void>(resolve => { onLocked = resolve })
      const barrier = new Promise<void>(resolve => { resume = resolve })
      const attempted = new Promise<void>(resolve => { onGrantAttempt = resolve })
      subtest.after(resume)
      const savePool = {
        connect: async () => {
          const client = await pool.connect()
          return { release: () => client.release(), query: async (sql: string, values?: unknown[]) => {
            const result = await client.query(sql, values)
            if (sql.includes('FROM users WHERE feishu_union_id') && sql.includes('FOR UPDATE')) {
              onLocked(); await barrier
            }
            return result
          } }
        },
      } as unknown as Pool
      const grantPool = {
        connect: async () => {
          const client = await pool.connect()
          return { release: () => client.release(), query: (sql: string, values?: unknown[]) => {
            if (sql.includes('FROM users u') && sql.includes('FOR UPDATE')) onGrantAttempt()
            return client.query(sql, values)
          } }
        },
      } as unknown as Pool
      const save = assignPersonnelRole(savePool, { unionId: 'scope-pendingGrant', roleCodes: [], actorUserId: people.admin! })
      await locked
      // Approval occurs after the personnel transaction began but before its
      // later revocation is recorded and committed.
      const request = await approvedLegacyRequest('pendingGrant')
      const grant = grantRequestedRole(grantPool, request)
      await attempted
      resume()
      await save
      assert.equal(await grant, false)
      assert.deepEqual([...await getPolicyRoles(pool, session('pendingGrant'), ['production'])], [])
    })

    await t.test('failed old grants roll back role activation and cannot expose another saved range', async () => {
      await assign('failedGrant', 'workspace_reader', false)
      await pool.query("INSERT INTO personnel_workspace_scopes VALUES($1,'workspace_reader','labor')", [people.failedGrant])
      const request = await approvedLegacyRequest('failedGrant')
      const run = (client: Pick<Pool, 'query'>) => (sql: string, values?: unknown[]) =>
        sql.includes('INSERT INTO personnel_workspace_scopes')
          ? Promise.reject(new Error('isolated scope failure')) : client.query(sql, values)
      const brokenPool = {
        query: run(pool),
        connect: async () => {
          const client = await pool.connect()
          return { query: run(client), release: () => client.release() }
        },
      } as unknown as Pool
      await assert.rejects(grantRequestedRole(brokenPool, request), /isolated scope failure/)
      const role = await pool.query('SELECT is_active FROM role_assignments WHERE user_id=$1', [people.failedGrant])
      assert.deepEqual(role.rows, [{ is_active: false }])
      assert.deepEqual(await loadPersonnelWorkspaceScopes(pool, people.failedGrant!), { read: ['labor'], edit: [] })
      assert.deepEqual([...await getPolicyRoles(pool, session('failedGrant'), ['labor'])], [])
      assert.equal(await grantRequestedRole(pool, request), true)
      assert.deepEqual(await loadPersonnelWorkspaceScopes(pool, people.failedGrant!), { read: ['production'], edit: [] })
      const granted = await pool.query('SELECT grant_status FROM access_requests WHERE id=$1', [request.id])
      assert.deepEqual(granted.rows, [{ grant_status: 'succeeded' }])
      assert.equal(await grantRequestedRole(pool, request), true)
      const audits = await pool.query("SELECT count(*)::int AS total FROM audit_logs WHERE action='access_request.scope.grant' AND entity_id=$1", [people.failedGrant])
      assert.equal(audits.rows[0].total, 1)
    })

    await t.test('an approval made after a personnel decision uses its actual decision time', { timeout: 15_000 }, async subtest => {
      const requestId = randomUUID()
      await pool.query(
        `INSERT INTO access_requests(id,applicant_union_id,applicant_name,role_code,role_name,status)
         VALUES($1,'scope-lateApproval','晚批准测试','production_reader','生产数据只读','pending')`, [requestId],
      )
      let started = () => {}, resume = () => {}
      const begun = new Promise<void>(resolve => { started = resolve })
      const barrier = new Promise<void>(resolve => { resume = resolve })
      subtest.after(resume)
      const reviewPool = {
        connect: async () => {
          const client = await pool.connect()
          return { release: () => client.release(), query: async (sql: string, values?: unknown[]) => {
            const result = await client.query(sql, values)
            if (sql === 'BEGIN') { started(); await barrier }
            return result
          } }
        },
      } as unknown as Pool
      const approval = applyAccessRequestDecision(reviewPool, {
        requestId, decision: 'approve', operatorUnionId: 'scope-admin', operatorName: '管理员测试',
      })
      await begun
      await assignPersonnelRole(pool, {
        unionId: 'scope-lateApproval', roleCodes: ['workspace_reader'], actorUserId: people.admin!,
        workspaceScopes: { read: [], edit: [] },
      })
      resume()
      const approved = await approval
      assert.ok(approved)
      assert.equal(await grantRequestedRole(pool, approved), true)
      assert.deepEqual(await loadPersonnelWorkspaceScopes(pool, people.lateApproval!), { read: ['production'], edit: [] })
    })

    await t.test('a successful legacy grant never sends a stale opening notice after later revocation', async subtest => {
      const request = (await pool.query<AccessRequestRow>(
        "SELECT * FROM access_requests WHERE applicant_union_id='scope-failedGrant' ORDER BY created_at DESC LIMIT 1",
      )).rows[0]!
      await assignPersonnelRole(pool, {
        unionId: 'scope-failedGrant', roleCodes: ['workspace_reader'], actorUserId: people.admin!,
        workspaceScopes: { read: [], edit: [] },
      })
      let sent = 0
      subtest.mock.method(globalThis, 'fetch', async () => { sent++; throw new Error('unexpected external notice') })
      assert.equal(await grantRequestedRole(pool, request), false)
      await grantAccessRequestAndNotify(pool, loadConfig({ NODE_ENV: 'test' }), request.id)
      assert.equal(sent, 0)
      assert.equal((await pool.query('SELECT grant_status FROM access_requests WHERE id=$1', [request.id])).rows[0].grant_status, 'succeeded')
      assert.deepEqual(await loadPersonnelWorkspaceScopes(pool, people.failedGrant!), { read: [], edit: [] })
    })

    await t.test('real login and personnel responses expose exactly the saved scopes', async () => {
      await pool.query(`INSERT INTO auth_sessions(id,union_id,name,expires_at) VALUES
        ('scope-admin-session','scope-admin','管理测试',now()+interval '1 hour'),
        ('scope-reader-session','scope-labor','阅读测试',now()+interval '1 hour')`)
      const app = Fastify()
      await app.register(cookie)
      const config = loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'scope_test' })
      await registerFeishuAuth(app, config, pool)
      await registerAdminPeopleRoutes(app, config, pool)
      t.after(() => app.close())
      const response = await app.inject({ method: 'GET', url: '/api/auth/me', cookies: { scope_test: 'scope-reader-session' } })
      assert.equal(response.statusCode, 200, response.body)
      assert.deepEqual(response.json().user.workspaceScopes, { read: ['labor'], edit: [] })
      assert.deepEqual(response.json().user.permissions.filter((item: { actionKey: string }) => item.actionKey === 'workspace.access')
        .map((item: { workspace: string }) => item.workspace), ['labor'])
      const users = await app.inject({ method: 'GET', url: '/api/admin/users?q=' + encodeURIComponent('范围测试labor'), cookies: { scope_test: 'scope-admin-session' } })
      assert.equal(users.statusCode, 200, users.body)
      assert.deepEqual(users.json().users[0].workspaceScopes, { read: ['labor'], edit: [] })
      const partial = await app.inject({ method: 'GET', url: '/api/admin/users?q=' + encodeURIComponent('范围测试partial'), cookies: { scope_test: 'scope-admin-session' } })
      assert.equal(partial.statusCode, 200, partial.body)
      assert.deepEqual(partial.json().users[0].roles.map((item: { code: string }) => item.code), ['workspace_reader'])
      await pool.query("UPDATE auth_sessions SET acting_as_role='workspace_reader' WHERE id='scope-admin-session'")
      await pool.query("UPDATE role_assignments SET is_active=false WHERE user_id=$1 AND role_id=(SELECT id FROM roles WHERE code='workspace_reader')", [people.admin])
      const revoked = await app.inject({ method: 'GET', url: '/api/auth/me', cookies: { scope_test: 'scope-admin-session' } })
      assert.equal(revoked.statusCode, 200, revoked.body)
      assert.deepEqual(revoked.json().user.permissions.filter((item: { actionKey: string }) => item.actionKey === 'workspace.access'), [])
      await pool.query("UPDATE auth_sessions SET acting_as_role=NULL WHERE id='scope-admin-session'")
      const forbidden = await app.inject({
        method: 'PUT', url: '/api/admin/users/scope-labor/role', cookies: { scope_test: 'scope-reader-session' },
        payload: { roleCodes: ['workspace_editor'], workspaceScopes: { read: [], edit: ['quotation'] } },
      })
      assert.equal(forbidden.statusCode, 403)
      const invalid = await app.inject({
        method: 'PUT', url: '/api/admin/users/scope-editor/role', cookies: { scope_test: 'scope-admin-session' },
        payload: { roleCodes: ['workspace_editor'], workspaceScopes: { read: [], edit: ['operations'] } },
      })
      assert.equal(invalid.statusCode, 400)
      const saved = await app.inject({
        method: 'PUT', url: '/api/admin/users/scope-editor/role', cookies: { scope_test: 'scope-admin-session' },
        payload: { roleCodes: ['workspace_reader', 'workspace_editor'], workspaceScopes: { read: ['labor'], edit: ['contract'] } },
      })
      assert.equal(saved.statusCode, 200, saved.body)
      assert.deepEqual(saved.json().user.workspaceScopes, { read: ['labor'], edit: ['contract'] })
      assert.deepEqual(await loadPersonnelWorkspaceScopes(pool, people.editor!), saved.json().user.workspaceScopes)
      const cleared = await app.inject({
        method: 'PUT', url: '/api/admin/users/scope-editor/role', cookies: { scope_test: 'scope-admin-session' },
        payload: { roleCodes: ['workspace_reader', 'workspace_editor'], workspaceScopes: { read: [], edit: [] } },
      })
      assert.equal(cleared.statusCode, 200, cleared.body)
      assert.deepEqual([...await getPolicyRoles(pool, session('editor'), ['quotation', 'production', 'labor', 'contract'])], [])
    })
  })
