import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import { operationsLogTypeLabel, TIMELINE_KIND_LABELS } from '../../shared/operations-log-labels.js'
import { buildApp } from './app.js'

const REQUEST_ID = '11111111-1111-4111-8111-111111111111'
const headers = { cookie: 'test_session=session-test' }

function superAdminPool(
  queryImpl: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[]; rowCount?: number }>,
  connectImpl?: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[]; rowCount?: number }>,
) {
  const authorizedQuery = (fallback: typeof queryImpl) => async (sql: string, params?: unknown[]) => {
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_admin', name: '管理员', avatar_url: null, user_id: 'admin-id' }] }
    if (sql.includes('SELECT DISTINCT r.code') && sql.includes('JOIN permission_policies p')) return { rows: [{ code: 'super_admin' }] }
    return fallback(sql, params)
  }
  return {
    query: authorizedQuery(queryImpl),
    connect: async () => ({
      query: authorizedQuery(connectImpl ?? queryImpl),
      release: () => undefined,
    }),
  }
}

test('operations log labels cover notification, comment, approval and sync types', () => {
  assert.equal(TIMELINE_KIND_LABELS.save, '保存')
  assert.equal(TIMELINE_KIND_LABELS.export, '导出')
  assert.equal(operationsLogTypeLabel('notification', 'quote.submit_review'), '报价提交审核')
  assert.equal(operationsLogTypeLabel('notification', 'quote.urgent'), '报价加急')
  assert.equal(operationsLogTypeLabel('approval', 'quote.urgent'), '报价加急')
  assert.equal(operationsLogTypeLabel('notification', 'labor.submit_review'), '工费提交审核')
  assert.equal(operationsLogTypeLabel('notification', 'labor.urgent'), '工费加急')
  assert.equal(operationsLogTypeLabel('notification', 'labor.order_created'), '工费审核下单')
  assert.equal(operationsLogTypeLabel('notification', 'labor.approve'), '工费审核通过')
  assert.equal(operationsLogTypeLabel('notification', 'labor.supplier_contract'), '工费进入合同下单')
  assert.equal(operationsLogTypeLabel('notification', 'quote.approved_updated'), '已通过报价已更新')
  assert.equal(operationsLogTypeLabel('comment', 'quoter_note'), '报价员备注')
  assert.equal(operationsLogTypeLabel('comment', 'supplier_note'), '供应商备注')
  assert.equal(operationsLogTypeLabel('comment', 'private'), '私密评论')
  assert.equal(operationsLogTypeLabel('approval', 'labor.approve'), '工费审核通过')
  assert.equal(operationsLogTypeLabel('approval', 'labor.withdraw_review'), '撤回工费审核')
  assert.equal(operationsLogTypeLabel('approval', 'labor.withdraw_approval'), '撤回工费审核通过')
  assert.equal(operationsLogTypeLabel('approval', 'labor.local_entry.delete'), '删除设计开发工费单')
  assert.equal(operationsLogTypeLabel('sync', 'quote.record.updated'), '珠宝报价记录修改同步')
})

test('admin record lookup requires 2 characters and returns quotes with business id and sku', async () => {
  const pool = superAdminPool(async (sql) => {
    if (sql.includes('FROM quotes q')) {
      return { rows: [{ id: 'quote-id', feishu_record_id: 'recABC123', business_id: 'BJ202612050001', sku: 'SKU-100', status: 'quote_review', customer: '测试客户', updated_at: new Date('2026-09-13T00:00:00.000Z') }] }
    }
    if (sql.includes('FROM production_orders po')) return { rows: [] }
    if (sql.includes('FROM labor_fee_confirmations l')) return { rows: [] }
    if (sql.includes('FROM supplier_contracts c')) return { rows: [] }
    throw new Error(`Unexpected query: ${sql}`)
  })
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool as never)
  const short = await app.inject({ method: 'GET', url: '/api/admin/records?q=r', headers })
  assert.equal(short.statusCode, 400)
  assert.equal(short.json().error, 'query_too_short')
  const found = await app.inject({ method: 'GET', url: '/api/admin/records?q=BJ202612050001', headers })
  assert.equal(found.statusCode, 200)
  assert.equal(found.json().records[0].kind, 'quote')
  assert.equal(found.json().records[0].kindLabel, '珠宝报价')
  assert.equal(found.json().records[0].recordId, 'recABC123')
  assert.equal(found.json().records[0].businessId, 'BJ202612050001')
  assert.equal(found.json().records[0].sku, 'SKU-100')
  assert.equal(found.json().records[0].status, '报价审核')
  assert.equal(found.json().records[0].customer, '测试客户')
  assert.equal(found.json().records[0].href, '/quotes/BJ202612050001')
  assert.equal(found.json().records[0].jobs, undefined)
  await app.close()
})

