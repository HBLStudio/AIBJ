import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import { buildApp } from './app.js'

const exportId = '22222222-2222-4222-8222-222222222222'
const missingFileExportId = '33333333-3333-4333-8333-333333333333'
const exportContent = Buffer.from('historical xlsx content')
const xlsxType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

test('purchasers can download an export only through a visible contract that contains it', async (t) => {
  const businessDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-contract-export-'))
  await fs.mkdir(path.join(businessDataDir, 'exports'))
  await fs.writeFile(path.join(businessDataDir, 'exports', 'contract.xlsx'), exportContent)
  t.after(() => fs.rm(businessDataDir, { recursive: true, force: true }))

  const exportQueries: Array<{ sql: string; params: unknown[] | undefined }> = []
  const pool = {
    query: async (sql: string, params?: unknown[]) => {
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'on_buyer', name: '采购员', avatar_url: null, user_id: 'buyer-id' }] }
      if (sql.includes('SELECT DISTINCT r.code') && sql.includes('JOIN permission_policies p')) return { rows: [{ code: 'purchaser' }] }
      if (sql.includes('FROM supplier_contracts c')) {
        return { rows: [{ id: params?.[0] === 'recOTHER' ? 'other-contract-id' : 'visible-contract-id' }] }
      }
      if (sql.includes('FROM contract_export_records e') && sql.includes('JOIN contract_export_items i')) {
        exportQueries.push({ sql, params })
        if (params?.[1] === 'visible-contract-id' && params?.[0] === exportId) {
          return { rows: [{ file_name: '供应商合同.xlsx', storage_path: 'exports/contract.xlsx', content_type: xlsxType, original_name: '供应商合同_历史.xlsx' }] }
        }
        if (params?.[1] === 'visible-contract-id' && params?.[0] === missingFileExportId) {
          return { rows: [{ file_name: '旧合同.xlsx', storage_path: null, content_type: null, original_name: null }] }
        }
        return { rows: [] }
      }
      throw new Error(`Unexpected query: ${sql}`)
    },
  }
  const app = await buildApp(loadConfig({
    NODE_ENV: 'test',
    API_HOST: '127.0.0.1',
    API_PORT: '8791',
    AUTH_SESSION_COOKIE: 'test_session',
    BUSINESS_DATA_DIR: businessDataDir,
  }), pool as never)
  t.after(() => app.close())

  const headers = { cookie: 'test_session=session-test' }
  const downloaded = await app.inject({ method: 'GET', url: `/api/supplier-contracts/recVISIBLE/exports/${exportId}/file`, headers })
  assert.equal(downloaded.statusCode, 200)
  assert.equal(downloaded.headers['content-type'], xlsxType)
  assert.match(String(downloaded.headers['content-disposition']), /filename\*=UTF-8''%E4%BE%9B%E5%BA%94%E5%95%86%E5%90%88%E5%90%8C_%E5%8E%86%E5%8F%B2\.xlsx/)
  assert.deepEqual(downloaded.rawPayload, exportContent)
  assert.deepEqual(exportQueries[0]?.params, [exportId, 'visible-contract-id'])

  const unrelated = await app.inject({ method: 'GET', url: `/api/supplier-contracts/recOTHER/exports/${exportId}/file`, headers })
  assert.equal(unrelated.statusCode, 404)
  assert.equal(unrelated.json().error, 'export_not_found')

  const missing = await app.inject({ method: 'GET', url: `/api/supplier-contracts/recVISIBLE/exports/${missingFileExportId}/file`, headers })
  assert.equal(missing.statusCode, 409)
  assert.equal(missing.json().error, 'export_file_missing')
})
