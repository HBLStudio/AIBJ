import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import ExcelJS from 'exceljs'
import {
  exportLaborReaderRecords,
  MAX_LABOR_READER_EXPORT_RECORDS,
  parseLaborReaderExportBody,
} from './labor-reader-export.js'
import type { LaborQueryRow } from './labor-workspace-access.js'

test('export body rejects empty and oversized selections', () => {
  assert.deepEqual(parseLaborReaderExportBody({ recordIds: [' a ', 'a', 'b'] }), ['a', 'b'])
  assert.throws(() => parseLaborReaderExportBody({ recordIds: [] }), /labor_reader_export_empty/)
  assert.throws(() => parseLaborReaderExportBody({}), /labor_reader_export_empty/)
  assert.throws(
    () => parseLaborReaderExportBody({ recordIds: Array.from({ length: MAX_LABOR_READER_EXPORT_RECORDS + 1 }, (_, index) => `id-${index}`) }),
    /labor_reader_export_too_many/,
  )
})

test('exportLaborReaderRecords rejects non-reader roles and missing records', async () => {
  await assert.rejects(
    exportLaborReaderRecords({} as never, {} as never, {
      recordIds: ['lab-1'],
      roles: new Set(['super_admin']),
      unionId: 'on-admin',
      userId: 'u1',
    }),
    /labor_reader_export_forbidden/,
  )
  await assert.rejects(
    exportLaborReaderRecords({ query: async () => ({ rows: [] }) } as never, {} as never, {
      recordIds: ['missing'],
      roles: new Set(['labor_fee_reader']),
      unionId: 'on-reader',
      userId: 'u1',
    }),
    /labor_reader_export_record_forbidden/,
  )
})

function approvedRow(overrides: Partial<LaborQueryRow> = {}): LaborQueryRow {
  return {
    id: 'lab-1',
    production_quote_id: 'pq-1',
    feishu_record_id: 'rec-1',
    labor_status: '审核通过',
    supplier_name: '自营纯银',
    final_price: 12,
    final_plate_fee: 3,
    quoter_name: '报价员',
    fields: { SKU: 'SKU-1', 生产要求: '抛光', 下单数量: '8' },
    created_at: '2026-09-10T02:00:00.000Z',
    ...overrides,
  } as LaborQueryRow
}

test('reader export omits historical quoter text from the template cell while preserving current notes', async () => {
  const businessNote = '先加急做一件样品，确认样品后再下大货单'
  const historicalNote = '工费不含厚金电镀费，等实际电镀出来再添加'
  const fields = { SKU: 'GSN2584-14K-22-2.5U', 业务备注: [{ text: businessNote, type: 'text' }], 报价备注: historicalNote, 跟单备注: '跟单说明\n第二行' }
  const approved = approvedRow({
    legacy_labor_id: 'recvrHoj087LwT',
    fields,
  })
  const pool = {
    async query(sql: string) {
      if (sql.includes('labor_detail_sets')) return { rows: [] }
      if (sql.includes('FROM labor_fee_confirmations')) return { rows: [approved] }
      return { rows: [] }
    },
  }
  const result = await exportLaborReaderRecords(pool as never, {} as never, {
    recordIds: ['lab-1'], roles: new Set(['labor_fee_reader']), unionId: 'on-reader', userId: null,
  })
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(result.buffer as never)
  const sheet = workbook.worksheets[0]!
  assert.equal(sheet.getCell('J1').value, '备注')
  assert.equal(sheet.getCell('J2').value, `${businessNote}\n跟单说明\n第二行`)
  assert.equal(fields.报价备注, historicalNote)
  assert.equal(sheet.getCell('D2').value, 'GSN2584-14K-22-2.5U')
  assert.equal(sheet.getCell('H2').value, 12)
})

test('exportLaborReaderRecords writes audit and workbook for reader roles', async () => {
  const audits: string[] = []
  const approved = approvedRow()
  const pool = {
    async query(sql: string) {
      if (sql.includes('INSERT INTO audit_logs')) {
        audits.push(sql)
        return { rows: [] }
      }
      if (sql.includes('labor_detail_sets')) return { rows: [] }
      if (sql.includes('FROM labor_fee_confirmations')) return { rows: [approved] }
      return { rows: [] }
    },
  }
  const result = await exportLaborReaderRecords(pool as never, {} as never, {
    recordIds: ['lab-1'],
    roles: new Set(['labor_fee_reader']),
    unionId: 'on-reader',
    userId: 'u-1',
    actingAsRole: 'labor_fee_reader',
    createWorkbook: async (rows) => {
      assert.equal(rows.length, 1)
      assert.equal(rows[0]?.sku, 'SKU-1')
      assert.equal(rows[0]?.sequence, 1)
      return { buffer: Buffer.from('xlsx'), fileName: '确认工费_20260910.xlsx' }
    },
    loadImage: async () => null,
  })
  assert.equal(result.fileName, '确认工费_20260910.xlsx')
  assert.equal(result.count, 1)
  assert.equal(audits.length, 1)
  assert.match(audits[0] ?? '', /labor\.reader_export/)
  assert.match(audits[0] ?? '', /jsonb_to_recordset/)
})

