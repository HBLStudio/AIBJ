import assert from 'node:assert/strict'
import test from 'node:test'
import { assignPersonnelRole, PersonnelRoleError, setPersonnelDefaultQuoter, setPersonnelEmployment, uniquePeopleByUnionId } from './personnel-role.js'

test('uniquePeopleByUnionId keeps one row per person', () => {
  assert.deepEqual(uniquePeopleByUnionId([
    { union_id: 'on_huang', name: '黄彬琳', avatar_url: '/a.png' },
    { union_id: 'on_huang', name: '黄彬琳', avatar_url: '/a.png' },
    { union_id: 'on_ling', name: '黄晓玲', avatar_url: null },
  ]), [
    { unionId: 'on_huang', name: '黄彬琳', avatarUrl: '/a.png' },
    { unionId: 'on_ling', name: '黄晓玲', avatarUrl: null },
  ])
})

function mockPool(queryImpl: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[]; rowCount?: number }>) {
  const query = async (sql: string, params?: unknown[]) => queryImpl(sql, params)
  return {
    query,
    connect: async () => ({
      query,
      release: () => undefined,
    }),
  }
}

function rejectFeishu() {
  const originalFetch = globalThis.fetch
  let calls = 0
  globalThis.fetch = (async () => {
    calls += 1
    throw new Error('Feishu must not be called for personnel configuration')
  }) as typeof fetch
  return {
    get calls() {
      return calls
    },
    restore() {
      globalThis.fetch = originalFetch
    },
  }
}

test('assignPersonnelRole replaces local assignments without writing Feishu', async () => {
  const queries: string[] = []
  const feishu = rejectFeishu()
  const pool = mockPool(async (sql) => {
    queries.push(sql)
    if (sql.includes('FROM users WHERE feishu_union_id')) return { rows: [{ id: 'user-1', name: '业务员甲', is_active: true }] }
    if (sql.includes('ra.user_id = $1')) return { rows: [{ code: 'sales', name: '业务员' }] }
    if (sql.includes('count(*)::text AS total')) return { rows: [{ total: '2' }] }
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] }
    if (sql.includes('DELETE FROM role_assignments')) return { rows: [] }
    if (sql.includes('SELECT id, code, name FROM roles')) return { rows: [{ id: 'role-quoter', code: 'quoter', name: '报价员' }] }
    if (sql.includes('INSERT INTO role_assignments')) return { rows: [] }
    if (sql.includes('UPDATE auth_sessions SET acting_as_role = NULL')) return { rows: [], rowCount: 1 }
    if (sql.includes('INSERT INTO audit_logs')) return { rows: [] }
    throw new Error(`Unexpected query: ${sql}`)
  })
  try {
    const result = await assignPersonnelRole(pool as never, {
      unionId: 'on_sales',
      roleCodes: ['quoter'],
      actorUserId: 'admin-id',
    })
    assert.deepEqual(result.roles, [{ code: 'quoter', name: '报价员' }])
  } finally {
    feishu.restore()
  }
  assert.equal(feishu.calls, 0)
  assert.equal(queries.some((sql) => sql.includes('DELETE FROM role_assignments')), true)
  assert.equal(queries.some((sql) => sql.includes('INSERT INTO role_assignments')), true)
  assert.equal(queries.some((sql) => sql.includes('UPDATE auth_sessions SET acting_as_role = NULL')), true)
  assert.equal(queries.some((sql) => sql.includes('INSERT INTO audit_logs')), true)
})

