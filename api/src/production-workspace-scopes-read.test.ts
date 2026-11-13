import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { TEST_RECORD_OWNER_FIELD } from '../../shared/test-records.js'
import { registerProductionWorkspaceRoutes } from './production-order-workspace.js'
import { parseProductionCustomExportBody } from './production-custom-export.js'

for (const roles of [['workspace_reader'], ['workspace_reader', 'sales'], ['workspace_editor']]) {
  test(`${roles.join('+')} list, detail, filters and exports use full read scope without granting flow`, async t => {
    const queries: Array<{ sql: string; values?: unknown[] }> = []
    const id = '8dbd52ce-798c-4a92-9cf8-44a57bdf11e1'
    const payload = { supplier: '已有供应商', followerSku: 'FOLLOW', followerRequirements: '跟单资料',
      needsCadConfirmation: false, customerLogos: [{ file_token: 'logo', name: 'LOGO.png' }] }
    const row = { id, salesperson_union_id: 'other-sales', handler_union_id: 'other-follow',
      workflow_status: '已完成', shipped: '已发货', create_method: 'manual', order_type: '大货',
      payload, list_payload: payload, product_images: [], supplier: '已有供应商', business_sku: 'BUSINESS', follower_sku: 'FOLLOW' }
    const keys = roles.includes('workspace_editor')
      ? ['workspace.access', 'production.order.edit_sales', 'production.order.edit_follower']
      : roles.includes('sales') ? ['workspace.access', 'production.order.edit_sales', 'production.confirm_order'] : ['workspace.access']
    const query = async (sql: string, values?: unknown[]) => {
      queries.push({ sql, values })
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'actor', user_id: 'user', gray_enabled: true }] }
      if (sql.includes('FROM personnel_workspace_scopes')) return { rows: roles.map(role_code => ({ role_code, workspace: 'production' })) }
      if (sql.includes('SELECT DISTINCT r.code')) return { rows: roles.map(code => ({ code, workspace: 'production' })) }
      if (sql.includes('SELECT DISTINCT p.action_key')) return { rows: keys.map(action_key => ({ action_key,
        role_code: action_key === 'production.confirm_order' ? 'sales' : roles[0] })) }
      if (sql.includes('SELECT po.id, po.feishu_record_id')) return { rows: [row] }
      if (sql.includes('COUNT(*)') || sql.includes('COUNT(')) return { rows: [{ count: '1', all_count: '1' }] }
      return { rows: [] }
    }
    const app = Fastify()
    await app.register(cookie)
    await registerProductionWorkspaceRoutes(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' }), { query } as unknown as Pool)
    t.after(() => app.close())
    const get = (suffix = '') => app.inject({ method: 'GET', url: '/api/production-workspace' + suffix, headers: { cookie: 'test_session=test' } })
    const list = await get()
    assert.equal(list.statusCode, 200, list.body)
    const body = list.json()
    assert.equal(body.permissions.canSeeSupplier, true)
    assert.equal(body.permissions.createManual, roles.includes('sales'))
    assert.equal(body.records[0].supplier, '已有供应商')
    assert.equal(body.records[0].followerSku, 'FOLLOW')
    assert.deepEqual(body.records[0].actions, [])
    const listQuery = queries.find(q => q.sql.includes('SELECT po.id, po.feishu_record_id'))!
    assert.ok(listQuery.sql.includes(TEST_RECORD_OWNER_FIELD))
    const where = listQuery.sql.slice(listQuery.sql.lastIndexOf('WHERE po.deleted_at IS NULL'))
    assert.doesNotMatch(where, /po\.(salesperson_union_id|handler_union_id)\s*=\s*\$\d/, 'business ownership must not filter full-read records')
    const detail = await get('/' + id)
    assert.equal(detail.statusCode, 200, detail.body)
    assert.equal(detail.json().supplier, '已有供应商')
    assert.equal(detail.json().followerSkuVisible, true)
    assert.equal(detail.json().canEditSalesFields, roles.includes('workspace_editor'))
    assert.equal(detail.json().canEditFollowerFields, roles.includes('workspace_editor'))
    assert.deepEqual(detail.json().actions, [])
    const filters = encodeURIComponent(JSON.stringify([{ field: 'supplier', values: ['已有供应商'] }]))
    assert.equal((await get('?sortField=supplier&columnFilters=' + filters)).statusCode, 200)
    assert.equal((await get(`/${id}/images/foreign-token`)).statusCode, 404)
    const exported = parseProductionCustomExportBody({ recordIds: [id], fields: ['businessSku', 'followerSku', 'supplier'] }, roles)
    assert.equal(exported.access.canSeeSupplier, true)
    assert.deepEqual(exported.fields, ['businessSku', 'followerSku', 'supplier'])
  })
}