test('admin record lookup finds production orders and resolves production timeline', async () => {
  const pool = superAdminPool(async (sql) => {
    if (sql.includes('FROM quotes q')) return { rows: [] }
    if (sql.includes('FROM production_orders po')) {
      return { rows: [{ id: 'prod-id', feishu_record_id: null, business_id: 'SC202612050008', sku: 'SC-SKU-8', status: '待确认供应商', customer: '生产客户', updated_at: new Date('2026-09-13T00:00:00.000Z') }] }
    }
    if (sql.includes('FROM labor_fee_confirmations l')) return { rows: [] }
    if (sql.includes('FROM supplier_contracts c')) return { rows: [] }
    if (sql.includes('FROM audit_logs a')) {
      return { rows: [{ id: 'audit-1', kind: 'save', type: 'production_order.assign', title: null, detail: '待确认供应商', actor_name: '业务员', status: '待确认供应商', created_at: new Date('2026-09-13T00:02:00.000Z'), download_id: null }] }
    }
    if (sql.includes('FROM production_order_comments c')) {
      return { rows: [{ id: 'pc-1', kind: 'comment', type: 'business_note', title: '加急生产', detail: null, actor_name: '业务员', status: null, created_at: new Date('2026-09-13T00:01:00.000Z'), download_id: null }] }
    }
    if (sql.includes('FROM notifications') || sql.includes('FROM jobs') || sql.includes('FROM feishu_sync_records')) return { rows: [] }
    throw new Error(`Unexpected query: ${sql}`)
  })
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool as never)
  const found = await app.inject({ method: 'GET', url: '/api/admin/records?q=SC202612050008', headers })
  assert.equal(found.statusCode, 200)
  assert.equal(found.json().records[0].kind, 'production')
  assert.equal(found.json().records[0].kindLabel, '生产单')
  assert.equal(found.json().records[0].businessId, 'SC202612050008')
  assert.equal(found.json().records[0].sku, 'SC-SKU-8')
  assert.equal(found.json().records[0].href, '/production-orders/SC202612050008')

  const timeline = await app.inject({ method: 'GET', url: '/api/admin/records/production/SC202612050008/timeline', headers })
  assert.equal(timeline.statusCode, 200)
  assert.equal(timeline.json().record.kind, 'production')
  assert.equal(timeline.json().events[0].typeLabel, '指派跟单员')
  assert.equal(timeline.json().events[1].kind, 'comment')
  assert.equal(timeline.json().events[1].title, '加急生产')
  await app.close()
})

test('admin record lookup finds labor by production quote record id', async () => {
  const pool = superAdminPool(async (sql) => {
    if (sql.includes('FROM quotes q')) return { rows: [] }
    if (sql.includes('FROM production_orders po')) return { rows: [] }
    if (sql.includes('FROM labor_fee_confirmations l')) {
      return { rows: [{ id: 'labor-id', feishu_record_id: 'recLABOR1', status: '老板审核', customer: '工费客户', updated_at: new Date('2026-09-13T00:00:00.000Z') }] }
    }
    if (sql.includes('FROM supplier_contracts c')) return { rows: [] }
    throw new Error(`Unexpected query: ${sql}`)
  })
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool as never)
  const found = await app.inject({ method: 'GET', url: '/api/admin/records?q=recLABOR1', headers })
  assert.equal(found.statusCode, 200)
  assert.equal(found.json().records[0].kind, 'labor')
  assert.equal(found.json().records[0].kindLabel, '工费审核')
  assert.equal(found.json().records[0].status, '老板审核')
  assert.equal(found.json().records[0].href, '/labor-fee/recLABOR1')
  await app.close()
})

test('admin record lookup finds contracts by production quote record id', async () => {
  const pool = superAdminPool(async (sql) => {
    if (sql.includes('FROM quotes q')) return { rows: [] }
    if (sql.includes('FROM production_orders po')) return { rows: [] }
    if (sql.includes('FROM labor_fee_confirmations l')) return { rows: [] }
    if (sql.includes('FROM supplier_contracts c')) {
      return { rows: [{ id: 'contract-id', feishu_record_id: 'recCONTRACT', status: '未下发', customer: '合同客户', updated_at: new Date('2026-09-13T00:00:00.000Z') }] }
    }
    throw new Error(`Unexpected query: ${sql}`)
  })
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool as never)
  const found = await app.inject({ method: 'GET', url: '/api/admin/records?q=recCONTRACT', headers })
  assert.equal(found.statusCode, 200)
  assert.equal(found.json().records[0].kind, 'contract')
  assert.equal(found.json().records[0].kindLabel, '供应商合同')
  assert.equal(found.json().records[0].href, '/supplier-contracts/recCONTRACT')
  await app.close()
})