test('exportLaborReaderRecords includes visible records before approval', async () => {
  const pending = approvedRow({ labor_status: '老板审核' })
  const pool = {
    async query(sql: string) {
      if (sql.includes('labor_detail_sets')) return { rows: [] }
      if (sql.includes('FROM labor_fee_confirmations')) return { rows: [pending] }
      return { rows: [] }
    },
  }
  const result = await exportLaborReaderRecords(pool as never, {} as never, {
    recordIds: ['lab-1'],
    roles: new Set(['labor_fee_reader']),
    unionId: 'on-reader',
    userId: null,
    createWorkbook: async (rows) => {
      assert.equal(rows.length, 1)
      return { buffer: Buffer.from('xlsx'), fileName: '确认工费.xlsx' }
    },
  })
  assert.equal(result.count, 1)
})

test('labor reader export keeps local asset ids for product images', async () => {
  const approved = approvedRow({
    fields: {
      SKU: 'SKU-local',
      产品图: [{ asset_id: '11111111-1111-4111-8111-111111111111', name: 'local.png' }],
    },
  })
  const pool = {
    async query(sql: string) {
      if (sql.includes('labor_detail_sets')) return { rows: [] }
      if (sql.includes('FROM labor_fee_confirmations')) return { rows: [approved] }
      if (sql.includes('INSERT INTO audit_logs')) return { rows: [] }
      return { rows: [] }
    },
  }
  await exportLaborReaderRecords(pool as never, {} as never, {
    recordIds: ['lab-1'],
    roles: new Set(['labor_fee_reader']),
    unionId: 'on-reader',
    userId: null,
    createWorkbook: async (rows) => {
      assert.deepEqual(rows[0]?.attachments.map(({ fileToken, assetId, name, extra }) => ({ fileToken, assetId, name, extra })), [{
        fileToken: '11111111-1111-4111-8111-111111111111',
        assetId: '11111111-1111-4111-8111-111111111111',
        name: 'local.png',
        extra: undefined,
      }])
      return { buffer: Buffer.from('xlsx'), fileName: '确认工费.xlsx' }
    },
  })
})

test('exportLaborReaderRecords batches related quotes and audits for multiple records', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const rows = [
    approvedRow({ fields: { SKU: 'SKU-1', 关联报价ID: 'recvA', 生产要求: '抛光', 下单数量: '8' } }),
    approvedRow({
      id: 'lab-2',
      production_quote_id: 'pq-2',
      feishu_record_id: 'rec-2',
      fields: { SKU: 'SKU-2', 关联报价ID: 'recvB', 生产要求: '抛光', 下单数量: '8' },
    }),
  ]
  const pool = {
    async query(sql: string, params?: unknown[]) {
      queries.push({ sql, params })
      if (sql.includes('INSERT INTO audit_logs')) return { rows: [] }
      if (sql.includes('labor_detail_sets')) {
        return {
          rows: rows.map((row) => ({
            labor_fee_confirmation_id: row.id,
            rows: [{ groupKey: '利润', sourceType: 'custom' }],
          })),
        }
      }
      if (sql.includes('FROM labor_fee_confirmations')) return { rows }
      if (sql.includes('FROM quotes q')) {
        return {
          rows: [
            { feishu_record_id: 'recvA', payload: { fields: {} }, final_amount: '1' },
            { feishu_record_id: 'recvB', payload: { fields: {} }, final_amount: '2' },
          ],
        }
      }
      return { rows: [] }
    },
  }
  const result = await exportLaborReaderRecords(pool as never, {} as never, {
    recordIds: ['lab-1', 'lab-2'],
    roles: new Set(['labor_fee_reader']),
    unionId: 'on-reader',
    userId: 'u-1',
    createWorkbook: async (exportRows) => {
      assert.equal(exportRows.length, 2)
      assert.equal(exportRows[0]?.sku, 'SKU-1')
      assert.equal(exportRows[1]?.sku, 'SKU-2')
      return { buffer: Buffer.from('xlsx'), fileName: '确认工费_20260921.xlsx' }
    },
    loadImage: async () => null,
  })
  assert.equal(result.count, 2)
  const quoteQueries = queries.filter((item) => item.sql.includes('FROM quotes q'))
  assert.equal(quoteQueries.length, 1)
  assert.deepEqual(quoteQueries[0]?.params?.[0], ['recvA', 'recvB'])
  const audits = queries.filter((item) => item.sql.includes('INSERT INTO audit_logs'))
  assert.equal(audits.length, 1)
  assert.match(audits[0]?.sql ?? '', /jsonb_to_recordset/)
})

test('labor reader export route is registered before parameterized labor routes', () => {
  const app = fs.readFileSync(new URL('./app.ts', import.meta.url), 'utf8')
  assert.ok(app.indexOf('await registerLaborReaderExportRoute') < app.indexOf('await registerNewQuoteWorkspaceRoutes'))
  const source = fs.readFileSync(new URL('./labor-reader-export.ts', import.meta.url), 'utf8')
  assert.match(source, /app\.post\('\/api\/labor-fee-confirmations\/reader-export'/)
  assert.match(source, /laborCanReaderExport/)
  assert.match(source, /labor\.reader_export/)
  assert.doesNotMatch(source, /labor_status !== '审核通过'/)
  assert.match(source, /'labor\.reader_export', 'labor_fee_confirmation'/)
  assert.match(source, /downloadCachedFeishuMedia/)
  assert.match(source, /filename\*=UTF-8''/)
  assert.match(source, /loadRelatedQuotes/)
  assert.match(source, /jsonb_to_recordset/)
  assert.match(source, /mapWithConcurrency/)
  assert.doesNotMatch(source, /persistContractExportFile|发单模板|quotes\/export/)
})
