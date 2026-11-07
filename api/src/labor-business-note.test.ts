import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import type { LaborQueryRow } from './labor-workspace-access.js'
import { mapLaborDetail } from './labor-workspace-map.js'
import { listLaborWorkspaceComments } from './labor-comment-list.js'

const row = {
  id: 'labor-note', production_quote_id: 'pq-note', fields: { 业务备注: '旧快照备注' },
  labor_status: '报价处理', supplier_name: '', quoter_union_id: 'on-quoter',
} as LaborQueryRow

test('labor business note follows its production source including explicit clearing', () => {
  assert.equal(mapLaborDetail({ ...row, production_order_payload: { remark: '生产新备注' } }).businessNote, '生产新备注')
  for (const remark of ['', null]) {
    assert.equal(mapLaborDetail({ ...row, production_order_payload: { remark } }).businessNote, '')
  }
})

test('unlinked historical labor keeps its business note and legacy production fields remain readable', () => {
  assert.equal(mapLaborDetail(row).businessNote, '旧快照备注')
  assert.equal(mapLaborDetail({ ...row, production_order_payload: { fields: { 备注: '旧生产备注' } } }).businessNote, '旧生产备注')
  assert.equal(mapLaborDetail({ ...row, production_order_payload: {} }).businessNote, '旧快照备注')
})

test('historical production association uses its cleared note without changing historical price sources', () => {
  const historical = {
    ...row, legacy_labor_id: 'legacy-note', production_source_origin: 'feishu',
    fields: { 业务备注: '旧快照备注', 工费: '42' },
    production_business_note_payload: { remark: '', supplierUnitPrice: '999' },
  }
  const detail = mapLaborDetail(historical)
  assert.equal(detail.businessNote, '')
  assert.equal(detail.finalPrice, '42')
  assert.equal(mapLaborDetail({ ...historical, production_business_note_payload: null }).businessNote, '旧快照备注')
})

test('a consolidated banner replaces only the projected business comment, keeping other notes and attachments', async () => {
  const base = {
    authorUnionId: 'on-author', authorName: '业务员', commentType: 'business_note',
    approvalAction: null, createdAt: '2026-11-07T00:00:00.000Z', source: 'labor', mentions: [],
  }
  const pool = {
    query: async (sql: string) => ({
      rows: sql.includes('FROM labor_comments') ? [
        { ...base, id: 'projection', sourceKey: 'business_note', body: '旧投影', attachments: [] },
        { ...base, id: 'other-source', sourceKey: 'historical_business', body: '独立历史内容', attachments: [] },
        { ...base, id: 'with-image', sourceKey: 'business_note', body: '图片说明', attachments: [{ asset_id: 'asset-1', original_name: '保留图片' }] },
        { ...base, id: 'supplier', commentType: 'supplier_note', sourceKey: null, body: '供应商说明', attachments: [] },
      ] : [],
    }),
  } as unknown as Pool
  const options = { hideProjectedBusinessNote: true }
  const visible = await listLaborWorkspaceComments(pool, row.id, row.fields, row.id, options)
  assert.deepEqual(visible.map((comment) => comment.id).sort(), ['other-source', 'supplier', 'with-image'])
  const original = await listLaborWorkspaceComments(pool, row.id, row.fields, row.id)
  assert.equal(original.length, 4)
})