test('admin record timeline mixes local save, comment and job events', async () => {
  const pool = superAdminPool(async (sql) => {
    if (sql.includes('FROM quotes q')) {
      return { rows: [{ id: 'quote-id', feishu_record_id: 'recABC123', status: 'quote_review', customer: '测试客户', updated_at: new Date('2026-09-13T00:00:00.000Z') }] }
    }
    if (sql.includes('FROM quote_save_records')) {
      return { rows: [{ id: 'save-1', kind: 'save', type: 'quote.pricing.save', title: null, detail: '第 2 版', actor_name: '报价员', status: 'quote_review', created_at: new Date('2026-09-13T00:02:00.000Z'), download_id: null }] }
    }
    if (sql.includes('FROM quote_comments')) {
      return { rows: [{ id: 'comment-1', kind: 'comment', type: 'quoter_note', title: '报价员备注内容', detail: null, actor_name: '报价员', status: null, created_at: new Date('2026-09-13T00:01:00.000Z'), download_id: null }] }
    }
    if (sql.includes("SELECT j.id, 'job'::text AS kind")) {
      return { rows: [{ id: 'job-1', kind: 'job', type: 'feishu.quote.sync', title: null, detail: null, actor_name: null, status: 'completed', created_at: new Date('2026-09-13T00:00:30.000Z'), download_id: null }] }
    }
    if (sql.includes('FROM audit_logs') || sql.includes('FROM notifications') || sql.includes('FROM feishu_sync_records')) return { rows: [] }
    throw new Error(`Unexpected query: ${sql}`)
  })
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool as never)
  const invalid = await app.inject({ method: 'GET', url: '/api/admin/records/unknown/recABC123/timeline', headers })
  assert.equal(invalid.statusCode, 400)
  assert.equal(invalid.json().error, 'record_kind_invalid')
  const listed = await app.inject({ method: 'GET', url: '/api/admin/records/quote/recABC123/timeline', headers })
  assert.equal(listed.statusCode, 200)
  assert.equal(listed.json().record.kind, 'quote')
  assert.equal(listed.json().events[0].kind, 'save')
  assert.equal(listed.json().events[0].kindLabel, '保存')
  assert.equal(listed.json().events[1].kind, 'comment')
  assert.equal(listed.json().events[1].title, '报价员备注内容')
  assert.equal(listed.json().events[2].kind, 'job')
  assert.equal(listed.json().events[2].typeLabel, '报价同步')
  await app.close()
})

test('admin export list and missing file are queryable for super admins', async () => {
  let archiveChecks = 0
  const pool = superAdminPool(async (sql) => {
    if (sql.includes('FROM contract_export_records e') && sql.includes('array_agg')) {
      return { rows: [{
        id: '11111111-1111-4111-8111-111111111111',
        file_name: '供应商合同.xlsx',
        record_count: 2,
        actor_name: '采购员',
        exported_at: new Date('2026-09-13T00:00:00.000Z'),
        file_asset_id: 'asset-1',
        related_record_ids: ['recCONTRACT'],
        total: '1',
      }] }
    }
    if (sql.includes('FROM contract_export_records e') && sql.includes('LEFT JOIN file_assets')) {
      return { rows: [{ file_name: '供应商合同.xlsx', storage_path: null, content_type: null, original_name: null }] }
    }
    if (sql.includes('FROM contract_export_items archive_item')) {
      archiveChecks++
      return { rows: [0, 1].map(index => ({
        contract_id: `contract-${index}`, production_quote_id: `quote-${index}`, current_production_quote_id: `quote-${index}`,
        payload: {}, production_quote_payload: {}, readable: true, record_count: 2,
      })) }
    }
    throw new Error(`Unexpected query: ${sql}`)
  })
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool as never)
  const listed = await app.inject({ method: 'GET', url: '/api/admin/exports', headers })
  assert.equal(listed.statusCode, 200)
  assert.equal(listed.json().items[0].fileName, '供应商合同.xlsx')
  assert.equal(listed.json().items[0].downloadable, true)
  const missing = await app.inject({ method: 'GET', url: '/api/admin/exports/11111111-1111-4111-8111-111111111111/file', headers })
  assert.equal(missing.statusCode, 409)
  assert.equal(missing.json().error, 'export_file_missing')
  assert.equal(archiveChecks, 1, 'missing file status is exposed only after the full batch is authorized')
  await app.close()
})

