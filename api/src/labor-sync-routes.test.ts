import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import { buildApp } from './app.js'

const laborRow = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  production_quote_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  feishu_record_id: 'rec_labor',
  production_record_id: 'prod-1',
  fields: { 材质: 'S925', 款式: '吊坠' },
  supplier_name: null,
  labor_type: '原始工费',
  labor_status: '报价处理',
  contract_status: '未下发',
  quoter_union_id: 'on_test',
  quoter_name: '测试用户',
  purchaser_union_id: null,
  purchaser_name: null,
  final_amount: null,
  final_price: null,
  final_plate_fee: null,
  sync_status: 'synced',
  updated_at: '2026-09-17T00:00:00.000Z',
  created_at: '2026-09-17T00:00:00.000Z',
}

const sourceLabor = {
  ...laborRow,
  id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  production_quote_id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  feishu_record_id: 'recvSource001',
  fields: {
    材质: 'S925',
    款式: '吊坠',
    SKU: 'APE158-14K',
    客户名称: '同步源客户',
    倒模重量: '8.5g',
    生产要求: '耳饰',
  },
  updated_at: '2026-09-16T02:00:00.000Z',
  created_at: '2026-09-16T01:00:00.000Z',
}

function sessionRow(role: string | null, actingAsRole: string | null = null) {
  return { union_id: 'on_test', name: '测试用户', avatar_url: null, user_id: 'user-id', acting_as_role: actingAsRole }
}

function mockPool(options: {
  role: string
  actingAsRole?: string | null
  labor?: typeof laborRow | null
  labors?: Array<typeof laborRow>
  capturedSql?: string[]
  capturedWrites?: Array<{ sql: string; params?: unknown[] }>
  candidates?: Array<Record<string, unknown>>
  sourceLabor?: typeof sourceLabor | null
  detailRows?: unknown[]
  payload?: unknown
}) {
  const capturedSql = options.capturedSql ?? []
  const labors = options.labors ?? [
    ...(options.labor === null ? [] : [options.labor ?? laborRow]),
    ...(options.sourceLabor ? [options.sourceLabor] : []),
  ]
  const query = async (sql: string, params?: unknown[]) => {
    options.capturedWrites?.push({ sql, params })
    if (sql.includes('AS source_visible')) return { rows: [{ source_visible: true, notes: [] }] }
    if (sql.includes('FROM auth_sessions')) return { rows: [sessionRow(options.role, options.actingAsRole ?? null)] }
    if (sql.includes('FROM role_assignments')) return { rows: options.role ? [{ code: options.role }] : [] }
    if (sql.includes('SELECT COUNT(*)::text AS total')) {
      capturedSql.push(sql)
      return { rows: [{ total: String(options.candidates?.length ?? 0) }] }
    }
    if (sql.includes('OFFSET')) {
      capturedSql.push(sql)
      return { rows: options.candidates ?? [] }
    }
    if (sql.includes('FOR UPDATE OF pq, l')) {
      const found = labors.find((item) => item.production_quote_id === params?.[0] && item.id === params?.[1])
      return { rows: found ? [{
        payload: options.payload ?? { fields: found.fields },
        labor_status: found.labor_status, quoter_union_id: found.quoter_union_id,
      }] : [] }
    }
    if (sql.includes('SELECT pq.payload FROM labor_fee_confirmations')) {
      const found = labors.find(item => item.id === params?.[0])
      return { rows: found ? [{ payload: { fields: found.fields } }] : [] }
    }
    if (sql.includes('SELECT l.production_quote_id')) {
      const found = labors.find(item => item.id === params?.[0])
      return { rows: found ? [{ production_quote_id: found.production_quote_id }] : [] }
    }
    if (sql.includes('FROM labor_fee_confirmations')) {
      const id = String(params?.[0] ?? '')
      const found = labors.find((item) => item.id === id || item.feishu_record_id === id)
      return { rows: found ? [found] : [] }
    }
    if (sql.includes('FROM labor_detail_sets') && sql.includes('FOR UPDATE')) return { rows: [] }
    if (sql.includes('FROM labor_detail_sets')) {
      return { rows: options.detailRows ? [{ rows: options.detailRows }] : [], rowCount: options.detailRows?.length ? 1 : 0 }
    }
    if (sql.includes('FROM silver_price_periods')) return { rows: [] }
    if (sql.includes('SELECT payload FROM production_quotes')) {
      return { rows: [{ payload: options.payload ?? { fields: { 材质: 'S925', 款式: '吊坠', 倒模重量: '1' } } }] }
    }
    if (sql.includes('COALESCE(MAX(version)')) return { rows: [{ version: 1 }] }
    if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: 'outbox-1' }] }
    return { rows: [], rowCount: 1 }
  }
  return {
    query,
    connect: async () => ({ query, release() {} }),
  } as never
}

