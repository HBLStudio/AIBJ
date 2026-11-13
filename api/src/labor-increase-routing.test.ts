import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import { increaseLaborFee } from './labor-increase.js'
import type { LaborQueryRow } from './labor-workspace-access.js'

function fixture(options: { origin?: string; externalId?: string | null; orderId?: string | null; status?: string; failAudit?: boolean; orderMissing?: boolean; syncTarget?: string; assignedQuoter?: string; roles?: string[]; actingAsRole?: string; revoked?: boolean; actionDenied?: boolean }) {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const fields = {
    SKU: '0', 数量: 0, 下单数量: 0, 工费: 0, 业务备注: '', 生产要求: '原生产要求\n第二行',
    产品图: [{ asset_id: 'original-image', name: '原图.png' }], CAD图: [], 最终确认图片: [],
    业务员: [{ id: 'sales', id_type: 'union_id', name: '业务员' }],
    跟单员: [{ id: 'follower', id_type: 'union_id', name: '跟单员' }], 订单类型: ['大货'],
  }
  const source = { id: 'original-quote', feishu_record_id: options.externalId ?? null,
    production_order_id: options.orderId ?? null, production_record_id: null,
    source_base_token: 'local', source_table_id: 'production_orders',
    payload: { source: { origin: options.origin ?? 'local_production_order', production_order_id: options.orderId, increase_sync_target: options.syncTarget }, fields },
    labor_status: options.status ?? '审核通过', labor_type: '原始工费', contract_status: '已下发',
    primary_quoter_union_id: 'quoter', effective_quoter_union_id: options.assignedQuoter ?? 'quoter', supplier_name: '供应商',
  }
  const order = { id: options.orderId, quote_id: 'original-jewelry-quote', quote_version: 3,
    handler_union_id: 'follower', salesperson_union_id: 'sales', sku: '0', order_type: '大货',
    payload: { sku: '0', followerSku: '0', followerRequirements: '', orderQuantity: 0,
      productImages: fields.产品图, cadImages: [], finalConfirmationImages: [], supplier: '供应商' },
  }
  const client = {
    async query(sql: string, params?: unknown[]) {
      queries.push({ sql, params })
      if (sql.includes('FROM role_assignments') || sql.includes('FROM permission_policies p')) {
        assert.ok(queries.some(q => q.sql.includes('FROM production_orders') && q.sql.includes('FOR UPDATE')))
        const codes = options.revoked || (options.actionDenied && params?.[2] === 'labor.increase_labor') ? [] : options.roles ?? ['quoter']
        return { rows: codes.map(code => ({ code, role_code: code, workspace: 'labor' })) }
      }
      if (sql.includes('FROM production_quotes') && sql.includes('FOR UPDATE')) return { rows: [source] }
      if (sql.includes('SELECT DISTINCT po.id')) return { rows: [] }
      if (sql.includes('FROM production_orders')) {
        // Model the actual lookup: local production orders have no Feishu record id.
        const direct = params?.includes(options.orderId) && Boolean(options.orderId) && /\bid\s*=\s*\$1/.test(sql)
        return { rows: direct && !options.orderMissing ? [order] : [] }
      }
      if (sql.includes('FROM labor_fee_confirmations') && sql.includes('FOR UPDATE')) {
        return { rows: [{ owner_id: 'quoter-user', final_amount: 0, final_price: 0, final_plate_fee: 0, snapshot: { fields } }] }
      }
      if (sql.includes('FROM supplier_contracts')) return { rows: [{ owner_id: 'purchaser' }] }
      if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: 'outbox' }] }
      if (options.failAudit && sql.includes('INSERT INTO audit_logs')) throw new Error('audit_failed')
      return { rows: [], rowCount: 1 }
    },
    release() {},
  }
  const pool = { connect: async () => client } as unknown as Pool
  const row = { id: 'original-labor', production_quote_id: source.id, feishu_record_id: 'stale-external-id' } as LaborQueryRow
  const run = () => increaseLaborFee(pool, row, {
    userId: 'quoter-user', unionId: 'quoter', name: '报价员', actingAsRole: options.actingAsRole,
  }, options.roles ?? ['quoter'])
  return { queries, run, source, fields, order }
}

for (const revoked of ['job', 'policy'] as const) test(`price increase rejects ${revoked} revocation after all source locks`, async () => {
  const f = fixture({ revoked: revoked === 'job', actionDenied: revoked === 'policy' })
  await assert.rejects(f.run(), /labor_action_forbidden/)
  assert.equal(f.queries.some(q => q.sql.startsWith('INSERT') || q.sql === 'COMMIT'), false)
})