test('admin logs query notifications and reject unknown categories', async () => {
  const pool = superAdminPool(async (sql) => {
    if (sql.includes('FROM notifications n')) {
      return { rows: [{ id: 'n1', type: 'quote.submit_review', title: '报价待审核', detail: '请处理', actor_name: '业务员', record_id: 'recABC123', entity_kind: 'quote', status: null, created_at: new Date('2026-09-13T00:00:00.000Z'), total: '1' }] }
    }
    throw new Error(`Unexpected query: ${sql}`)
  })
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool as never)
  const invalid = await app.inject({ method: 'GET', url: '/api/admin/logs?category=unknown', headers })
  assert.equal(invalid.statusCode, 400)
  assert.equal(invalid.json().error, 'log_category_invalid')
  const listed = await app.inject({ method: 'GET', url: '/api/admin/logs?category=notification', headers })
  assert.equal(listed.statusCode, 200)
  assert.equal(listed.json().items[0].typeLabel, '报价提交审核')
  assert.equal(listed.json().items[0].href, '/quotes/recABC123')
  assert.equal(listed.json().categories[0].id, 'notification')
  await app.close()
})

test('admin can assign a personnel role immediately', async () => {
  const pool = superAdminPool(async (sql) => {
    if (sql.includes('FROM users WHERE feishu_union_id')) return { rows: [{ id: 'user-1', name: '业务员甲', is_active: true }] }
    if (sql.includes('ra.user_id = $1')) return { rows: [{ code: 'sales', name: '业务员' }] }
    if (sql.includes('count(*)::text AS total')) return { rows: [{ total: '2' }] }
    throw new Error(`Unexpected query: ${sql}`)
  }, async (sql) => {
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] }
    if (sql.includes('FROM users WHERE feishu_union_id') && sql.includes('FOR UPDATE')) return { rows: [{ id: 'user-1', name: '业务员甲', is_active: true }] }
    if (sql.includes('ra.user_id = $1')) return { rows: [{ code: 'sales', name: '业务员' }] }
    if (sql.includes('DELETE FROM role_assignments')) return { rows: [] }
    if (sql.includes('SELECT id, code, name FROM roles')) return { rows: [{ id: 'role-quoter', code: 'quoter', name: '报价员' }] }
    if (sql.includes('INSERT INTO role_assignments')) return { rows: [] }
    if (sql.includes('UPDATE auth_sessions SET acting_as_role = NULL')) return { rows: [], rowCount: 1 }
    if (sql.includes('INSERT INTO audit_logs')) return { rows: [] }
    throw new Error(`Unexpected query: ${sql}`)
  })
  const app = await buildApp(loadConfig({
    NODE_ENV: 'test',
    API_HOST: '127.0.0.1',
    API_PORT: '8791',
    AUTH_SESSION_COOKIE: 'test_session',
  }), pool as never)
  try {
    const invalid = await app.inject({
      method: 'PUT',
      url: '/api/admin/users/on_sales/role',
      headers,
      payload: { roleCodes: ['unknown'] },
    })
    assert.equal(invalid.statusCode, 400)
    assert.equal(invalid.json().error, 'admin_role_invalid')
    const saved = await app.inject({
      method: 'PUT',
      url: '/api/admin/users/on_sales/role',
      headers,
      payload: { roleCodes: ['quoter'] },
    })
    assert.equal(saved.statusCode, 200)
    assert.deepEqual(saved.json().user.roles, [{ code: 'quoter', name: '报价员' }])
  } finally {
    await app.close()
  }
})