test('registers labor sync routes next to other labor routes', () => {
  const source = fs.readFileSync(new URL('./labor-sync-routes.ts', import.meta.url), 'utf8')
  const appSource = fs.readFileSync(new URL('./app.ts', import.meta.url), 'utf8')
  assert.match(source, /\/api\/labor-fee-confirmations\/:recordId\/sync-candidates/)
  assert.match(source, /\/api\/labor-fee-confirmations\/:recordId\/sync-preview/)
  assert.match(source, /\/api\/labor-fee-confirmations\/batch-sync\/preview/)
  assert.match(source, /\/api\/labor-fee-confirmations\/:recordId\/sync-apply/)
  assert.match(source, /laborSyncCandidateExpressions\[sortField\]/)
  assert.match(source, /loadLaborSyncSourceRows/)
  assert.match(source, /laborSyncCandidateFromSql/)
  assert.match(source, /applyLaborVisibility/)
  assert.match(source, /l\.id <> \$3::uuid/)
  assert.doesNotMatch(source, /getQuoteByIdOrFeishu/)
  assert.match(fs.readFileSync(new URL('./labor-sync-apply.ts', import.meta.url), 'utf8'), /labor\.detail\.save/)
  assert.doesNotMatch(fs.readFileSync(new URL('./labor-sync-apply.ts', import.meta.url), 'utf8'), /sync_status = 'pending'/)
  assert.match(fs.readFileSync(new URL('./labor-sync-utils.ts', import.meta.url), 'utf8'), /laborSyncCandidateFromSql = laborFromSql/)
  assert.match(fs.readFileSync(new URL('./labor-sync-utils.ts', import.meta.url), 'utf8'), /'多维表格记录 ID': `COALESCE\(pq\.feishu_record_id, ''\)`/)
  assert.match(fs.readFileSync(new URL('./labor-sync-utils.ts', import.meta.url), 'utf8'), /'系统 ID': `COALESCE\(\$\{businessRecordIdSql\('labor', 'l\.id'\)\}, ''\)`/)
  assert.match(fs.readFileSync(new URL('./labor-list-query.ts', import.meta.url), 'utf8'), /labor_fee_confirmations l/)
  assert.match(appSource, /registerLaborSyncRoutes/)
  assert.doesNotMatch(fs.readFileSync(new URL('./new-quote-workspaces.ts', import.meta.url), 'utf8'), /sync-candidates/)
})

