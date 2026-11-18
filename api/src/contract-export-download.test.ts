import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import { buildApp } from './app.js'
import { TEST_RECORD_OWNER_UNION_ID } from '../../shared/test-records.js'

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
      if (sql.includes('FROM contract_export_items archive_item')) return { rows: [{
        contract_id: 'visible-contract-id', production_quote_id: 'quote', current_production_quote_id: 'quote',
        payload: {}, production_quote_payload: {}, readable: true, record_count: 1,
      }] }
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

test('historical mixed archives deny other admins and purchasers even when the test contract was deleted', async t => {
  const businessDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-contract-mixed-'))
  await fs.writeFile(path.join(businessDataDir, 'archive.xlsx'), exportContent)
  t.after(() => fs.rm(businessDataDir, { recursive: true, force: true }))
  for (const role of ['super_admin', 'purchaser']) {
    for (const unionId of ['on-other', TEST_RECORD_OWNER_UNION_ID]) {
      const captured: string[] = []
      const query = async (sql: string) => {
        captured.push(sql)
        if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: unionId, user_id: 'user-id', name: '用户' }] }
        if (sql.includes('SELECT DISTINCT r.code')) return { rows: [{ code: role }] }
        if (sql.includes('FROM supplier_contracts c')) return { rows: [{ id: 'visible-contract-id' }] }
        if (sql.includes('FROM contract_export_records e')) return { rows: [{
          file_name: '归档合同.xlsx', storage_path: 'archive.xlsx', content_type: xlsxType,
        }] }
        if (sql.includes('FROM contract_export_items archive_item')) return { rows: [
          { contract_id: 'visible-contract-id', production_quote_id: 'quote', current_production_quote_id: 'quote', payload: {}, production_quote_payload: {}, readable: true, record_count: 2 },
          { contract_id: 'deleted-test-contract', production_quote_id: 'test-quote', current_production_quote_id: 'test-quote', payload: { business: 'original' }, production_quote_payload: { testRecordOwnerUnionId: TEST_RECORD_OWNER_UNION_ID }, deleted_at: new Date(), readable: true, record_count: 2 },
        ] }
        return { rows: [] }
      }
      const app = await buildApp(loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session', BUSINESS_DATA_DIR: businessDataDir }), { query } as never)
      t.after(() => app.close())
      const response = await app.inject({ url: `/api/supplier-contracts/visible/exports/${exportId}/file`, headers: { cookie: 'test_session=test' } })
      assert.equal(response.statusCode, unionId === TEST_RECORD_OWNER_UNION_ID ? 200 : 404, response.body)
      if (unionId !== TEST_RECORD_OWNER_UNION_ID) {
        const archive = captured.find(sql => sql.includes('FROM contract_export_items archive_item'))
        assert.ok(archive)
        assert.doesNotMatch(archive, /deleted_at IS NULL/, 'deleted test contracts remain part of the original file')
      } else assert.deepEqual(response.rawPayload, exportContent)
    }
  }
  assert.deepEqual(await fs.readFile(path.join(businessDataDir, 'archive.xlsx')), exportContent)
})

test('contract scoped readers and editors download existing archives with access only and no issue policy or writes', async t => {
  const businessDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-contract-scoped-archive-'))
  await fs.writeFile(path.join(businessDataDir, 'archive.xlsx'), exportContent)
  t.after(() => fs.rm(businessDataDir, { recursive: true, force: true }))
  for (const role of ['workspace_reader', 'workspace_editor']) {
    const calls: Array<{ sql: string; params?: unknown[] }> = []
    let revoked = false
    const query = async (sql: string, params?: unknown[]) => {
      calls.push({ sql, params })
      if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'scoped-user', user_id: 'user', name: '合同阅读' }] }
      if (sql.includes('FROM personnel_workspace_scopes')) return { rows: revoked ? [] : [{ role_code: role, workspace: 'contract' }] }
      if (sql.includes('FROM role_assignments')) return { rows: [{ code: role, workspace: 'contract' }] }
      if (sql.includes('FROM supplier_contracts c')) return { rows: [{ id: 'visible-contract' }] }
      if (sql.includes('FROM contract_export_records e')) return { rows: [{ file_name: '归档合同.xlsx', storage_path: 'archive.xlsx', content_type: xlsxType }] }
      if (sql.includes('FROM contract_export_items archive_item')) return { rows: [{
        contract_id: 'visible-contract', production_quote_id: 'quote', current_production_quote_id: 'quote',
        payload: {}, production_quote_payload: {}, readable: true, record_count: 1,
      }] }
      throw new Error(`Unexpected scoped archive query: ${sql}`)
    }
    const app = await buildApp(loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session', BUSINESS_DATA_DIR: businessDataDir }), { query } as never)
    t.after(() => app.close())
    const download = () => app.inject({
      url: `/api/supplier-contracts/visible/exports/${exportId}/file`, headers: { cookie: 'test_session=test' },
    })
    const response = await download()
    assert.equal(response.statusCode, 200, response.body)
    assert.deepEqual(response.rawPayload, exportContent)
    assert.equal(calls.some(call => /^\s*(?:UPDATE|INSERT|DELETE)/.test(call.sql)), false)
    assert.equal(calls.some(call => call.params?.includes('contract.export')), false)
    revoked = true
    assert.equal((await download()).statusCode, 403)
  }
})

test('archive reading permission is checked again after loading file bytes before any download is sent', async t => {
  const businessDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aibj-contract-download-recheck-'))
  await fs.writeFile(path.join(businessDataDir, 'archive.xlsx'), exportContent)
  t.after(() => fs.rm(businessDataDir, { recursive: true, force: true }))
  let checks = 0
  const query = async (sql: string) => {
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'buyer', user_id: 'buyer', name: '采购员' }] }
    if (sql.includes('SELECT DISTINCT r.code')) return { rows: [{ code: 'purchaser' }] }
    if (sql.includes('FROM supplier_contracts c')) return { rows: [{ id: 'visible-contract' }] }
    if (sql.includes('FROM contract_export_records e')) return { rows: [{ file_name: '归档.xlsx', storage_path: 'archive.xlsx' }] }
    if (sql.includes('FROM contract_export_items archive_item')) return { rows: [{
      contract_id: 'visible-contract', production_quote_id: 'quote', current_production_quote_id: 'quote',
      payload: {}, production_quote_payload: {}, readable: ++checks === 1, record_count: 1,
    }] }
    throw new Error(`Unexpected recheck query: ${sql}`)
  }
  const app = await buildApp(loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session', BUSINESS_DATA_DIR: businessDataDir }), { query } as never)
  t.after(() => app.close())
  const response = await app.inject({ url: `/api/supplier-contracts/visible/exports/${exportId}/file`, headers: { cookie: 'test_session=test' } })
  assert.equal(response.statusCode, 404, 'a changed scope during file loading must not return the old authorized bytes')
  assert.equal(response.json().error, 'export_not_found')
  assert.deepEqual(await fs.readFile(path.join(businessDataDir, 'archive.xlsx')), exportContent)
})