test('admin user list supports name search, employment filter and paging', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const pool = superAdminPool(async (sql, params) => {
    queries.push({ sql, params })
    if (sql.includes('count(*)::text AS total') && sql.includes('FROM users')) return { rows: [{ total: '21' }] }
    if (sql.includes("r.code IN ('quoter', 'super_admin')")) return { rows: [{ union_id: 'on_quoter', name: '报价员乙' }] }
    if (sql.includes('LEFT JOIN role_assignments')) {
      return { rows: [{ union_id: 'on_sales', name: '业务员甲', avatar_url: null, is_active: true, default_quoter_union_id: 'on_quoter', default_quoter_name: '报价员乙', role_code: 'sales', role_name: '业务员', workspace: null, action_key: null, field_key: null, effect: null }] }
    }
    throw new Error(`Unexpected query: ${sql}`)
  })
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool as never)
  const listed = await app.inject({ method: 'GET', url: '/api/admin/users?q=业务员&status=active&page=2&limit=20', headers })
  assert.equal(listed.statusCode, 200)
  assert.equal(listed.json().total, 21)
  assert.equal(listed.json().page, 2)
  assert.equal(listed.json().pageSize, 20)
  assert.equal(listed.json().users[0].name, '业务员甲')
  assert.equal(listed.json().users[0].unionId, 'on_sales')
  assert.deepEqual(listed.json().users[0].defaultQuoter, { unionId: 'on_quoter', name: '报价员乙', avatarUrl: null })
  assert.deepEqual(listed.json().defaultQuoterOptions, [{ unionId: 'on_quoter', name: '报价员乙', avatarUrl: null }])
  const countParams = queries.find((item) => item.sql.includes('count(*)::text AS total'))?.params
  assert.equal(countParams?.[0], '%业务员%')
  assert.equal(countParams?.[1], true)
  assert.equal(countParams?.[2], null)
  const pageParams = queries.find((item) => item.sql.includes('LEFT JOIN role_assignments'))?.params
  assert.equal(pageParams?.[2], null)
  assert.equal(pageParams?.[3], 20)
  assert.equal(pageParams?.[4], 20)
  await app.close()
})

test('admin default quoter options list a dual-role user once', async () => {
  const queries: string[] = []
  const pool = superAdminPool(async (sql) => {
    queries.push(sql)
    if (sql.includes('count(*)::text AS total') && sql.includes('FROM users')) return { rows: [{ total: '1' }] }
    if (sql.includes("r.code IN ('quoter', 'super_admin')")) {
      return { rows: [
        { union_id: 'on_huang', name: '黄彬琳', avatar_url: null },
        { union_id: 'on_huang', name: '黄彬琳', avatar_url: null },
        { union_id: 'on_ling', name: '黄晓玲', avatar_url: null },
      ] }
    }
    if (sql.includes('LEFT JOIN role_assignments')) {
      return { rows: [{ union_id: 'on_sales', name: '业务员甲', avatar_url: null, is_active: true, default_quoter_union_id: 'on_huang', default_quoter_name: '黄彬琳', role_code: 'sales', role_name: '业务员', workspace: null, action_key: null, field_key: null, effect: null }] }
    }
    throw new Error(`Unexpected query: ${sql}`)
  })
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool as never)
  const listed = await app.inject({ method: 'GET', url: '/api/admin/users', headers })
  assert.equal(listed.statusCode, 200)
  assert.deepEqual(listed.json().defaultQuoterOptions, [
    { unionId: 'on_huang', name: '黄彬琳', avatarUrl: null },
    { unionId: 'on_ling', name: '黄晓玲', avatarUrl: null },
  ])
  const optionSql = queries.find((sql) => sql.includes("r.code IN ('quoter', 'super_admin')"))
  assert.equal(optionSql?.includes('EXISTS'), true)
  assert.equal(optionSql?.includes('JOIN role_assignments ra ON ra.user_id = u.id'), false)
  await app.close()
})

test('admin user list filters by assigned role', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const pool = superAdminPool(async (sql, params) => {
    queries.push({ sql, params })
    if (sql.includes('count(*)::text AS total') && sql.includes('FROM users')) return { rows: [{ total: '1' }] }
    if (sql.includes("r.code IN ('quoter', 'super_admin')")) return { rows: [{ union_id: 'on_quoter', name: '报价员乙' }] }
    if (sql.includes('LEFT JOIN role_assignments')) {
      return { rows: [{ union_id: 'on_sales', name: '业务员甲', avatar_url: null, is_active: true, default_quoter_union_id: null, default_quoter_name: null, role_code: 'sales', role_name: '业务员', workspace: null, action_key: null, field_key: null, effect: null }] }
    }
    throw new Error(`Unexpected query: ${sql}`)
  })
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool as never)
  const listed = await app.inject({ method: 'GET', url: '/api/admin/users?role=sales&status=active&page=1&limit=20', headers })
  assert.equal(listed.statusCode, 200)
  assert.equal(listed.json().total, 1)
  assert.equal(listed.json().users[0].unionId, 'on_sales')
  const countSql = queries.find((item) => item.sql.includes('count(*)::text AS total'))?.sql ?? ''
  assert.match(countSql, /r\.code = \$3/)
  assert.equal(queries.find((item) => item.sql.includes('count(*)::text AS total'))?.params?.[2], 'sales')
  assert.equal(queries.find((item) => item.sql.includes('LEFT JOIN role_assignments'))?.params?.[2], 'sales')
  const invalid = await app.inject({ method: 'GET', url: '/api/admin/users?role=unknown', headers })
  assert.equal(invalid.statusCode, 400)
  assert.equal(invalid.json().error, 'admin_role_invalid')
  await app.close()
})

