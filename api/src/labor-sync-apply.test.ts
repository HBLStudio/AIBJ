import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import { applyLaborSyncFromSource } from './labor-sync-apply.js'
import type { LaborQueryRow, WorkspaceRole } from './labor-workspace-access.js'

const initialFields = { 材质: 'S925', 款式: '吊坠', 倒模重量: '1', 半成品重量: '1', 关联报价ID: 'old-related', 规格: '链长：10cm' }
const initialRow = {
  id: 'labor-target', production_quote_id: 'pq-target', labor_status: '报价处理',
  quoter_union_id: 'actor-union', fields: initialFields,
} as LaborQueryRow

function fixture(options: {
  status?: string | null
  quoter?: string | null
  deleted?: 'pq' | 'l'
  fields?: Record<string, unknown>
  relatedFields?: Record<string, unknown>
  detailVersion?: number | null
  failSave?: boolean
  sourceId?: string
} = {}) {
  const payload = { marker: 'keep', fields: { ...initialFields, ...options.fields } }
  const state = { payload, snapshot: { fields: payload.fields }, rows: [{ id: 'old-row' }], version: options.detailVersion === undefined ? 7 : options.detailVersion, saves: [] as unknown[][], notes: [] as unknown[][] }
  const before = structuredClone(state)
  const calls: Array<{ sql: string; params: unknown[] }> = []
  let inTransaction = false
  let released = false
  const query = async (sql: string, params: unknown[] = []) => {
    calls.push({ sql, params })
    if (sql === 'BEGIN') { inTransaction = true; return { rows: [] } }
    if (sql === 'ROLLBACK') { Object.assign(state, structuredClone(before)); inTransaction = false; return { rows: [] } }
    if (sql === 'COMMIT') { inTransaction = false; return { rows: [] } }
    if (sql.includes('FROM role_assignments')) return { rows: [...input.roles].map(code => ({ code })) }
    if (sql.includes('SELECT l.production_quote_id')) return { rows: [{ production_quote_id: 'pq-source' }] }
    if (sql.includes('SELECT pq.id FROM production_quotes')) return { rows: [] }
    if (sql.includes('SELECT pq.payload FROM labor_fee_confirmations')) return { rows: [{ payload: { fields: {} } }] }
    if (sql.includes('SELECT DISTINCT po.id')) return { rows: [{ id: 'production-order' }] }
    if (sql.includes('pg_advisory_xact_lock') || sql.includes('FROM production_orders WHERE id = $1 FOR UPDATE')) return { rows: [] }
    if (sql.includes('FOR UPDATE OF pq, l')) {
      const hidden = options.deleted && sql.includes(`${options.deleted}.deleted_at IS NULL`)
      const quoter = options.quoter === undefined ? 'actor-union' : options.quoter
      const invisible = sql.includes('pq.effective_quoter_union_id = $3') && quoter !== params[2]
      return { rows: hidden || invisible ? [] : [{
        payload: state.payload, labor_status: options.status === undefined ? '报价处理' : options.status,
        quoter_union_id: quoter,
      }] }
    }
    if (sql.includes('FROM quotes q')) {
      const relatedId = (params[0] as string[])[0]
      return { rows: [{ feishu_record_id: relatedId, payload: { fields: options.relatedFields ?? {} } }] }
    }
    if (sql.includes('FROM labor_detail_sets')) return { rows: state.version === null ? [] : [{ version: state.version, rows: state.rows }] }
    if (sql.includes('INSERT INTO labor_detail_sets')) {
      state.version = Number(params[1])
      state.rows = JSON.parse(String(params[2]))
      return { rows: [] }
    }
    if (sql.includes('SELECT payload FROM production_quotes')) return { rows: [{ payload: state.payload }] }
    if (sql.includes('UPDATE production_quotes SET payload')) { state.payload = params[1] as typeof payload; return { rows: [] } }
    if (sql.includes('UPDATE labor_fee_confirmations SET snapshot')) {
      state.snapshot = JSON.parse(String(params[1]))
      return { rows: [] }
    }
    if (sql.includes('INSERT INTO labor_comments')) { state.notes.push(params); return { rows: [{ id: 'copied-note' }] } }
    if (sql.includes('AS source_visible')) return { rows: [{ source_visible: true, notes: [{
      id: 'note-original', origin_type: 'labor', origin_id: options.sourceId ?? 'labor-source',
      source_key: null, author_union_id: 'source-author', author_name: '报价员',
      body: '保留备注', comment_type: 'quoter_note', asset_ids: [],
    }] }] }
    if (sql.includes('SELECT pq.feishu_record_id')) return { rows: [{ feishu_record_id: null }] }
    if (sql.includes('COALESCE(MAX(version)')) return { rows: [{ version: 3 }] }
    if (sql.includes('INSERT INTO labor_save_records')) {
      if (options.failSave) throw new Error('save_record_unavailable')
      state.saves.push(params)
      return { rows: [] }
    }
    throw new Error(`Unexpected SQL: ${sql}`)
  }
  const pool = {
    query: async (sql: string, params: unknown[]) => {
      assert.equal(inTransaction, false, 'must not acquire a pool connection while holding the transaction client')
      return query(sql, params)
    },
    connect: async () => ({ query, release() { released = true } }),
  } as unknown as Pool
  const input: Parameters<typeof applyLaborSyncFromSource>[1] = {
    session: { userId: 'user-id', unionId: 'actor-union' },
    roles: new Set(['quoter']),
    row: initialRow,
    material: 'S925', style: '吊坠',
    sourceFields: {},
    sourceRows: [{ id: 'source-stone', groupKey: '石头明细', sourceType: 'custom', unitPrice: '7' }],
    sourceId: options.sourceId ?? 'labor-source',
    noteViewer: { unionId: 'actor-union', canReadAllPrivate: false, isBoss: false },
  }
  return { pool, input, state, before, calls, released: () => released }
}

