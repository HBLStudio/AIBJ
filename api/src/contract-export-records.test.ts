import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import {
  CONTRACT_EXPORT_DOWNLOAD_COUNT,
  CONTRACT_EXPORT_RELATED_RECORD_TYPE,
  CONTRACT_EXPORT_XLSX_TYPE,
  contractExportRecordFeishuFields,
  insertContractExportArchive,
  persistContractExportFile,
  writeContractExportRecord,
} from './contract-export-records.js'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'

test('export records project as 合同下发记录 and skip empty 导出角色', () => {
  const fields = contractExportRecordFeishuFields({
    exportId: 'export-1',
    exportedAtMs: 1_726_000_000_000,
    relatedRecordIds: [' rec-a ', 'rec-b', 'rec-a', ''],
    actorUnionId: 'on-buy',
    fileToken: 'file-token-1',
  })
  assert.equal(CONTRACT_EXPORT_RELATED_RECORD_TYPE, '合同下发记录')
  assert.equal(fields.关联记录类型, '合同下发记录')
  assert.equal(fields.导出记录ID, 'export-1')
  assert.equal(fields.导出时间, 1_726_000_000_000)
  assert.equal(fields.关联记录ID, 'rec-a,rec-b')
  assert.equal(fields.下载次数, CONTRACT_EXPORT_DOWNLOAD_COUNT)
  assert.deepEqual(fields.导出人, [{ id: 'on-buy' }])
  assert.deepEqual(fields.导出文件, [{ file_token: 'file-token-1' }])
  assert.equal('导出角色' in fields, false)
})

test('export record fields omit person and attachment when missing', () => {
  const fields = contractExportRecordFeishuFields({
    exportId: 'export-2',
    exportedAtMs: 1,
    relatedRecordIds: [],
  })
  assert.equal('导出人' in fields, false)
  assert.equal('导出文件' in fields, false)
  assert.equal('关联记录ID' in fields, false)
  assert.equal('导出角色' in fields, false)
})

test('persistContractExportFile writes the workbook under the business data directory', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'aibj-contract-export-'))
  try {
    const buffer = Buffer.from('xlsx-bytes')
    const persisted = await persistContractExportFile({ BUSINESS_DATA_DIR: root }, {
      exportId: '11111111-1111-4111-8111-111111111111',
      buffer,
    })
    assert.match(persisted.storagePath, /^contract-export-assets\/11111111-1111-4111-8111-111111111111\/[0-9a-f-]+\.xlsx$/)
    assert.equal(persisted.byteSize, buffer.byteLength)
    assert.equal(await readFile(persisted.absolutePath, 'utf8'), 'xlsx-bytes')
    assert.equal(persisted.absolutePath.startsWith(root), true)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('insertContractExportArchive stores the file asset locally without a Feishu job', async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = []
  const client = {
    async query(sql: string, params?: unknown[]) {
      queries.push({ sql, params })
      if (sql.includes('INSERT INTO outbox_messages')) return { rows: [{ id: 'outbox-export' }] }
      return { rows: [], rowCount: 1 }
    },
  }
  await insertContractExportArchive(client as never, {
    exportId: 'export-1',
    actorId: 'user-1',
    actingAsRole: 'purchaser',
    fileName: '供应商合同_20260910.xlsx',
    recordCount: 2,
    exportedAt: new Date('2026-09-10T00:00:00.000Z'),
    purchaseBatchNo: '26091001',
    asset: {
      assetId: 'asset-1',
      storagePath: 'contract-export-assets/export-1/asset-1.xlsx',
      sha256: 'abc',
      byteSize: 12,
    },
  })
  const asset = queries.find(({ sql }) => sql.includes('INSERT INTO file_assets'))
  assert.equal(asset?.params?.[0], 'asset-1')
  assert.equal(asset?.params?.[3], CONTRACT_EXPORT_XLSX_TYPE)
  assert.equal(queries.some(({ sql }) => sql.includes("'contract_export'")), true)
  const archive = queries.find(({ sql }) => sql.includes('INSERT INTO contract_export_records'))
  assert.equal(archive?.params?.[0], 'export-1')
  assert.equal(archive?.params?.[6], 'asset-1')
  assert.equal(archive?.params?.[7], '26091001')
  assert.match(archive?.sql ?? '', /purchase_batch_no/)
  assert.match(archive?.sql ?? '', /'local'/)
  assert.equal(queries.some(({ sql }) => sql.includes("'feishu.contract.export-record'")), false)
  assert.equal(queries.some(({ sql, params }) => sql.includes('INSERT INTO jobs') && params?.[1] === 'feishu.contract.export-record'), false)
})

test('writeContractExportRecord treats a missing archive as a lookup miss', async () => {
  const pool = {
    async query() {
      return { rows: [] }
    },
  } as unknown as Pick<Pool, 'query'>
  await assert.rejects(
    writeContractExportRecord(pool, { FEISHU_ROLE_BASE_TOKEN: 'base' } as AppConfig, 'missing-id'),
    /contract_export_record_not_found/,
  )
})

test('writeContractExportRecord returns an already-synced Feishu record without rewriting', async () => {
  const queries: string[] = []
  const pool = {
    async query(sql: string) {
      queries.push(sql)
      return { rows: [{ file_asset_id: 'asset-1', feishu_record_id: 'rec-export-1', file_name: 'a.xlsx', exported_at: new Date(), storage_path: 'x.xlsx', original_name: 'a.xlsx', content_type: CONTRACT_EXPORT_XLSX_TYPE, feishu_union_id: 'on-buy' }] }
    },
  } as unknown as Pick<Pool, 'query'>
  const recordId = await writeContractExportRecord(pool, { FEISHU_ROLE_BASE_TOKEN: 'base' } as AppConfig, 'export-1')
  assert.equal(recordId, 'rec-export-1')
  assert.equal(queries.length, 1)
})

test('worker completes leftover contract export jobs without writing Feishu', () => {
  const source = fs.readFileSync(new URL('../../worker/src/job-handlers.ts', import.meta.url), 'utf8')
  assert.match(source, /isRetiredFeishuLogProjectionJob/)
  assert.doesNotMatch(source, /writeContractExportRecord/)
  const writer = fs.readFileSync(new URL('./contract-export-records.ts', import.meta.url), 'utf8')
  assert.match(writer, /uploadBitableFile/)
  assert.match(writer, /feishu_union_id/)
  assert.match(writer, /createBitableRecord/)
  assert.match(writer, /contract_export_file_missing/)
})