test('admin can mark a person as departed', async () => {
  const pool = superAdminPool(async (sql) => {
    if (sql.includes('FROM users WHERE feishu_union_id')) return { rows: [{ id: 'user-1', name: '业务员甲', is_active: true }] }
    if (sql.includes('ra.user_id = $1')) return { rows: [{ code: 'sales', name: '业务员' }] }
    throw new Error(`Unexpected query: ${sql}`)
  }, async (sql) => {
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] }
    if (sql.includes('UPDATE users SET is_active')) return { rows: [] }
    if (sql.includes('UPDATE role_assignments SET is_active')) return { rows: [] }
    if (sql.includes('DELETE FROM auth_sessions')) return { rows: [] }
    if (sql.includes('INSERT INTO audit_logs')) return { rows: [] }
    throw new Error(`Unexpected query: ${sql}`)
  })
  const app = await buildApp(loadConfig({
    NODE_ENV: 'test',
    API_HOST: '127.0.0.1',
    API_PORT: '8791',
    AUTH_SESSION_COOKIE: 'test_session',
  }), pool as never)
  try {
    const saved = await app.inject({
      method: 'PUT',
      url: '/api/admin/users/on_sales/employment',
      headers,
      payload: { isActive: false },
    })
    assert.equal(saved.statusCode, 200)
    assert.equal(saved.json().user.isActive, false)
  } finally {
    await app.close()
  }
})

test('admin can assign a default quoter', async () => {
  const pool = superAdminPool(async (sql) => {
    if (sql.includes('FROM users WHERE feishu_union_id')) return { rows: [{ id: 'user-1', name: '业务员甲', is_active: true, default_quoter_union_id: null }] }
    if (sql.includes("r.code IN ('quoter', 'super_admin')")) return { rows: [{ union_id: 'on_quoter', name: '报价员乙' }] }
    if (sql.includes('ra.user_id = $1')) return { rows: [{ code: 'sales', name: '业务员' }] }
    throw new Error(`Unexpected query: ${sql}`)
  }, async (sql) => {
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] }
    if (sql.includes('UPDATE users SET default_quoter_union_id')) return { rows: [] }
    if (sql.includes('INSERT INTO audit_logs')) return { rows: [] }
    throw new Error(`Unexpected query: ${sql}`)
  })
  const app = await buildApp(loadConfig({
    NODE_ENV: 'test',
    API_HOST: '127.0.0.1',
    API_PORT: '8791',
    AUTH_SESSION_COOKIE: 'test_session',
  }), pool as never)
  try {
    const invalid = await app.inject({
      method: 'PUT',
      url: '/api/admin/users/on_sales/default-quoter',
      headers,
      payload: { defaultQuoterUnionId: 'bad id' },
    })
    assert.equal(invalid.statusCode, 400)
    assert.equal(invalid.json().error, 'admin_default_quoter_invalid')
    const saved = await app.inject({
      method: 'PUT',
      url: '/api/admin/users/on_sales/default-quoter',
      headers,
      payload: { defaultQuoterUnionId: 'on_quoter' },
    })
    assert.equal(saved.statusCode, 200)
    assert.deepEqual(saved.json().user.defaultQuoter, { unionId: 'on_quoter', name: '报价员乙', avatarUrl: null })
  } finally {
    await app.close()
  }
})

test('admin can read contact sync status and enqueue a manual run', async () => {
  const pool = superAdminPool(async (sql) => {
    if (sql.includes('FROM jobs') && sql.includes("job_type = $1") && sql.includes('ORDER BY created_at DESC') && sql.includes('LIMIT 30')) {
      return { rows: [{
        id: 'job-done',
        status: 'completed',
        available_at: new Date('2026-09-14T02:00:00.000Z'),
        completed_at: new Date('2026-09-14T02:01:00.000Z'),
        last_error: null,
        payload: { lastResult: { employed: 8, hired: 1, restored: 0, departed: 0, skipped: 0, updated: 0 } },
        created_at: new Date('2026-09-14T02:00:00.000Z'),
      }] }
    }
    if (sql.includes("status = 'running'")) return { rows: [] }
    if (sql.includes('SET available_at = now()')) return { rows: [] }
    if (sql.includes('INSERT INTO jobs')) {
      return { rows: [{ id: 'job-now', status: 'pending', available_at: new Date('2026-09-14T03:00:00.000Z') }] }
    }
    if (sql.includes("status IN ('pending', 'retrying')")) return { rows: [] }
    throw new Error(`Unexpected query: ${sql}`)
  })
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool as never)
  const status = await app.inject({ method: 'GET', url: '/api/admin/contact-sync', headers })
  assert.equal(status.statusCode, 200)
  assert.equal(status.json().status, 'completed')
  assert.equal(status.json().lastResult.hired, 1)
  const queued = await app.inject({ method: 'POST', url: '/api/admin/contact-sync', headers })
  assert.equal(queued.statusCode, 200)
  assert.equal(queued.json().alreadyRunning, false)
  assert.equal(queued.json().job.id, 'job-now')
  await app.close()
})

