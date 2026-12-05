import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import { buildApp } from './app.js'

const payload = {
  style: '戒指', material: 'S925', urgency: '紧急', orderQuantity: '0', expectedQuantity: '200',
  needsCadConfirmation: false, needsMold: true, customerVersionFee: '0', quoteDetails: '报价说明', remark: '普通备注',
  supplierUnitPrice: '0', confirmedLaborFee: '6.5', supplierNote: '内部供应商说明', gramWeight: '1.2', castingWeight: '2.3', importedTotal: '原表参考数值',
  customerLogos: [{ asset_id: 'logo-1', name: 'logo.png', contentType: 'image/png' }],
  dxfFiles: [{ asset_id: 'dxf-1', name: 'drawing.dxf', contentType: 'application/dxf' }],
  packagingImages: [{ asset_id: 'pack-1', name: 'pack.png', contentType: 'image/png' }],
  cadImages: [{ asset_id: 'cad-1', name: 'cad.png', contentType: 'image/png' }],
  sampleImages: [{ asset_id: 'sample-1', name: 'sample.png', contentType: 'image/png' }],
  moldImages: [{ asset_id: 'mold-1', name: 'mold.mp4', contentType: 'video/mp4' }],
  unrelatedSecret: 'must-not-leak',
}

async function fixture(role: string, value: unknown = payload, rowValues: Record<string, unknown> = {}) {
  const queries: string[] = []
  const pool = { query: async (sql: string) => {
    queries.push(sql)
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_user', name: '测试用户', user_id: 'user-id', gray_enabled: true }] }
    if (sql.includes('FROM role_assignments')) return { rows: [{ code: role }] }
    if (sql.includes('SELECT po.id, po.feishu_record_id')) return { rows: [{
      id: 'order-1', create_method: 'manual', order_type: '大货', workflow_status: '待确认供应商',
      list_payload: value, product_images: [], created_at: '2026-10-26T00:00:00Z',
      ...rowValues,
    }] }
    if (sql.includes('SELECT COUNT(*)')) return { rows: [{ count: '1' }] }
    return { rows: [] }
  } } as never
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const get = (query = '') => app.inject({ method: 'GET', url: '/api/production-workspace' + query, headers: { cookie: 'test_session=test' } })
  return { app, get, queries }
}

test('timestamps use production record times and support date filters and chronological sorting', async () => {
  const { app, get, queries } = await fixture('sales', payload, { updated_at: '2026-11-07T08:12:34Z' })
  try {
    const filters = encodeURIComponent(JSON.stringify([{ field: 'updatedAt', values: ['2026-11-07'], operator: 'equals' }]))
    const response = await get('?sortField=updatedAt&sortDirection=desc&columnFilters=' + filters)
    assert.equal(response.statusCode, 200, response.body)
    const body = response.json()
    assert.equal(body.records[0].createdAt, '2026-10-26T00:00:00Z')
    assert.equal(body.records[0].updatedAt, '2026-11-07T08:12:34Z')
    assert(body.columnFilterFields.some((field: { field: string; type: string }) => field.field === 'updatedAt' && field.type === 'date'))
    const listSql = queries.find((sql) => sql.includes('SELECT po.id, po.feishu_record_id'))!
    assert.match(listSql, /po\.updated_at::text/)
    assert.match(listSql, /po\.updated_at DESC NULLS LAST/)
  } finally { await app.close() }
})