test('labor sync candidates list exact material and style and search labor record id', async () => {
  const capturedSql: string[] = []
  const pool = mockPool({
    role: 'quoter',
    capturedSql,
    candidates: [{
      id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      feishu_record_id: 'recvvsPkse3YQI',
      labor_status: '报价处理',
      created_at: new Date('2026-09-15T01:00:00.000Z'),
      updated_at: new Date('2026-09-15T02:00:00.000Z'),
      payload: { fields: { SKU: 'APE158-14K', 客户名称: '', 生产要求: '耳饰', 材质: 'S925', 款式: '耳钉' } },
    }],
  })
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }), pool)
  const response = await app.inject({
    method: 'GET',
    url: '/api/labor-fee-confirmations/rec_labor/sync-candidates?page=1&pageSize=20&sortField=%E6%9C%80%E5%90%8E%E4%BF%AE%E6%94%B9&sortDirection=desc&query=recvvsPkse3YQI',
    headers: { cookie: 'test_session=session-test' },
  })
  assert.equal(response.statusCode, 200)
  const body = response.json() as { candidates?: Array<{ recordId?: string; customer?: string }> }
  assert.equal(body.candidates?.[0]?.recordId, 'recvvsPkse3YQI')
  assert.equal(body.candidates?.[0]?.customer, 'APE158-14K')
  assert.ok(capturedSql.length >= 2)
  for (const sql of capturedSql) {
    assert.match(sql, /FROM labor_fee_confirmations l/)
    assert.match(sql, /l\.id <> \$3::uuid/)
    assert.match(sql, /pq\.feishu_record_id/)
    assert.doesNotMatch(sql, /LOWER\(CONCAT_WS\(' ', l\.id::text|LOWER\(CONCAT_WS\(' ', q\.id::text/)
    assert.match(sql, /aibj_workspace_field_text\(pq\.payload #> '\{fields,SKU\}'\)/)
    assert.doesNotMatch(sql, /q\.payload #>> '\{fields,材质\}' = \$1/)
    assert.match(sql, / END\) = \$1 AND/)
    assert.doesNotMatch(sql, / END\) IN \(/)
  }
  await app.close()
})

test('labor sync candidates reject boss and missing material/style', async () => {
  const bossApp = await buildApp(
    loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }),
    mockPool({ role: 'boss', labor: { ...laborRow, labor_status: '老板审核' } }),
  )
  const bossResponse = await bossApp.inject({
    method: 'GET',
    url: '/api/labor-fee-confirmations/rec_labor/sync-candidates',
    headers: { cookie: 'test_session=session-test' },
  })
  assert.equal(bossResponse.statusCode, 403)
  assert.equal((bossResponse.json() as { error?: string }).error, 'labor_sync_forbidden')
  await bossApp.close()

  const emptyStyleApp = await buildApp(
    loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }),
    mockPool({ role: 'quoter', labor: { ...laborRow, fields: { 材质: 'S925', 款式: '' } } }),
  )
  const emptyStyleResponse = await emptyStyleApp.inject({
    method: 'GET',
    url: '/api/labor-fee-confirmations/rec_labor/sync-candidates',
    headers: { cookie: 'test_session=session-test' },
  })
  assert.equal(emptyStyleResponse.statusCode, 409)
  assert.equal((emptyStyleResponse.json() as { error?: string }).error, 'labor_sync_material_style_mismatch')
  await emptyStyleApp.close()
})

test('labor sync preview copies matching rows and casting weight, and rejects material mismatch', async () => {
  const okApp = await buildApp(
    loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }),
    mockPool({
      role: 'quoter',
      sourceLabor,
      detailRows: [
        { id: 's-stone', groupKey: '石头明细', sourceType: 'custom', unitPrice: '7' },
        { id: 's-cast', groupKey: '倒模费', sourceType: 'custom', unitPrice: '12' },
      ],
    }),
  )
  const okResponse = await okApp.inject({
    method: 'POST',
    url: '/api/labor-fee-confirmations/rec_labor/sync-preview',
    headers: { cookie: 'test_session=session-test', 'content-type': 'application/json' },
    payload: { sourceRecordId: 'recvSource001' },
  })
  assert.equal(okResponse.statusCode, 200)
  const body = okResponse.json() as { castingWeight?: string | null; rows?: Array<{ id?: string }> }
  assert.equal(body.castingWeight, '8.5')
  assert.deepEqual((body.rows ?? []).map((row) => row.id), ['s-stone', 's-cast'])
  await okApp.close()

  const mismatchApp = await buildApp(
    loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }),
    mockPool({
      role: 'quoter',
      sourceLabor: { ...sourceLabor, fields: { ...sourceLabor.fields, 材质: '铜' } },
    }),
  )
  const mismatchResponse = await mismatchApp.inject({
    method: 'POST',
    url: '/api/labor-fee-confirmations/rec_labor/sync-preview',
    headers: { cookie: 'test_session=session-test', 'content-type': 'application/json' },
    payload: { sourceRecordId: 'recvSource001' },
  })
  assert.equal(mismatchResponse.statusCode, 409)
  assert.equal((mismatchResponse.json() as { error?: string }).error, 'labor_sync_material_style_mismatch')
  await mismatchApp.close()
})