test('admin access requests can be listed and reviewed in-app', async () => {
  const pending = {
    id: REQUEST_ID,
    applicant_union_id: 'on_applicant',
    applicant_name: '测试申请人',
    role_code: 'sales',
    role_name: '业务员',
    status: 'pending',
    reviewer_union_id: null,
    reviewer_name: null,
    reviewed_at: null,
    grant_status: null,
    feishu_message_id: null,
    created_at: new Date('2026-09-13T00:00:00.000Z'),
    updated_at: new Date('2026-09-13T00:00:00.000Z'),
  }
  const queries: string[] = []
  const pool = superAdminPool(async (sql) => {
    if (sql.includes('SELECT count(*)::text AS total FROM access_requests')) return { rows: [{ total: '1' }] }
    if (sql.includes('FROM access_requests') && sql.includes('ORDER BY')) return { rows: [pending] }
    if (sql.includes('FROM access_requests WHERE id')) return { rows: [pending] }
    throw new Error(`Unexpected query: ${sql}`)
  }, async (sql) => {
    queries.push(sql)
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] }
    if (sql.includes('UPDATE access_requests')) {
      return { rowCount: 1, rows: [{ ...pending, status: 'approved', reviewer_union_id: 'on_admin', reviewer_name: '管理员', grant_status: 'pending' }] }
    }
    if (sql.includes('INSERT INTO jobs')) return { rows: [] }
    throw new Error(`Unexpected query: ${sql}`)
  })
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool as never)
  const listed = await app.inject({ method: 'GET', url: '/api/admin/access-requests', headers })
  assert.equal(listed.statusCode, 200)
  assert.equal(listed.json().requests[0].applicantUnionId, 'on_applicant')
  assert.equal(listed.json().requests[0].status, 'pending')
  const reviewed = await app.inject({
    method: 'POST',
    url: `/api/admin/access-requests/${REQUEST_ID}/review`,
    headers,
    payload: { decision: 'approve' },
  })
  assert.equal(reviewed.statusCode, 200)
  assert.equal(reviewed.json().request.status, 'approved')
  assert.equal(queries.some((sql) => sql.includes('INSERT INTO jobs')), true)
  await app.close()
})

test('admin dead-letter retry rejects unretryable jobs', async () => {
  const clientQueries: string[] = []
  const pool = superAdminPool(async (sql) => {
    throw new Error(`Unexpected query: ${sql}`)
  }, async (sql) => {
    clientQueries.push(sql)
    if (sql.includes('FOR UPDATE OF j')) {
      return { rowCount: 1, rows: [{ id: 'job-id', job_type: 'feishu.quote.sync', last_error: 'RecordIdNotFound', outbox_id: null, record_id: 'rec123', quote_exists: false }] }
    }
    if (sql.includes('SELECT j.id FROM jobs j')) return { rows: [{ id: 'job-id' }] }
    return { rowCount: 1, rows: [] }
  })
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool as never)
  const response = await app.inject({
    method: 'POST',
    url: '/api/admin/jobs/00000000-0000-4000-8000-000000000001/retry',
    headers,
  })
  assert.equal(response.statusCode, 409)
  assert.equal(response.json().error, 'dead_letter_not_retryable')
  assert.equal(response.json().recommendation, 'archive_or_ignore')
  assert.equal(clientQueries.includes('COMMIT'), false)
  assert.equal(clientQueries.at(-1), 'ROLLBACK')
  await app.close()
})

