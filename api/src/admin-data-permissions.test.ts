import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { loadConfig } from '../../shared/config.js'
import { registerAdminPeopleRoutes } from './admin-people.js'

test('user previews derive data navigation from active table grants instead of role policies', async (t) => {
  const cases = [
    { name: 'direct editor with only a labor reader role', dataCanRead: true, active: true, roleData: false },
    { name: 'direct reader without a personnel role', dataCanRead: true, active: true, roleData: false },
    { name: 'fixed permission manager', dataCanRead: true, active: true, roleData: false },
    { name: 'role policy without a table grant', dataCanRead: false, active: true, roleData: true },
    { name: 'departed person with retained grants', dataCanRead: false, active: false, roleData: true },
  ]
  for (const scenario of cases) {
    await t.test(scenario.name, async () => {
      const pool = { query: async (sql: string) => {
        if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'admin', name: 'Admin', user_id: 'admin-id' }] }
        if (sql.includes('SELECT DISTINCT r.code') && sql.includes('JOIN permission_policies p')) return { rows: [{ code: 'super_admin' }] }
        if (sql.includes('count(*)::text AS total')) return { rows: [{ total: '1' }] }
        if (sql.includes("r.code IN ('quoter', 'super_admin')")) return { rows: [] }
        if (sql.includes('LEFT JOIN role_assignments')) return { rows: [{
          union_id: 'target', name: 'Target', avatar_url: null, is_active: scenario.active,
          default_quoter_union_id: null, gray_enabled: false,
          role_code: scenario.name.includes('without a personnel role') ? null : 'labor_fee_reader',
          role_name: scenario.name.includes('without a personnel role') ? null : '确认工费只读',
          workspace: scenario.roleData ? 'data' : 'labor', action_key: 'workspace.access',
          field_key: null, effect: 'allow', data_can_read: scenario.dataCanRead,
        }] }
        throw new Error(`Unexpected query: ${sql}`)
      } } as never
      const app = Fastify()
      await app.register(cookie)
      await registerAdminPeopleRoutes(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' }), pool)
      try {
        const response = await app.inject({ method: 'GET', url: '/api/admin/users', cookies: { test_session: 'session' } })
        assert.equal(response.statusCode, 200)
        const user = response.json().users[0]
        const dataPermissions = user.permissions.filter((item: { workspace: string; actionKey: string }) => item.workspace === 'data' && item.actionKey === 'workspace.access')
        assert.deepEqual(dataPermissions, scenario.dataCanRead
          ? [{ workspace: 'data', actionKey: 'workspace.access', fieldKey: null, effect: 'allow' }]
          : [])
      } finally {
        await app.close()
      }
    })
  }
})