test('assignPersonnelRole writes multiple local roles and keeps the last super admin extra roles', async () => {
  const queries: string[] = []
  const pool = mockPool(async (sql) => {
    queries.push(sql)
    if (sql.includes('FROM users WHERE feishu_union_id')) return { rows: [{ id: 'user-1', name: '业务员甲', is_active: true }] }
    if (sql.includes('ra.user_id = $1')) return { rows: [{ code: 'sales', name: '业务员' }] }
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] }
    if (sql.includes('DELETE FROM role_assignments')) return { rows: [] }
    if (sql.includes('SELECT id, code, name FROM roles')) {
      return { rows: [
        { id: 'role-quoter', code: 'quoter', name: '报价员' },
        { id: 'role-sales', code: 'sales', name: '业务员' },
      ] }
    }
    if (sql.includes('INSERT INTO role_assignments')) return { rows: [] }
    if (sql.includes('UPDATE auth_sessions SET acting_as_role = NULL')) return { rows: [], rowCount: 1 }
    if (sql.includes('INSERT INTO audit_logs')) return { rows: [] }
    throw new Error(`Unexpected query: ${sql}`)
  })
  const result = await assignPersonnelRole(pool as never, {
    unionId: 'on_sales',
    roleCodes: ['sales', 'quoter'],
    actorUserId: 'admin-id',
  })
  assert.deepEqual(result.roles, [
    { code: 'quoter', name: '报价员' },
    { code: 'sales', name: '业务员' },
  ])
  assert.equal(queries.filter((sql) => sql.includes('INSERT INTO role_assignments')).length, 2)

  const lastAdmin = mockPool(async (sql) => {
    if (sql.includes('FROM users WHERE feishu_union_id')) return { rows: [{ id: 'admin-id', name: '管理员', is_active: true }] }
    if (sql.includes('ra.user_id = $1')) return { rows: [{ code: 'super_admin', name: '超级管理员' }] }
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] }
    if (sql.includes('DELETE FROM role_assignments')) return { rows: [] }
    if (sql.includes('SELECT id, code, name FROM roles')) {
      return { rows: [
        { id: 'role-admin', code: 'super_admin', name: '超级管理员' },
        { id: 'role-sales', code: 'sales', name: '业务员' },
      ] }
    }
    if (sql.includes('INSERT INTO role_assignments')) return { rows: [] }
    if (sql.includes('INSERT INTO audit_logs')) return { rows: [] }
    throw new Error(`Unexpected query: ${sql}`)
  })
  const added = await assignPersonnelRole(lastAdmin as never, {
    unionId: 'on_admin',
    roleCodes: ['super_admin', 'sales'],
    actorUserId: 'admin-id',
  })
  assert.deepEqual(added.roles.map((role) => role.code), ['super_admin', 'sales'])
})

test('assignPersonnelRole rejects invalid roles and the last super admin', async () => {
  await assert.rejects(
    () => assignPersonnelRole(mockPool(async () => ({ rows: [] })) as never, {
      unionId: 'on_sales',
      roleCodes: ['unknown'],
      actorUserId: 'admin-id',
    }),
    (error: unknown) => error instanceof PersonnelRoleError && error.code === 'admin_role_invalid',
  )

  const pool = mockPool(async (sql) => {
    if (sql.includes('FROM users WHERE feishu_union_id')) return { rows: [{ id: 'admin-id', name: '管理员', is_active: true }] }
    if (sql.includes('ra.user_id = $1')) return { rows: [{ code: 'super_admin', name: '超级管理员' }] }
    if (sql.includes('count(*)::text AS total')) return { rows: [{ total: '1' }] }
    if (sql === 'BEGIN' || sql === 'ROLLBACK') return { rows: [] }
    throw new Error(`Unexpected query: ${sql}`)
  })
  await assert.rejects(
    () => assignPersonnelRole(pool as never, {
      unionId: 'on_admin',
      roleCodes: ['sales'],
      actorUserId: 'admin-id',
    }),
    (error: unknown) => error instanceof PersonnelRoleError && error.code === 'last_super_admin',
  )
})

