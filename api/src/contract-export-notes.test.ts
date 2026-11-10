import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import {
  formatContractExportSupplierNoteImages,
  formatContractExportSupplierNotes,
  loadContractExportSupplierNotes,
  parseContractExportSupplierNoteAttachments,
  withSilverInventoryRemark,
} from './contract-export-notes.js'

test('new-quote supplier notes follow the local labor link before external synchronization', async () => {
  const laborId = '11111111-1111-4111-8111-111111111111'
  const quoteId = '22222222-2222-4222-8222-222222222222'
  const pool = { query: async (sql: string, values: unknown[] = []) => {
    if (sql.includes('FROM labor_fee_confirmations')) return { rows: [{ laborId, quoteId }] }
    if (sql.includes('FROM quote_comments') && (values[0] as string[])?.includes(quoteId)) {
      return { rows: [{ key: quoteId, body: '新建报价填写\n保留银胚', createdAt: '2026-11-09T10:00:00Z', attachments: [] }] }
    }
    return { rows: [] }
  } } as unknown as Pool
  const notes = await loadContractExportSupplierNotes(pool, [{ id: 'contract', labor_id: laborId, fields: {} }])
  assert.equal(notes.get('contract')?.text, '新建报价填写\n保留银胚')
})

test('supplier note texts are trimmed, ordered and joined without empty bodies', () => {
  assert.equal(formatContractExportSupplierNotes([]), '')
  assert.equal(formatContractExportSupplierNotes([{ body: '  ', createdAt: '2026-09-20T00:00:00.000Z' }]), '')
  assert.equal(formatContractExportSupplierNotes([
    { body: ' 后写 ', createdAt: '2026-09-20T02:00:00.000Z' },
    { body: '先写', createdAt: '2026-09-20T01:00:00.000Z' },
    { body: '', createdAt: '2026-09-20T01:30:00.000Z' },
  ]), '先写\n后写')
})

test('silver-blank note is appended when follower requirements provide silver blanks', () => {
  assert.equal(withSilverInventoryRemark('我们提供银胚', ''), '不消耗银库存')
  assert.equal(withSilverInventoryRemark('生产要求：我们提供银胚制作', '正常备注'), '正常备注\n不消耗银库存')
  assert.equal(withSilverInventoryRemark('我们提供银胚', '先写\n不消耗银库存'), '先写\n不消耗银库存')
  assert.equal(withSilverInventoryRemark('客户提供银料', '正常备注'), '正常备注')
  assert.equal(withSilverInventoryRemark(null, '  正常备注  '), '  正常备注  ')
})

test('supplier note images follow comment time then attachment order and skip duplicates', () => {
  assert.deepEqual(parseContractExportSupplierNoteAttachments(null), [])
  assert.deepEqual(parseContractExportSupplierNoteAttachments('[{"assetId":"a-1","name":"one.png"}]'), [
    { fileToken: 'a-1', name: 'one.png' },
  ])
  assert.deepEqual(formatContractExportSupplierNoteImages([
    {
      createdAt: '2026-09-20T02:00:00.000Z',
      attachments: [{ assetId: 'later', name: 'later.png' }, { asset_id: 'later-dup' }],
    },
    {
      createdAt: '2026-09-20T01:00:00.000Z',
      attachments: [
        { assetId: 'first', name: 'first.png' },
        { assetId: 'second' },
        { assetId: 'first', name: 'dup.png' },
        { assetId: '  ' },
      ],
    },
    { createdAt: '2026-09-20T01:30:00.000Z', attachments: [] },
  ]), [
    { fileToken: 'first', name: 'first.png' },
    { fileToken: 'second' },
    { fileToken: 'later', name: 'later.png' },
    { fileToken: 'later-dup' },
  ])
})

test('loadContractExportSupplierNotes batches labor and related quote supplier_note bodies and images', async () => {
  const sql: string[] = []
  const params: unknown[] = []
  const pool = {
    query: async (query: string, values?: unknown[]) => {
      sql.push(query)
      params.push(values)
      if (query.includes('FROM labor_comments')) {
        return {
          rows: [
            {
              key: '11111111-1111-4111-8111-111111111111',
              body: '工费供应商备注',
              createdAt: '2026-09-20T03:00:00.000Z',
              attachments: [{ assetId: 'labor-img', name: 'labor.png' }],
            },
            {
              key: '11111111-1111-4111-8111-111111111111',
              body: '  ',
              createdAt: '2026-09-20T04:00:00.000Z',
              attachments: [{ assetId: 'empty-body-img', name: 'empty.png' }],
            },
          ],
        }
      }
      if (query.includes('FROM quote_comments')) {
        return {
          rows: [
            {
              key: 'recv-quote',
              body: '报价供应商备注',
              createdAt: '2026-09-19T00:00:00.000Z',
              attachments: [{ assetId: 'quote-img', name: 'quote.png' }],
            },
          ],
        }
      }
      return { rows: [] }
    },
  } as unknown as Pool

  const notes = await loadContractExportSupplierNotes(pool, [
    {
      id: 'c-1',
      labor_id: '11111111-1111-4111-8111-111111111111',
      fields: { 关联报价ID: 'recv-quote', 报价备注: '不要导出报价备注' },
    },
    {
      id: 'c-2',
      labor_id: 'not-a-uuid',
      fields: {},
    },
  ])
  assert.equal(notes.get('c-1')?.text, '报价供应商备注\n工费供应商备注')
  assert.deepEqual(notes.get('c-1')?.images, [
    { fileToken: 'quote-img', name: 'quote.png' },
    { fileToken: 'labor-img', name: 'labor.png' },
    { fileToken: 'empty-body-img', name: 'empty.png' },
  ])
  assert.equal(notes.get('c-2')?.text, '')
  assert.deepEqual(notes.get('c-2')?.images, [])
  assert.equal(sql.length, 2)
  assert.deepEqual(params[0], [['11111111-1111-4111-8111-111111111111']])
  assert.deepEqual(params[1], [['recv-quote']])
  assert.match(sql[0] ?? '', /comment_type = 'supplier_note'/)
  assert.match(sql[0] ?? '', /withdrawn_at IS NULL/)
  assert.match(sql[0] ?? '', /labor_comment_attachments/)
  assert.match(sql[0] ?? '', /file_assets/)
  assert.match(sql[1] ?? '', /comment_type = 'supplier_note'/)
  assert.match(sql[1] ?? '', /quote_comment_attachments/)
  assert.doesNotMatch(sql.join('\n'), /报价备注/)
  assert.doesNotMatch(sql.join('\n'), /报价员备注图片/)
})

test('loadContractExportSupplierNotes skips queries when there are no labor or quote ids', async () => {
  const sql: string[] = []
  const pool = {
    query: async (query: string) => {
      sql.push(query)
      return { rows: [] }
    },
  } as unknown as Pool
  const notes = await loadContractExportSupplierNotes(pool, [{ id: 'c-empty', fields: {} }])
  assert.equal(notes.get('c-empty')?.text, '')
  assert.deepEqual(notes.get('c-empty')?.images, [])
  assert.deepEqual(sql, [])
})