test('labor batch sync preview requires the same material and style on every syncable labor', async () => {
  const laborB = {
    ...laborRow,
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    feishu_record_id: 'rec_labor_b',
    fields: { 材质: 'S925', 款式: '吊坠', SKU: 'SKU-B', 客户名称: '客户B' },
  }
  const okApp = await buildApp(
    loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }),
    mockPool({
      role: 'quoter',
      labors: [
        { ...laborRow, fields: { ...laborRow.fields, SKU: 'SKU-A', 客户名称: '客户A' } },
        laborB,
      ],
    }),
  )
  const okResponse = await okApp.inject({
    method: 'POST',
    url: '/api/labor-fee-confirmations/batch-sync/preview',
    headers: { cookie: 'test_session=session-test', 'content-type': 'application/json' },
    payload: { recordIds: ['rec_labor', 'rec_labor_b'] },
  })
  assert.equal(okResponse.statusCode, 200)
  const body = okResponse.json() as { candidateRecordId?: string; material?: string; style?: string; targets?: Array<{ recordId?: string; item?: string }> }
  assert.equal(body.candidateRecordId, 'rec_labor')
  assert.equal(body.material, 'S925')
  assert.equal(body.style, '吊坠')
  assert.deepEqual((body.targets ?? []).map((target) => target.recordId), ['rec_labor', 'rec_labor_b'])
  assert.equal(body.targets?.[1]?.item, 'SKU-B')
  await okApp.close()

  const mixedApp = await buildApp(
    loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }),
    mockPool({
      role: 'quoter',
      labors: [laborRow, { ...laborB, fields: { ...laborB.fields, 材质: '铜' } }],
    }),
  )
  const mixedResponse = await mixedApp.inject({
    method: 'POST',
    url: '/api/labor-fee-confirmations/batch-sync/preview',
    headers: { cookie: 'test_session=session-test', 'content-type': 'application/json' },
    payload: { recordIds: ['rec_labor', 'rec_labor_b'] },
  })
  assert.equal(mixedResponse.statusCode, 409)
  assert.equal((mixedResponse.json() as { error?: string }).error, 'labor_batch_sync_material_style_mismatch')
  await mixedApp.close()

  const statusApp = await buildApp(
    loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }),
    mockPool({ role: 'quoter', labor: { ...laborRow, labor_status: '老板审核' } }),
  )
  const statusResponse = await statusApp.inject({
    method: 'POST',
    url: '/api/labor-fee-confirmations/batch-sync/preview',
    headers: { cookie: 'test_session=session-test', 'content-type': 'application/json' },
    payload: { recordIds: ['rec_labor'] },
  })
  assert.equal(statusResponse.statusCode, 409)
  assert.equal((statusResponse.json() as { error?: string }).error, 'labor_batch_sync_material_style_mismatch')
  await statusApp.close()
})