for (const origin of ['local_production_order', 'local_labor_entry', 'legacy_labor_import']) {
  test(`price increase stays local for ${origin} and preserves blank and zero values`, async () => {
    const f = fixture({ origin, orderId: origin === 'local_production_order' ? 'original-order' : null })
    const sourceBefore = structuredClone(f.source)
    const result = await f.run()
    assert.equal(f.queries.some(q => q.sql.includes('INSERT INTO outbox_messages') || q.sql.includes('INSERT INTO jobs')), false)
    assert.equal(result.laborType, '涨价工费')
    for (const table of ['production_orders', 'production_quotes', 'labor_fee_confirmations', 'supplier_contracts']) {
      const inserted = f.queries.find(q => q.sql.includes(`INSERT INTO ${table}`))!
      assert.ok(inserted)
      assert.ok(inserted.params?.includes('synced'), `${table} must not await Feishu`)
    }
    const quote = f.queries.find(q => q.sql.includes('INSERT INTO production_quotes'))!
    const copied = quote.params?.[12] as typeof f.source.payload
    for (const key of ['SKU', '数量', '下单数量', '工费', '业务备注', '产品图', 'CAD图']) {
      assert.deepEqual(copied.fields[key as keyof typeof copied.fields], f.fields[key as keyof typeof f.fields])
    }
    if (origin === 'local_production_order') {
      const order = f.queries.find(q => q.sql.includes('INSERT INTO production_orders'))!
      assert.equal(order.params?.[9], 'original-order')
      assert.deepEqual((order.params?.[5] as typeof f.order.payload).productImages, f.fields.产品图)
      assert.equal((order.params?.[5] as typeof f.order.payload).followerRequirements, '')
      assert.equal(copied.source.production_order_id, result.productionOrderId)
    }
    assert.deepEqual(f.source, sourceBefore)
    assert.equal(f.queries.at(-1)?.sql, 'COMMIT')
  })
}

test('a real external link wins over historical origin and retains the external creation chain', async () => {
  const f = fixture({ origin: 'local_production_order', externalId: 'rec-existing' })
  await f.run()
  const jobs = f.queries.filter(q => q.sql.includes('INSERT INTO jobs'))
  assert.equal(jobs.length, 1)
  assert.equal(jobs[0]?.params?.[1], 'feishu.production_order.create')
})

test('a whitespace-only external link remains local', async () => {
  const f = fixture({ externalId: '   ' })
  await f.run()
  assert.equal(f.queries.some(q => q.sql.includes('INSERT INTO jobs')), false)
})

test('an external copy awaiting its record id retains its external route', async () => {
  const f = fixture({ syncTarget: 'feishu' })
  await f.run()
  assert.equal(f.queries.filter(q => q.sql.includes('INSERT INTO jobs')).length, 1)
})

test('a missing explicitly linked local order is rejected without copying another order', async () => {
  const f = fixture({ orderId: 'deleted-original-order', orderMissing: true })
  await assert.rejects(f.run(), /production_order_not_found/)
  assert.equal(f.queries.some(q => q.sql.includes('INSERT INTO production_orders')), false)
  assert.equal(f.queries.at(-1)?.sql, 'ROLLBACK')
})

test('price increase rechecks the locked status before creating any copies', async () => {
  const f = fixture({ status: '老板审核' })
  await assert.rejects(f.run(), /invalid_labor_action/)
  assert.equal(f.queries.some(q => q.sql.includes('INSERT INTO production_orders')), false)
  assert.equal(f.queries.at(-1)?.sql, 'ROLLBACK')
})

for (const roles of [['quoter'], ['design_dev']]) test(`price increase refuses reassignment during lock wait for ${roles[0]}`, async () => {
  const f = fixture({ assignedQuoter: 'new-quoter', roles })
  await assert.rejects(f.run(), /labor_action_forbidden/)
  assert.equal(f.queries.some(q => q.sql.includes('INSERT INTO')), false)
  assert.equal(f.queries.at(-1)?.sql, 'ROLLBACK')
})

test('price increase allows the effective super admin role on a differently assigned record', async () => {
  const f = fixture({ assignedQuoter: 'new-quoter', roles: ['super_admin'] })
  assert.equal((await f.run()).laborType, '涨价工费')
})

test('a super admin acting as quoter does not bypass the locked assignment', async () => {
  const f = fixture({ assignedQuoter: 'new-quoter', roles: ['quoter'], actingAsRole: 'quoter' })
  await assert.rejects(f.run(), /labor_action_forbidden/)
  assert.equal(f.queries.some(q => q.sql.includes('INSERT INTO')), false)
})

test('a price increase audit failure rolls back the entire local copy', async () => {
  const f = fixture({ failAudit: true })
  await assert.rejects(f.run(), /audit_failed/)
  assert.equal(f.queries.some(q => q.sql.includes('INSERT INTO jobs')), false)
  assert.equal(f.queries.at(-1)?.sql, 'ROLLBACK')
})