for (const [label, options, error] of [
  ['submitted for approval', { status: '老板审核' }, 'labor_status_changed'],
  ['approved', { status: '审核通过' }, 'labor_status_changed'],
  ['returned to follower', { status: '退回跟单' }, 'labor_status_changed'],
  ['missing status', { status: null }, 'labor_status_changed'],
  ['reassigned by union_id', { quoter: 'other-union' }, 'labor_status_changed'],
  ['unassigned', { quoter: null }, 'labor_status_changed'],
  ['production quote deleted', { deleted: 'pq' }, 'labor_status_changed'],
  ['labor deleted', { deleted: 'l' }, 'labor_status_changed'],
  ['material changed', { fields: { 材质: '铜' } }, 'labor_sync_material_style_mismatch'],
  ['style changed', { fields: { 款式: '戒指' } }, 'labor_sync_material_style_mismatch'],
  ['missing material and style', { fields: { 材质: '', 款式: '' } }, 'labor_sync_material_style_mismatch'],
] as const) {
  test(`sync refuses target ${label} after initial authorization, without writes`, async () => {
    const f = fixture(options)
    await assert.rejects(applyLaborSyncFromSource(f.pool, f.input), { message: error })
    assert.deepEqual(f.state, f.before)
    assert.equal(f.calls.some(({ sql }) => /^(INSERT|UPDATE)/.test(sql)), false)
    assert.equal(f.calls.at(-1)?.sql, 'ROLLBACK')
    assert.equal(f.released(), true)
  })
}

test('sync locks production order, target and then details, using current payload for calculation and audit', async () => {
  const f = fixture({ fields: { 倒模重量: '10', 最新字段: '保留', 规格: '链长：40cm' } })
  f.input.sourceRows = [{ id: 'chain', groupKey: '链条明细', sourceType: 'custom', fieldValues: { unitWeight: '10', unit: 'm' } }]
  await applyLaborSyncFromSource(f.pool, f.input)
  const index = (text: string) => f.calls.findIndex(({ sql }) => sql.includes(text))
  assert.ok(index('FROM production_orders WHERE id = $1 FOR UPDATE') >= 0)
  assert.ok(index('FROM production_orders WHERE id = $1 FOR UPDATE') < index('FOR UPDATE OF pq, l'))
  assert.ok(index('FOR UPDATE OF pq, l') < index('FROM labor_detail_sets'))
  assert.equal(f.state.version, 8)
  assert.equal(f.state.payload.fields.半成品重量, '4')
  assert.equal(f.state.payload.fields.倒模重量, '10')
  assert.equal(f.state.payload.fields.关联报价ID, 'old-related')
  assert.equal(f.state.payload.marker, 'keep')
  assert.equal((f.state.payload.fields as Record<string, unknown>).最新字段, '保留')
  assert.deepEqual(f.state.snapshot.fields, f.state.payload.fields)
  assert.deepEqual(f.calls.filter(({ sql }) => sql.includes('FROM quotes q')).map(({ params }) => params[0]), [['old-related']])
  assert.equal(f.state.notes.length, 1)
  assert.equal(f.state.notes[0][2], 'source-author')
  assert.equal(f.state.saves.length, 1)
  assert.equal(f.state.saves[0][3], 'labor.detail.save')
  assert.deepEqual(f.state.saves[0][5], { rows: [{ id: 'old-row' }], 半成品重量: '1', 倒模重量: '10' })
  assert.equal((f.state.saves[0][6] as { copiedNotes: number }).copiedNotes, 1)
  assert.equal(f.calls.at(-1)?.sql, 'COMMIT')
  assert.equal(f.released(), true)
})

