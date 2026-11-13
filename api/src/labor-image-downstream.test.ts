import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import cookie from '@fastify/cookie'
import ExcelJS from 'exceljs'
import Fastify from 'fastify'
import { loadConfig } from '../../shared/config.js'
import { loadLaborListExportRows } from './labor-list-export-query.js'
import { loadLaborListExportImage } from './labor-list-export.js'
import { exportLaborReaderRecords, toLaborReaderExportSource } from './labor-reader-export.js'
import { registerLaborDetailExportRoute } from './labor-detail-export.js'
import { toContractExportRecord, toPurchaseExportRecord } from './contract-export-mapping.js'
import { loadExportImage as loadContractImage } from './contract-export-media.js'
import { registerContractReadRoutes } from './contract-read.js'
import { sendLaborSubmitReviewNotification } from './labor-feishu-notifications.js'
import { resetLaborImageFieldCachesForTests } from './labor-image-download-context.js'
import type { LaborQueryRow } from './labor-workspace-access.js'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
const shortExtra = JSON.stringify({ bitablePerm: { tableId: 'tblFormulaImages', rev: 3 } })
type Ref = { fileToken: string; extra?: string; source?: { recordId: string; fieldName: string; baseToken?: string | null; tableId?: string | null } }

function image(fileToken = 'formula-product', extra = shortExtra) {
  return { file_token: fileToken, name: `${fileToken}.png`, tmp_url: `https://open.feishu.cn/open-apis/drive/v1/medias/batch_get_tmp_download_url?extra=${encodeURIComponent(extra)}` }
}

function row(fields: Record<string, unknown> = { 产品图: [image()] }): LaborQueryRow {
  return {
    id: 'labor-formula', production_quote_id: 'pq-formula', feishu_record_id: 'recFormulaCurrent',
    source_base_token: 'baseFormulaImages', source_table_id: 'tblFormulaImages',
    production_record_id: 'recProduction', supplier_name: '测试供应商', labor_type: '更新工费',
    labor_status: '报价处理', contract_status: '未下发', quoter_union_id: 'union-quoter', quoter_name: '测试报价员',
    purchaser_union_id: 'union-purchaser', purchaser_name: '测试采购员', final_amount: null, sync_status: 'synced',
    created_at: '2026-11-13', updated_at: '2026-11-13',
    fields: { SKU: 'FORMULA-TEST', 材质: 'S925', 建单身份: 'quoter', 下单数量: '1', ...fields },
  } as LaborQueryRow
}

async function network(t: test.TestContext, fieldWait?: Promise<void>, onFields?: () => void) {
  resetLaborImageFieldCachesForTests()
  const original = globalThis.fetch
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-labor-formula-downstream-'))
  const config = loadConfig({ NODE_ENV: 'test', BUSINESS_DATA_DIR: directory, AUTH_SESSION_COOKIE: 'test_session',
    FEISHU_APP_ID: 'formula-downstream-synthetic', FEISHU_APP_SECRET: 'synthetic-secret',
    FEISHU_LABOR_CONTRACT_BASE_TOKEN: 'baseFormulaImages', FEISHU_NEW_QUOTE_TABLE_ID: 'tblFormulaImages' })
  const calls: URL[] = []
  const cards: unknown[] = []
  let uploads = 0
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input))
    calls.push(url)
    if (url.pathname.includes('tenant_access_token')) return Response.json({ code: 0, tenant_access_token: 'synthetic', expire: 7200 })
    if (url.pathname.endsWith('/fields')) {
      onFields?.()
      await fieldWait
      return Response.json({ code: 0, data: { items: [
        { field_id: 'fldProduct', field_name: '产品图', type: 20 },
        { field_id: 'fldPackaging', field_name: '包装图', type: 17 },
        { field_id: 'fldCad', field_name: 'CAD图', type: 17 },
      ], has_more: false } })
    }
    if (url.pathname.includes('/drive/')) {
      const extra = url.searchParams.get('extra')
      if (extra === 'exact-context') return new Response(png, { headers: { 'content-type': 'image/png' } })
      const context = extra ? JSON.parse(extra) : null
      const token = decodeURIComponent(url.pathname.split('/').at(-2)!)
      const expectedField = token.includes('cad') ? 'fldCad' : token.includes('packaging') ? 'fldPackaging' : 'fldProduct'
      if (context?.bitablePerm?.attachments?.[expectedField]?.recFormulaCurrent?.includes(token)) {
        return new Response(png, { headers: { 'content-type': 'image/png' } })
      }
      return Response.json({ code: 99991672 }, { status: 403 })
    }
    if (url.pathname.endsWith('/im/v1/images')) { uploads++; return Response.json({ code: 0, data: { image_key: 'synthetic-image' } }) }
    if (url.pathname.endsWith('/im/v1/messages')) {
      cards.push(JSON.parse(JSON.parse(String(init?.body)).content))
      return Response.json({ code: 0, data: { message_id: 'synthetic-message' } })
    }
    throw new Error(`unexpected synthetic request: ${url.pathname}`)
  }
  t.after(async () => { globalThis.fetch = original; resetLaborImageFieldCachesForTests(); await fs.rm(directory, { recursive: true, force: true }) })
  return { config, calls, cards, uploads: () => uploads }
}