test('list exposes all creation values including zero, false and attachment links without raw payload', async () => {
  const { app, get } = await fixture('super_admin')
  try {
    const response = await get()
    assert.equal(response.statusCode, 200, response.body)
    const record = response.json().records[0]
    for (const key of ['style', 'material', 'urgency', 'orderQuantity', 'expectedQuantity', 'customerVersionFee', 'quoteDetails', 'remark', 'supplierUnitPrice', 'gramWeight', 'castingWeight', 'importedTotal'] as const) assert.equal(record[key], payload[key], key)
    assert.equal(Object.hasOwn(record, 'supplierNote'), false)
    assert.equal(response.json().columnFilterFields.some((field: { field: string }) => field.field === 'supplierNote'), false)
    for (const suffix of ['', '&idsOnly=true']) {
      const filters = encodeURIComponent(JSON.stringify([{ field: 'supplierNote', values: ['旧说明'] }]))
      assert.equal((await get('?columnFilters=' + filters + suffix)).statusCode, 403)
      assert.equal((await get('?sortField=supplierNote' + suffix)).statusCode, 403)
    }
    assert.equal(record.needsCadConfirmation, false)
    assert.equal(record.needsMold, true)
    for (const slot of ['customerLogos', 'dxfFiles', 'packagingImages', 'cadImages', 'sampleImages', 'moldImages']) {
      assert.equal(record[slot].length, 1, slot)
      assert.match(record[slot][0].url, /\/api\/production-workspace\/order-1\/images\//)
    }
    assert.doesNotMatch(response.body, /must-not-leak|unrelatedSecret|"list_payload"/)
  } finally { await app.close() }
})

test('list preserves the independently saved currency when sale price is empty', async () => {
  const { app, get } = await fixture('sales', payload, { sale_price: null, sale_currency: 'EUR' })
  try {
    const response = await get()
    assert.equal(response.statusCode, 200, response.body)
    assert.equal(response.json().records[0].saleCurrency, 'EUR')
    assert.equal(response.json().records[0].salePrice, null)
    for (const slot of ['sampleImages', 'moldImages']) assert.equal(response.json().records[0][slot].length, 1)
  } finally { await app.close() }
})

test('supplier list marks only choices that actually block the same-owner submission', async (t) => {
  for (const [name, owner, values, missing] of [
    ['missing', 'on_user', { workflowChoicesDeferred: true, needsMold: true }, ['是否需要提供产品影像']],
    ['saved false', 'on_user', { workflowChoicesDeferred: true, needsProductImages: false, needsMold: false }, undefined],
    ['legacy', 'on_user', {}, undefined],
    ['different owner', 'on_other', { workflowChoicesDeferred: true }, undefined],
  ] as const) await t.test(name, async () => {
    const { app, get, queries } = await fixture('super_admin', { orderQuantity: 0, ...values }, { salesperson_union_id: 'on_user', handler_union_id: owner })
    try {
      const response = await get()
      assert.equal(response.statusCode, 200, response.body)
      const record = response.json().records[0]
      assert.deepEqual(record.supplierMissingDetails, missing)
      assert.equal(record.orderQuantity, '0')
      assert(queries.some((sql) => sql.includes("'workflowChoicesDeferred', po.payload->'workflowChoicesDeferred'")))
    } finally { await app.close() }
  })
})

test('sales never receive procurement fields or candidates and cannot filter/sort them, including idsOnly', async () => {
  const { app, get } = await fixture('sales')
  try {
    const response = await get()
    assert.equal(response.statusCode, 200, response.body)
    const body = response.json()
    for (const field of ['supplierUnitPrice', 'supplierNote', 'importedTotal']) {
      assert.equal(Object.hasOwn(body.records[0], field), false, field)
      assert.equal(body.columnFilterFields.some((item: { field: string }) => item.field === field), false)
      for (const suffix of ['', '&idsOnly=true']) {
        const filters = encodeURIComponent(JSON.stringify([{ field, values: ['1'] }]))
        assert.equal((await get('?columnFilters=' + filters + suffix)).statusCode, 403, field)
        assert.equal((await get('?sortField=' + field + suffix)).statusCode, 403, field)
      }
    }
    assert.equal(body.records[0].remark, '普通备注')
    assert.doesNotMatch(response.body, /内部供应商说明|原表参考数值|must-not-leak/)
  } finally { await app.close() }
})

test('new scalar fields support server filtering/sorting with the existing visible record scope', async () => {
  const { app, get, queries } = await fixture('order_follower')
  try {
    for (const field of ['style', 'material', 'urgency', 'orderQuantity', 'customerVersionFee', 'supplierUnitPrice', 'needsMold', 'quoteDetails', 'sampleImages', 'moldImages']) {
      queries.length = 0
      const filter = ['sampleImages', 'moldImages'].includes(field) ? { field, values: [], empty: 'not_empty' } : { field, values: [field === 'needsMold' ? '是' : '1'] }
      const filters = encodeURIComponent(JSON.stringify([filter]))
      const response = await get('?sortField=' + field + '&sortDirection=asc&columnFilters=' + filters)
      assert.equal(response.statusCode, 200, response.body)
      const listSql = queries.find((sql) => sql.includes('SELECT po.id, po.feishu_record_id'))!
      assert.match(listSql, /ASC NULLS LAST/)
      assert.match(listSql, /handler_union_id/)
    }
  } finally { await app.close() }
})

for (const role of ['super_admin', 'quoter', 'sales', 'design_dev', 'order_follower', 'production_reader']) {
  test('creation labor fee is hidden from production lists and query metadata for ' + role, async () => {
    const { app, get, queries } = await fixture(role)
    try {
      const response = await get()
      assert.equal(response.statusCode, 200, response.body)
      assert.equal(Object.hasOwn(response.json().records[0], 'confirmedLaborFee'), false)
      assert.equal(response.json().columnFilterFields.some((field: { field: string }) => field.field === 'confirmedLaborFee'), false)
      assert.doesNotMatch(queries.find((sql) => sql.includes('SELECT po.id, po.feishu_record_id'))!, /'confirmedLaborFee'/)
      for (const suffix of ['', '&idsOnly=true']) {
        const filters = encodeURIComponent(JSON.stringify([{ field: 'confirmedLaborFee', values: ['6.5'] }]))
        assert.equal((await get('?columnFilters=' + filters + suffix)).statusCode, 400)
        assert.equal((await get('?sortField=confirmedLaborFee' + suffix)).statusCode, 400)
      }
    } finally { await app.close() }
  })
}

test('quoter list omits a retired creation labor fee even when it is zero', async () => {
  const { app, get } = await fixture('quoter', { ...payload, confirmedLaborFee: 0 })
  try {
    const response = await get()
    assert.equal(response.statusCode, 200, response.body)
    assert.equal(Object.hasOwn(response.json().records[0], 'confirmedLaborFee'), false)
    assert.equal(response.json().permissions.canSeeConfirmedLaborFee, true)
  } finally { await app.close() }
})
