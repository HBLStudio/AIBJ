import test from 'node:test'
import assert from 'node:assert/strict'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { registerProductionWorkspaceRoutes } from './production-order-workspace.js'

for (const role of ['super_admin', 'sales', 'quoter', 'design_dev', 'order_follower', 'production_reader']) {
  test('table field detail returns optional columns and retains supplier visibility for ' + role, async (t) => {
    const id = '8dbd52ce-798c-4a92-9cf8-44a57bdf11e1'
    const query = async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'sales', user_id: 'user', name: '测试', acting_as_role: null, gray_enabled: true }] }
      if (sql.includes('SELECT DISTINCT p.action_key')) return { rows: ['super_admin', 'sales', 'quoter', 'design_dev'].includes(role) ? [{ action_key: 'production.order.edit_sales' }] : [] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: role }] }
      if (sql.includes('FROM production_orders po')) {
        assert.match(sql, /po\.payload->>'material'/)
        assert.match(sql, /fields,材质/)
        assert.match(sql, /AS material/)
      }
      if (sql.includes('FROM production_orders po')) return { rows: [{ id, material: role === 'super_admin' ? '18K' : null, business_id: 'SC202610280001', create_method: 'manual', workflow_status: '待指派跟单员', order_type: '大货', salesperson_union_id: 'sales', salesperson_name: '测试', created_at: '2026-10-28T00:00:00Z', sale_price: null, sale_currency: 'EUR', payload: { needsCadConfirmation: false, skipLaborConfirmation: false, orderQuantity: 0, gramWeight: 1.2, castingWeight: 2.3, supplier: '测试供应商', supplierUnitPrice: 5, confirmedLaborFee: 6, supplierNote: '内部说明', importedTotal: '参考值', packagingImages: [{ asset_id: 'packaging', name: '包装.png' }] } }] }
      return { rows: [] }
    }
    const app = Fastify()
    await app.register(cookie)
    await registerProductionWorkspaceRoutes(app, loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' }), { query } as unknown as Pool)
    t.after(() => app.close())
    const response = await app.inject({ method: 'GET', url: '/api/production-workspace/' + id, headers: { cookie: 'test_session=test-only' } })
    assert.equal(response.statusCode, 200, response.body)
    const body = response.json()
    assert.equal(body.canEditMabangOrder, ['super_admin', 'sales', 'quoter', 'design_dev'].includes(role))
    assert.equal(body.orderQuantity, '0')
    assert.equal(body.salePrice, null)
    assert.equal(body.saleCurrency, 'EUR')
    assert.equal(body.gramWeight, '1.2')
    assert.equal(body.castingWeight, '2.3')
    assert.equal(body.material, role === 'super_admin' ? '18K' : null)
    assert.equal(body.laborFlow, '是')
    assert.equal(body.packagingImages.length, 1)
    assert.match(body.packagingImages[0].url, /packaging/)
    if (role !== 'sales') {
      assert.equal(body.supplier, '测试供应商')
      assert.equal(body.supplierUnitPrice, '5')
      assert.equal(body.confirmedLaborFee, undefined)
      assert.equal(Object.hasOwn(body.payload, 'confirmedLaborFee'), role === 'super_admin' || role === 'quoter')
    } else {
      assert.equal(body.supplier, null)
      for (const field of ['supplierUnitPrice', 'confirmedLaborFee', 'supplierNote', 'importedTotal']) assert.equal(body[field], undefined)
    }
  })
}