test('admin settings list and update are limited to super administrators', async () => {
  const queries: string[] = []
  let storedValue = 2
  const pool = superAdminPool(async (sql, params) => {
    queries.push(sql)
    if (sql.includes('SELECT key, value FROM system_settings')) {
      return { rows: [{ key: 'sales_quote_urgent_daily_limit', value: storedValue }] }
    }
    if (sql.includes('SELECT value FROM system_settings')) return { rows: [{ value: storedValue }] }
    if (sql.includes('INSERT INTO system_settings')) {
      assert.equal(params?.[0], 'sales_quote_urgent_daily_limit')
      assert.equal(params?.[1], '3')
      storedValue = 3
      return { rows: [], rowCount: 1 }
    }
    if (sql.includes('INSERT INTO audit_logs')) return { rows: [], rowCount: 1 }
    throw new Error(`Unexpected query: ${sql}`)
  })
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool as never)
  const listed = await app.inject({ method: 'GET', url: '/api/admin/settings', headers })
  assert.equal(listed.statusCode, 200)
  assert.equal(listed.json().settings[0].key, 'sales_quote_urgent_daily_limit')
  assert.equal(listed.json().settings[0].label, '业务员每日可加急次数')
  assert.equal(listed.json().settings[0].value, 2)
  assert.equal(listed.json().settings[0].min, 0)
  assert.equal(listed.json().settings[0].max, 99)

  const saved = await app.inject({ method: 'PUT', url: '/api/admin/settings', headers, payload: { key: 'sales_quote_urgent_daily_limit', value: 3 } })
  assert.equal(saved.statusCode, 200)
  assert.equal(saved.json().ok, true)
  assert.equal(saved.json().value, 3)
  assert.equal(saved.json().settings[0].value, 3)
  assert.equal(queries.some((sql) => sql.includes('INSERT INTO system_settings')), true)
  assert.equal(queries.some((sql) => sql.includes("system_settings.update")), true)

  const invalid = await app.inject({ method: 'PUT', url: '/api/admin/settings', headers, payload: { key: 'sales_quote_urgent_daily_limit', value: 100 } })
  assert.equal(invalid.statusCode, 400)
  assert.equal(invalid.json().error, 'admin_setting_invalid')
  const unknown = await app.inject({ method: 'PUT', url: '/api/admin/settings', headers, payload: { key: 'unknown_key', value: 1 } })
  assert.equal(unknown.statusCode, 400)
  assert.equal(unknown.json().error, 'admin_setting_unknown')
  await app.close()
})

test('admin settings reject sales users', async () => {
  const pool = {
    query: async (sql: string) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_sales', name: '业务员', avatar_url: null, user_id: 'sales-id' }] }
      if (sql.includes('SELECT DISTINCT r.code') && sql.includes('JOIN permission_policies p')) return { rows: [] }
      throw new Error(`Unexpected query: ${sql}`)
    },
  } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const listed = await app.inject({ method: 'GET', url: '/api/admin/settings', headers })
  assert.equal(listed.statusCode, 403)
  assert.deepEqual(listed.json(), { error: 'operations_access_forbidden' })
  const saved = await app.inject({ method: 'PUT', url: '/api/admin/settings', headers, payload: { key: 'sales_quote_urgent_daily_limit', value: 3 } })
  assert.equal(saved.statusCode, 403)
  assert.deepEqual(saved.json(), { error: 'operations_access_forbidden' })
  await app.close()
})

test('admin scheduled tasks summarizes contact sync and maintenance jobs for super admins', async () => {
  const pool = superAdminPool(async (sql) => {
    if (sql.includes('WHERE job_type = $1')) {
      return {
        rows: [{
          id: 'contact-1',
          status: 'completed',
          available_at: new Date('2026-12-05T00:00:00Z'),
          completed_at: new Date('2026-12-05T00:01:00Z'),
          last_error: null,
          payload: { lastResult: { employed: 32, hired: 1, restored: 0, departed: 0, skipped: 0, updated: 2, supplierPurchasersCleared: 0 } },
          created_at: new Date('2026-12-05T00:00:00Z'),
        }],
      }
    }
    if (sql.includes('WHERE job_type = ANY($1::text[])')) {
      return {
        rows: [{
          job_type: 'ops.disk.retention',
          status: 'completed',
          available_at: new Date('2026-12-05T01:00:00Z'),
          completed_at: new Date('2026-12-05T01:00:05Z'),
          last_error: null,
          payload: { lastResult: { inboundPayloadsCleared: 10, completedJobsDeleted: 20, completedOutboxDeleted: 5 } },
          created_at: new Date('2026-12-05T01:00:00Z'),
        }],
      }
    }
    throw new Error(`Unexpected query: ${sql}`)
  })
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool as never)
  const response = await app.inject({ method: 'GET', url: '/api/admin/scheduled-tasks', headers })
  assert.equal(response.statusCode, 200)
  const tasks = response.json().tasks as Array<{ key: string; resultSummary: string | null }>
  assert.equal(tasks.length, 4)
  assert.match(tasks.find((item) => item.key === 'contact_sync')?.resultSummary ?? '', /在职 32 人/)
  assert.match(tasks.find((item) => item.key === 'disk_retention')?.resultSummary ?? '', /清理入站载荷 10 条/)
  await app.close()
})