function poolFor(record: LaborQueryRow, role = 'quoter') {
  const statements: string[] = []
  const query = async (sql: string) => {
    statements.push(sql)
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'union-quoter', user_id: 'user-synthetic', name: '测试人员', acting_as_role: null }] }
    if (sql.includes('FROM role_assignments')) return { rows: [{ code: role }] }
    if (sql.includes('COUNT(*)')) return { rows: [{ total: '1' }] }
    if (sql.includes('FROM labor_fee_confirmations') || sql.includes('FROM supplier_contracts') || sql.includes('AS list_supplier_notes')) return { rows: [record] }
    if (sql.includes('CURRENT_TIMESTAMP')) return { rows: [{ exported_at: new Date('2026-11-13T04:00:00Z') }] }
    return { rows: [] }
  }
  return { pool: { query, connect: async () => ({ query, release() {} }) } as never, statements }
}

test('list snapshot preserves the displayed formula attachment source without resolving network inside its transaction', async t => {
  const f = await network(t)
  for (const fieldName of ['产品图', '包装图']) {
    const record = row({ [fieldName]: JSON.stringify([image()]) })
    const p = poolFor(record)
    const snapshot = await loadLaborListExportRows(p.pool, { roles: new Set(['labor_fee_reader']), unionId: 'union-reader' })
    const ref = snapshot.imageRefs[0] as Ref
    assert.equal(ref.extra, shortExtra)
    assert.equal(ref.source?.recordId, 'recFormulaCurrent')
    assert.equal(ref.source?.fieldName, fieldName)
    assert.equal(ref.source?.baseToken, 'baseFormulaImages')
    assert.equal(ref.source?.tableId, 'tblFormulaImages')
    assert.ok(p.statements.includes('COMMIT'))
  }
  assert.equal(f.calls.length, 0)
})

test('detail source and both contract selections retain formula context while keeping their image precedence', () => {
  const product = row()
  const ref = toLaborReaderExportSource(product, 1, null, null).attachments[0] as Ref
  assert.equal(ref.extra, shortExtra)
  assert.equal(ref.source?.fieldName, '产品图')
  assert.equal(ref.source?.recordId, product.feishu_record_id)
  for (const map of [toContractExportRecord, toPurchaseExportRecord]) {
    const selected = map(row({ 产品图: [image()], CAD图: [image('formula-cad')] })).cadImages[0] as Ref
    assert.equal(selected.fileToken, 'formula-cad')
    assert.equal(selected.source?.fieldName, 'CAD图')
    assert.equal(selected.source?.recordId, product.feishu_record_id)
    assert.equal(selected.extra, shortExtra)
  }
})

test('list actual remote loader completes formula permissions before using its cancellable download path', async t => {
  const f = await network(t)
  const p = poolFor(row())
  const snapshot = await loadLaborListExportRows(p.pool, { roles: new Set(['labor_fee_reader']), unionId: 'union-reader' })
  const media = await loadLaborListExportImage(p.pool, f.config, snapshot.imageRefs[0]!)
  assert.deepEqual(media?.buffer, png)
  assert.equal(f.calls.filter(url => url.pathname.endsWith('/fields')).length, 1)
  assert.equal(f.calls.filter(url => url.pathname.includes('/download')).length, 1)
  const aborted = new AbortController()
  aborted.abort(new Error('cancelled-before-image'))
  const count = f.calls.length
  await assert.rejects(loadLaborListExportImage(p.pool, f.config, snapshot.imageRefs[0]!, aborted.signal), /cancelled-before-image/)
  assert.equal(f.calls.length, count)
})

test('list cancellation detaches a pending shared field lookup without starting a late media download', async t => {
  let releaseFields!: () => void
  let enteredFields!: () => void
  const fieldWait = new Promise<void>(resolve => { releaseFields = resolve })
  const fieldEntered = new Promise<void>(resolve => { enteredFields = resolve })
  const f = await network(t, fieldWait, enteredFields)
  t.after(releaseFields)
  const p = poolFor(row())
  const ref = (await loadLaborListExportRows(p.pool, { roles: new Set(['labor_fee_reader']), unionId: 'union-reader' })).imageRefs[0]!
  const caller = new AbortController()
  const pending = loadLaborListExportImage(p.pool, f.config, ref, caller.signal)
  const rejected = assert.rejects(pending, /cancel-during-field-lookup/)
  await fieldEntered
  caller.abort(new Error('cancel-during-field-lookup'))
  await rejected
  releaseFields()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(f.calls.filter(url => url.pathname.includes('/download')).length, 0)
})

