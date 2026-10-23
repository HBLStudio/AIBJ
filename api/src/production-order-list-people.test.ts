import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import { buildApp } from './app.js'

async function fixture(roles: string[], actingAsRole: string | null = null) {
  const queries: string[] = []
  const pool = {
    query: async (sql: string) => {
      queries.push(sql)
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_user', name: '测试用户', user_id: 'user-id', acting_as_role: actingAsRole }] }
      if (sql.includes('FROM role_assignments')) return { rows: roles.map((code) => ({ code })) }
      if (sql.includes('SELECT p.role_code')) return { rows: actingAsRole ? [{ role_code: actingAsRole }] : [] }
      if (sql.includes('SELECT po.id, po.feishu_record_id')) return { rows: [{
        id: 'order-1', create_method: 'manual', order_type: '样品', workflow_status: '待确认供应商',
        quoter_union_id: 'on_quoter', quoter_name: '报价甲',
        purchaser_union_id: 'on_purchaser', purchaser_name: '采购甲', supplier: '供应商甲',
      }, { id: 'order-empty', create_method: 'manual', order_type: '样品', workflow_status: '待指派跟单员' }] }
      if (sql.includes('SELECT COUNT(*)')) return { rows: [{ count: '2' }] }
      if (sql.includes("BTRIM(po.payload->>'supplier')") && sql.includes('SELECT DISTINCT')) return { rows: [{ value: '供应商甲' }] }
      return { rows: [] }
    },
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const get = (query = '') => app.inject({ method: 'GET', url: '/api/production-workspace' + query, headers: { cookie: 'test_session=session-test' } })
  return { app, get, queries }
}

for (const role of ['super_admin', 'order_follower']) {
  test('production list returns people and supplier for ' + role, async () => {
    const { app, get, queries } = await fixture([role])
    try {
      const response = await get()
      assert.equal(response.statusCode, 200, response.body)
      const body = response.json()
      assert.deepEqual(body.records[0].quoter, { unionId: 'on_quoter', name: '报价甲' })
      assert.deepEqual(body.records[0].purchaser, { unionId: 'on_purchaser', name: '采购甲' })
      assert.equal(body.records[0].supplier, '供应商甲')
      assert.equal(body.records[1].quoter, null)
      assert.equal(body.records[1].purchaser, null)
      assert.equal(body.records[1].supplier, null)
      assert.equal(body.permissions.canSeeSupplier, true)
      for (const field of ['quoter', 'purchaser', 'supplier']) assert.ok(body.columnFilterFields.some((item: { field: string }) => item.field === field))
      const listSql = queries.find((sql) => sql.includes('SELECT po.id, po.feishu_record_id'))!
      assert.match(listSql, /LEFT JOIN users quoter/)
      assert.match(listSql, /LEFT JOIN users purchaser/)
      assert.ok(listSql.includes("CASE WHEN current_pq.id IS NULL THEN NULLIF(BTRIM(po.payload->>'quoterUnionId'), '') ELSE current_pq.effective_quoter_union_id END"))
      assert.ok(listSql.includes("CASE WHEN current_pq.id IS NULL THEN NULLIF(BTRIM(po.payload->>'purchaserUnionId'), '') ELSE current_pq.purchaser_union_id END"))
    } finally { await app.close() }
  })
}

for (const roles of [['sales'], ['sales', 'order_follower'], ['super_admin']]) {
  const actingAsRole = roles[0] === 'super_admin' ? 'sales' : null
  test('production supplier stays hidden for ' + roles.join('+') + (actingAsRole ? ' preview sales' : ''), async () => {
    const { app, get, queries } = await fixture(roles, actingAsRole)
    try {
      const response = await get()
      assert.equal(response.statusCode, 200, response.body)
      const body = response.json()
      assert.equal(body.permissions.canSeeSupplier, false)
      assert.equal(Object.hasOwn(body.records[0], 'supplier'), false)
      assert.equal(body.records[0].quoter.name, '报价甲')
      assert.equal(body.records[0].purchaser.name, '采购甲')
      assert.equal(body.columnFilterFields.some((item: { field: string }) => item.field === 'supplier'), false)
      assert.doesNotMatch(response.body, /供应商甲/)
      assert.ok(!queries.some((sql) => sql.includes('SELECT DISTINCT') && sql.includes("BTRIM(po.payload->>'supplier')")))
      for (const suffix of ['', '&idsOnly=true']) {
        const filters = encodeURIComponent(JSON.stringify([{ field: 'supplier', values: ['供应商甲'] }]))
        assert.equal((await get('?columnFilters=' + filters + suffix)).statusCode, 403)
        assert.equal((await get('?sortField=supplier' + suffix)).statusCode, 403)
      }
    } finally { await app.close() }
  })
}

test('production people and supplier support filtering and sorting with list visibility', async () => {
  const { app, get, queries } = await fixture(['order_follower'])
  try {
    for (const [field, expression] of [['quoter', 'quoter.name'], ['purchaser', 'purchaser.name'], ['supplier', "BTRIM(po.payload->>'supplier')"]]) {
      queries.length = 0
      const filters = encodeURIComponent(JSON.stringify([{ field, values: ['测试'] }]))
      const response = await get('?sortField=' + field + '&sortDirection=asc&columnFilters=' + filters)
      assert.equal(response.statusCode, 200, response.body)
      const listSql = queries.find((sql) => sql.includes('SELECT po.id, po.feishu_record_id'))!
      assert.ok(listSql.includes(expression!))
      assert.match(listSql, /ORDER BY .* ASC NULLS LAST/)
      assert.match(listSql, /handler_union_id/)
    }
  } finally { await app.close() }
})