test('sync revalidates effective material and style from the current related quote', async () => {
  const f = fixture({ fields: { 材质: '', 款式: '' }, relatedFields: { 材质: '铜', 款式: '吊坠' } })
  await assert.rejects(applyLaborSyncFromSource(f.pool, f.input), { message: 'labor_sync_material_style_mismatch' })
  assert.deepEqual(f.state, f.before)
})

test('sync refuses a changed related quote even when material and style still match', async () => {
  const f = fixture({ fields: { 关联报价ID: 'new-related' } })
  await assert.rejects(applyLaborSyncFromSource(f.pool, f.input), { message: 'labor_status_changed' })
  assert.deepEqual(f.state, f.before)
  assert.equal(f.calls.some(({ sql }) => /^(INSERT|UPDATE)/.test(sql)), false)
})

test('sync rolls back details, payload, notes and save record on a late failure', async () => {
  const f = fixture({ failSave: true })
  await assert.rejects(applyLaborSyncFromSource(f.pool, f.input), { message: 'save_record_unavailable' })
  assert.deepEqual(f.state, f.before)
  assert.equal(f.calls.at(-1)?.sql, 'ROLLBACK')
  assert.equal(f.released(), true)
})

test('sync preserves existing same-source behavior and skips copying its own notes', async () => {
  const f = fixture({ sourceId: initialRow.id })
  await applyLaborSyncFromSource(f.pool, f.input)
  assert.equal(f.state.version, 8)
  assert.equal(f.state.notes.length, 0)
  assert.equal(f.state.saves.length, 1)
})

test('sync uses the current detail version, including first creation and consecutive saves', async () => {
  const f = fixture({ detailVersion: null })
  await applyLaborSyncFromSource(f.pool, f.input)
  assert.equal(f.state.version, 1)
  await applyLaborSyncFromSource(f.pool, f.input)
  assert.equal(f.state.version, 2)
})

test('sync still allows returned quotations with matching related material and style', async () => {
  const f = fixture({
    status: '退回报价', fields: { 材质: '', 款式: '' },
    relatedFields: { 材质: 'S925', 款式: '吊坠' },
  })
  await applyLaborSyncFromSource(f.pool, f.input)
  assert.equal(f.state.version, 8)
})

test('sync preserves existing broad visibility for administrators and combined roles', async () => {
  for (const roles of [
    ['super_admin'], ['quoter', 'boss'],
  ] as const) {
    const f = fixture({ quoter: 'other-union' })
    f.input.roles = new Set<WorkspaceRole>(roles)
    await applyLaborSyncFromSource(f.pool, f.input)
    assert.equal(f.state.version, 8)
  }
})

test('reader expansion never grants the original quoter sync permission on another assignment', async () => {
  for (const scope of ['labor_fee_reader', 'workspace_reader', 'workspace_editor'] as const) {
    const f = fixture({ quoter: 'other-union' })
    f.input.roles = new Set<WorkspaceRole>(['quoter', scope])
    await assert.rejects(applyLaborSyncFromSource(f.pool, f.input), /labor_status_changed/)
    assert.equal(f.state.version, 7)
  }
})

test('sync still forbids administrators from writing after approval', async () => {
  const f = fixture({ status: '审核通过' })
  f.input.roles = new Set(['super_admin'])
  await assert.rejects(applyLaborSyncFromSource(f.pool, f.input), { message: 'labor_status_changed' })
  assert.deepEqual(f.state, f.before)
})

test('sync rechecks design developer assignment and rejects actors without sync roles', async () => {
  for (const roles of [['design_dev'], []] as const) {
    const f = fixture({ quoter: 'other-union' })
    f.input.roles = new Set<WorkspaceRole>(roles)
    await assert.rejects(applyLaborSyncFromSource(f.pool, f.input), { message: 'labor_status_changed' })
    assert.deepEqual(f.state, f.before)
  }
})