test('personnel scope changes save even when the selected role does not change', async () => {
  const scopes: Array<{ role_code: string; workspace: string }> = [{ role_code: 'workspace_reader', workspace: 'production' }]
  const queries: string[] = []
  const pool = mockPool(async (sql, params) => {
    queries.push(sql)
    if (sql.includes('FROM users WHERE feishu_union_id')) return { rows: [{ id: 'reader-id', name: '阅读人员', is_active: true }] }
    if (sql.includes('FROM role_assignments ra')) return { rows: [{ code: 'workspace_reader', name: '仅阅读' }] }
    if (sql.startsWith('SELECT role_code, workspace FROM personnel_workspace_scopes')) return { rows: [...scopes] }
    if (sql.startsWith('DELETE FROM personnel_workspace_scopes')) { scopes.length = 0; return { rows: [] } }
    if (sql.startsWith('INSERT INTO personnel_workspace_scopes')) {
      scopes.push({ role_code: String(params?.[1]), workspace: String(params?.[2]) }); return { rows: [] }
    }
    if (sql.includes('SELECT id, code, name FROM roles')) return { rows: [{ id: 'reader-role', code: 'workspace_reader', name: '仅阅读' }] }
    return { rows: [] }
  })
  const saved = await assignPersonnelRole(pool as never, {
    unionId: 'on_reader', roleCodes: ['workspace_reader'], actorUserId: 'admin',
    workspaceScopes: { read: ['labor', 'contract'], edit: [] },
  } as Parameters<typeof assignPersonnelRole>[1])
  assert.deepEqual(scopes, [
    { role_code: 'workspace_reader', workspace: 'labor' },
    { role_code: 'workspace_reader', workspace: 'contract' },
  ])
  assert.deepEqual((saved as { workspaceScopes?: unknown }).workspaceScopes, { read: ['labor', 'contract'], edit: [] })
  assert.ok(queries.indexOf('BEGIN') < queries.findIndex((sql) => sql.startsWith('DELETE FROM personnel_workspace_scopes')))
  assert.ok(queries.includes('COMMIT'))
  assert.ok(queries.some((sql) => sql.includes('INSERT INTO audit_logs')))
  assert.equal(queries.some((sql) => sql.includes('DELETE FROM role_assignments')), false)
})

test('setPersonnelEmployment deactivates local user and sessions without writing Feishu', async () => {
  const queries: string[] = []
  const feishu = rejectFeishu()
  const pool = mockPool(async (sql) => {
    queries.push(sql)
    if (sql.includes('FROM users WHERE feishu_union_id')) return { rows: [{ id: 'user-1', name: '业务员甲', is_active: true }] }
    if (sql.includes('ra.user_id = $1')) return { rows: [{ code: 'sales', name: '业务员' }] }
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] }
    if (sql.includes('UPDATE users SET is_active')) return { rows: [] }
    if (sql.includes('UPDATE role_assignments SET is_active')) return { rows: [] }
    if (sql.includes('DELETE FROM auth_sessions')) return { rows: [] }
    if (sql.includes('INSERT INTO audit_logs')) return { rows: [] }
    throw new Error(`Unexpected query: ${sql}`)
  })
  try {
    const result = await setPersonnelEmployment(pool as never, {
      unionId: 'on_sales',
      isActive: false,
      actorUserId: 'admin-id',
    })
    assert.equal(result.isActive, false)
  } finally {
    feishu.restore()
  }
  assert.equal(feishu.calls, 0)
  assert.equal(queries.some((sql) => sql.includes('UPDATE users SET is_active')), true)
  assert.equal(queries.some((sql) => sql.includes('DELETE FROM auth_sessions')), true)
  assert.equal(queries.some((sql) => sql.includes('admin.user.employment') && sql.includes('$1::uuid')), true)
})

test('setPersonnelEmployment rejects the last super admin', async () => {
  const lastAdmin = mockPool(async (sql) => {
    if (sql.includes('FROM users WHERE feishu_union_id')) return { rows: [{ id: 'admin-id', name: '管理员', is_active: true }] }
    if (sql.includes('ra.user_id = $1')) return { rows: [{ code: 'super_admin', name: '超级管理员' }] }
    if (sql.includes('count(*)::text AS total')) return { rows: [{ total: '1' }] }
    throw new Error(`Unexpected query: ${sql}`)
  })
  await assert.rejects(
    () => setPersonnelEmployment(lastAdmin as never, {
      unionId: 'on_admin',
      isActive: false,
      actorUserId: 'admin-id',
    }),
    (error: unknown) => error instanceof PersonnelRoleError && error.code === 'last_super_admin',
  )
})