test('ordinary image-free reader export does not resolve formula context or download an image', async t => {
  const f = await network(t)
  const p = poolFor(row(), 'labor_fee_reader')
  const result = await exportLaborReaderRecords(p.pool, f.config, {
    recordIds: ['labor-formula'], roles: new Set(['labor_fee_reader']), unionId: 'union-reader', userId: null,
    createWorkbook: async records => {
      assert.equal(records.length, 1)
      assert.equal(records[0]?.attachments[0]?.fileToken, 'formula-product')
      return { buffer: Buffer.from('synthetic-image-free-workbook'), fileName: '确认工费.xlsx' }
    },
  })
  assert.equal(result.buffer.toString(), 'synthetic-image-free-workbook')
  assert.equal(f.calls.length, 0)
})

test('detail export embeds the selected product formula image instead of silently returning an empty image cell', async t => {
  const f = await network(t)
  const p = poolFor(row({ 产品图: [image('detail-product')] }))
  const app = Fastify()
  t.after(() => app.close())
  await app.register(cookie)
  await registerLaborDetailExportRoute(app, f.config, p.pool)
  const response = await app.inject({ method: 'POST', url: '/api/labor-fee-confirmations/detail-export',
    headers: { cookie: 'test_session=synthetic' }, payload: { recordIds: ['labor-formula'] } })
  assert.equal(response.statusCode, 200)
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(response.rawPayload)
  assert.equal(workbook.getWorksheet('工费明细')!.getImages().length, 1)
  assert.ok(p.statements.some(sql => sql.includes('source_base_token') && sql.includes('source_table_id')))
  assert.equal(f.calls.filter(url => url.pathname.endsWith('/fields')).length, 1)
})

test('contract image loader completes the exact selected CAD formula context', async t => {
  const f = await network(t)
  const p = poolFor(row())
  const selected = toContractExportRecord(row({ CAD图: [image('contract-cad')] })).cadImages[0]!
  const media = await loadContractImage(p.pool, f.config, selected)
  assert.deepEqual(media?.buffer, png)
  assert.equal(f.calls.filter(url => url.pathname.endsWith('/fields')).length, 1)
})

test('contract picture endpoint resolves formula JSON attachments through its existing visibility boundary', async t => {
  const f = await network(t)
  const p = poolFor(row({ 产品图: JSON.stringify([image('contract-product')]) }), 'purchaser')
  const app = Fastify()
  t.after(() => app.close())
  await app.register(cookie)
  await registerContractReadRoutes(app, f.config, p.pool)
  const send = (token: string) => app.inject({ method: 'GET', url: `/api/supplier-contracts/recFormulaCurrent/images/${token}`, headers: { cookie: 'test_session=synthetic' } })
  const response = await send('contract-product')
  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.rawPayload, png)
  const count = f.calls.length
  assert.equal((await send('foreign-picture')).statusCode, 404)
  assert.equal(f.calls.length, count)
})

test('actual labor review sender carries current source into formula download and preserves its sent receipt', async t => {
  const f = await network(t)
  const record = row()
  let messageId: string | null = null
  const statements: string[] = []
  const pool = { query: async (sql: string, values: unknown[] = []) => {
    statements.push(sql)
    if (sql.includes('FROM notifications n')) return { rows: [{
      ...record, labor_id: record.id, business_id: 'GF202611130001', recipient_union_id: 'union-boss',
      quote_payload: { fields: record.fields }, feishu_image_key: null, feishu_message_id: messageId,
      action_url: 'https://example.invalid/labor', created_at: '2026-11-13T04:00:00Z',
    }] }
    if (sql.includes('SET feishu_message_id')) messageId = String(values[1])
    return { rows: [] }
  } } as never
  assert.equal(await sendLaborSubmitReviewNotification(pool, f.config, 'synthetic-notification'), 'synthetic-message')
  assert.equal(f.uploads(), 1)
  assert.ok(JSON.stringify(f.cards[0]).includes('synthetic-image'))
  assert.ok(statements.some(sql => sql.includes('source_base_token') && sql.includes('source_table_id')))
  assert.equal(await sendLaborSubmitReviewNotification(pool, f.config, 'synthetic-notification'), 'synthetic-message')
  assert.equal(f.cards.length, 1)
})