test('labor batch sync preview rejects boss', async () => {
  const app = await buildApp(
    loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }),
    mockPool({ role: 'boss', labor: { ...laborRow, labor_status: '报价处理' } }),
  )
  const response = await app.inject({
    method: 'POST',
    url: '/api/labor-fee-confirmations/batch-sync/preview',
    headers: { cookie: 'test_session=session-test', 'content-type': 'application/json' },
    payload: { recordIds: ['rec_labor'] },
  })
  assert.equal(response.statusCode, 403)
  assert.equal((response.json() as { error?: string }).error, 'labor_sync_forbidden')
  await app.close()
})

test('labor sync apply persists matching rows and numeric casting weight locally', async () => {
  const capturedWrites: Array<{ sql: string; params?: unknown[] }> = []
  const app = await buildApp(
    loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }),
    mockPool({
      role: 'quoter',
      sourceLabor,
      detailRows: [
        { id: 's-stone', groupKey: '石头明细', sourceType: 'custom', unitPrice: '7' },
        { id: 's-cast', groupKey: '倒模费', sourceType: 'custom', unitPrice: '12' },
      ],
      capturedWrites,
    }),
  )
  const response = await app.inject({
    method: 'POST',
    url: '/api/labor-fee-confirmations/rec_labor/sync-apply',
    headers: { cookie: 'test_session=session-test', 'content-type': 'application/json' },
    payload: { sourceRecordId: 'recvSource001' },
  })
  assert.equal(response.statusCode, 200)
  assert.equal((response.json() as { ok?: boolean }).ok, true)
  const detailInsert = capturedWrites.find((item) => item.sql.includes('INSERT INTO labor_detail_sets'))
  assert.equal(Boolean(detailInsert), true)
  assert.match(String(detailInsert?.params?.[2]), /s-stone/)
  assert.match(String(detailInsert?.params?.[2]), /s-cast/)
  const quoteUpdate = capturedWrites.find((item) => item.sql.includes('UPDATE production_quotes SET payload'))
  assert.equal(Boolean(quoteUpdate), true)
  assert.doesNotMatch(quoteUpdate?.sql ?? '', /sync_status/)
  const payload = quoteUpdate?.params?.[1] as { fields?: Record<string, unknown> }
  assert.equal(payload.fields?.倒模重量, '8.5')
  assert.equal('半成品重量' in (payload.fields ?? {}), true)
  const save = capturedWrites.find((item) => item.sql.includes('INSERT INTO labor_save_records'))
  assert.equal(save?.params?.[3], 'labor.detail.save')
  await app.close()
})

test('labor sync apply rejects boss and mismatched source material', async () => {
  const bossApp = await buildApp(
    loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }),
    mockPool({ role: 'boss', labor: { ...laborRow, labor_status: '报价处理' } }),
  )
  const bossResponse = await bossApp.inject({
    method: 'POST',
    url: '/api/labor-fee-confirmations/rec_labor/sync-apply',
    headers: { cookie: 'test_session=session-test', 'content-type': 'application/json' },
    payload: { sourceRecordId: 'recvSource001' },
  })
  assert.equal(bossResponse.statusCode, 403)
  assert.equal((bossResponse.json() as { error?: string }).error, 'labor_sync_forbidden')
  await bossApp.close()

  const mismatchApp = await buildApp(
    loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'test_session' }),
    mockPool({
      role: 'quoter',
      sourceLabor: { ...sourceLabor, fields: { ...sourceLabor.fields, 材质: '铜' } },
    }),
  )
  const mismatchResponse = await mismatchApp.inject({
    method: 'POST',
    url: '/api/labor-fee-confirmations/rec_labor/sync-apply',
    headers: { cookie: 'test_session=session-test', 'content-type': 'application/json' },
    payload: { sourceRecordId: 'recvSource001' },
  })
  assert.equal(mismatchResponse.statusCode, 409)
  assert.equal((mismatchResponse.json() as { error?: string }).error, 'labor_sync_material_style_mismatch')
  await mismatchApp.close()
})