test('setPersonnelDefaultQuoter writes local mapping without writing Feishu', async () => {
  const queries: string[] = []
  const feishu = rejectFeishu()
  const pool = mockPool(async (sql) => {
    queries.push(sql)
    if (sql.includes('FROM users WHERE feishu_union_id')) return { rows: [{ id: 'user-1', name: '业务员甲', is_active: true, default_quoter_union_id: null }] }
    if (sql.includes("r.code IN ('quoter', 'super_admin')")) return { rows: [{ union_id: 'on_quoter', name: '报价员乙' }] }
    if (sql.includes('ra.user_id = $1')) return { rows: [{ code: 'sales', name: '业务员' }] }
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] }
    if (sql.includes('UPDATE users SET default_quoter_union_id')) return { rows: [] }
    if (sql.includes('INSERT INTO audit_logs')) return { rows: [] }
    throw new Error(`Unexpected query: ${sql}`)
  })
  try {
    const result = await setPersonnelDefaultQuoter(pool as never, {
      unionId: 'on_sales',
      defaultQuoterUnionId: 'on_quoter',
      actorUserId: 'admin-id',
    })
    assert.deepEqual(result.defaultQuoter, { unionId: 'on_quoter', name: '报价员乙', avatarUrl: null })
  } finally {
    feishu.restore()
  }
  assert.equal(feishu.calls, 0)
  assert.equal(queries.some((sql) => sql.includes('UPDATE users SET default_quoter_union_id')), true)
  assert.equal(queries.some((sql) => sql.includes('admin.user.default_quoter')), true)
})

test('setPersonnelDefaultQuoter allows a dual-role salesperson to choose themselves', async () => {
  const pool = mockPool(async (sql) => {
    if (sql.includes('FROM users WHERE feishu_union_id')) return { rows: [{ id: 'user-1', name: '业务员甲', is_active: true, default_quoter_union_id: null }] }
    if (sql.includes("r.code IN ('quoter', 'super_admin')")) return { rows: [{ union_id: 'on_sales', name: '业务员甲', avatar_url: null }] }
    if (sql.includes('ra.user_id = $1')) return { rows: [{ code: 'sales', name: '业务员' }, { code: 'quoter', name: '报价员' }] }
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] }
    if (sql.includes('UPDATE users SET default_quoter_union_id')) return { rows: [] }
    if (sql.includes('INSERT INTO audit_logs')) return { rows: [] }
    throw new Error(`Unexpected query: ${sql}`)
  })
  const result = await setPersonnelDefaultQuoter(pool as never, {
    unionId: 'on_sales',
    defaultQuoterUnionId: 'on_sales',
    actorUserId: 'admin-id',
  })
  assert.deepEqual(result.defaultQuoter, { unionId: 'on_sales', name: '业务员甲', avatarUrl: null })
})

test('setPersonnelDefaultQuoter rejects invalid quoters', async () => {
  const invalid = mockPool(async (sql) => {
    if (sql.includes('FROM users WHERE feishu_union_id')) return { rows: [{ id: 'user-1', name: '业务员甲', is_active: true, default_quoter_union_id: null }] }
    if (sql.includes("r.code IN ('quoter', 'super_admin')")) return { rows: [] }
    throw new Error(`Unexpected query: ${sql}`)
  })
  await assert.rejects(
    () => setPersonnelDefaultQuoter(invalid as never, {
      unionId: 'on_sales',
      defaultQuoterUnionId: 'on_other',
      actorUserId: 'admin-id',
    }),
    (error: unknown) => error instanceof PersonnelRoleError && error.code === 'admin_default_quoter_invalid',
  )
})
