import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import ExcelJS from 'exceljs'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { Client, Pool } from 'pg'
import { loadConfig } from '../shared/config.js'
import { registerReferenceDataRoutes } from '../api/src/reference-data-routes.js'
import { overwriteSupplierRoster } from '../api/src/supplier-roster-overwrite.js'
import { resolveSupplierIdentity } from '../api/src/supplier-roster-identity.js'
import { clearDepartedSupplierPurchaser } from '../api/src/supplier-purchaser-departure.js'

// Only the owner-created ephemeral cluster may run this executable. Never load .env.
const url = process.env.AIBJ_SUPPLIER_IDENTITY_TEST_DATABASE_URL
const marker = process.env.AIBJ_SUPPLIER_IDENTITY_TEST_MARKER
if (process.env.AIBJ_TEST_MODE !== '1' || process.env.NODE_ENV !== 'test' || !url
  || !marker || !/^[0-9a-f-]{36}$/i.test(marker)) throw new Error('Owned supplier test database required')
const target = new URL(url)
if (!['127.0.0.1', 'localhost'].includes(target.hostname) || !/^\/aibj_ci_[a-f0-9]+$/.test(target.pathname)) {
  throw new Error('Owned loopback supplier test database required')
}
const client = new Client({ connectionString: url, statement_timeout: 20000 })
const pool = new Pool({ connectionString: url, max: 4, statement_timeout: 20000 })
const app = Fastify()
const config = loadConfig({ NODE_ENV: 'test', DATABASE_URL: url, AUTH_SESSION_COOKIE: 'aibj_session' })
const suffix = randomUUID().slice(0, 8)
const actor = `on_roster_api_${suffix}`
const buyerName = `采购验收${suffix}`
const checks: string[] = []
const table = encodeURIComponent('供应商花名册')
let header: { cookie: string }
const req = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', endpoint: string, payload?: object) => app.inject({ method, url: endpoint, headers: header, payload })
const importRow = (supplierName: string, supplierCode?: string) => ({ rowNumber: 2, supplierName, purchaser: actor, ...(supplierCode ? { supplierCode } : {}) })
const create = async (name: string) => {
  const response = await req('POST', `/api/data/tables/${table}/records`, { fields: { 供应商名称: name, 采购员: actor, 货期: 14 } })
  assert.equal(response.statusCode, 201, response.body)
  return response.json().record as { id: string; sourceVersion: number; values: Record<string, string> }
}
try {
  await client.connect()
  const markerCheck = await client.query('SELECT marker FROM public.aibj_isolated_supplier_test_marker WHERE marker=$1', [marker])
  assert.equal(markerCheck.rowCount, 1, 'ephemeral cluster ownership marker')
  // Fixtures are committed only inside this owned disposable database, so real route
  // transactions on independent pooled connections see exactly the same records.
  const person = (await client.query('INSERT INTO users(feishu_union_id,name) VALUES($1,$2) RETURNING id', [actor, buyerName])).rows[0]
  const role = (await client.query("SELECT id FROM roles WHERE code='purchaser'")).rows[0]
  assert.ok(role)
  await client.query('INSERT INTO role_assignments(user_id,role_id) VALUES($1,$2)', [person.id, role.id])
  await client.query("INSERT INTO data_table_grants(category,union_id,permission,created_by_union_id) VALUES('供应商花名册',$1,'edit',$1)", [actor])
  const session = randomUUID()
  await client.query("INSERT INTO auth_sessions(id,union_id,name,expires_at) VALUES($1,$2,$3,now()+interval '1 hour')", [session, actor, buyerName])
  header = { cookie: `aibj_session=${session}` }
  await app.register(cookie)
  await registerReferenceDataRoutes(app, config, pool)
  await app.ready()
  const anonymous = await app.inject({ method: 'GET', url: '/api/data/suppliers/export.xlsx' })
  assert.equal(anonymous.statusCode, 401)
  const deniedPerson = `on_denied_${suffix}`
  await client.query('INSERT INTO users(feishu_union_id,name) VALUES($1,$2)', [deniedPerson, '无权验收'])
  const deniedSession = randomUUID()
  await client.query("INSERT INTO auth_sessions(id,union_id,name,expires_at) VALUES($1,$2,'无权验收',now()+interval '1 hour')", [deniedSession, deniedPerson])
  const denied = await app.inject({ method: 'GET', url: '/api/data/suppliers/export.xlsx', headers: { cookie: `aibj_session=${deniedSession}` } })
  assert.equal(denied.statusCode, 403)
  checks.push('actual export route denies anonymous and ungranted users')

  const original = await create(`原名${suffix}`)
  const code = original.values.供应商唯一编号
  assert.match(code, /^SUP-\d{5,}$/)
  const renamed = await req('PUT', `/api/data/tables/${table}/records/${original.id}`, {
    fields: { 供应商名称: `新名${suffix}` }, sourceVersion: original.sourceVersion,
  })
  assert.equal(renamed.statusCode, 200, renamed.body)
  assert.equal(renamed.json().record.values.供应商唯一编号, code)
  const forged = await req('PUT', `/api/data/tables/${table}/records/${original.id}`, {
    fields: { 供应商唯一编号: 'SUP-99999999' }, sourceVersion: renamed.json().record.sourceVersion,
  })
  assert.equal(forged.statusCode, 400)
  const history = await client.query('SELECT name FROM supplier_name_history WHERE supplier_code=$1 ORDER BY name', [code])
  assert.equal(history.rows.length, 2)
  const list = await req('GET', `/api/data/tables/${table}/records?search=${code}`)
  assert.equal(list.statusCode, 200, list.body)
  assert.equal(list.json().records[0].values.供应商唯一编号, code)
  assert.ok(list.json().columns.includes('供应商唯一编号'))
  assert.ok(list.json().columns.indexOf('供应商唯一编号') < list.json().columns.indexOf('供应商名称'))
  checks.push('actual create/rename/list-search preserve immutable code and exact history; forged edit rejected')

  const importedName = `导入${suffix}`
  const imported = await req('POST', '/api/data/suppliers/import', { rows: [importRow(importedName)] })
  assert.equal(imported.statusCode, 200, imported.body)
  assert.equal(imported.json().results[0].status, 'created', imported.body)
  const importedRecord = (await client.query("SELECT id,supplier_code,payload FROM reference_records WHERE payload #>> '{fields,供应商名称}'=$1", [importedName])).rows[0]
  const replay = await req('POST', '/api/data/suppliers/import', { rows: [importRow(importedName, importedRecord.supplier_code)] })
  assert.equal(replay.json().results[0].status, 'existing', replay.body)
  const mismatch = await req('POST', '/api/data/suppliers/import', { rows: [importRow(`冒用${suffix}`, importedRecord.supplier_code)] })
  assert.equal(mismatch.json().results[0].status, 'failed', mismatch.body)
  const unknownCode = await req('POST', '/api/data/suppliers/import', { rows: [importRow(`不存在编号${suffix}`, 'SUP-99999999')] })
  assert.equal(unknownCode.json().results[0].status, 'failed', unknownCode.body)
  assert.equal((await client.query("SELECT count(*)::int AS n FROM reference_records WHERE payload #>> '{fields,供应商名称}'=$1", [`不存在编号${suffix}`])).rows[0].n, 0)
  checks.push('actual import endpoint creates, replays exact identity once and rejects code/name mismatch or unknown supplied code')

  // Full-overwrite input must retain every active row by its exact identity.
  await client.query("INSERT INTO system_settings(key,value) VALUES('supplier_roster_sync_pause','{\"paused\":true}') ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value")
  const source = async () => (await client.query(`SELECT r.supplier_code AS "supplierCode", r.payload #>> '{fields,供应商名称}' AS "supplierName", u.name AS purchaser
    FROM reference_records r JOIN users u ON u.feishu_union_id=r.payload #>> '{fields,采购员}'
    WHERE r.category='供应商花名册' AND r.deleted_at IS NULL ORDER BY r.id`)).rows
  const sourceRows = (await source()).map((row, index) => ({ rowNumber: index + 2, ...row }))
  let backupCount = 0
  const options = { sourceFile: 'isolated.xlsx', sourceSha256: 'a'.repeat(64), saveBackup: async () => { backupCount++ } }
  const changed = sourceRows.map(row => row.supplierCode === code ? { ...row, supplierName: `覆写新名${suffix}` } : row)
  const outcome = await overwriteSupplierRoster(pool, changed, options)
  assert.equal(outcome.updated, 1)
  assert.equal(backupCount, 1)
  assert.equal((await client.query('SELECT supplier_code FROM reference_records WHERE id=$1', [original.id])).rows[0].supplier_code, code)
  const withNew = [...changed, { rowNumber: changed.length + 2, supplierName: `覆写新增${suffix}`, purchaser: buyerName }]
  const newResult = await overwriteSupplierRoster(pool, withNew, { ...options, sourceSha256: 'b'.repeat(64) })
  assert.equal(newResult.inserted, 1)
  const invalidRows = (await source()).map((row, index) => ({ rowNumber: index + 2, ...row }))
  delete invalidRows[0].supplierCode
  await assert.rejects(overwriteSupplierRoster(pool, invalidRows, options), /code_required_for_existing_name/)
  const beforeFail = JSON.stringify((await client.query('SELECT id,payload,source_version,deleted_at FROM reference_records ORDER BY id')).rows)
  await assert.rejects(overwriteSupplierRoster(pool, (await source()).map((row, index) => ({ rowNumber: index + 2, ...row, supplierName: `${row.supplierName}-失败` })), {
    ...options, saveBackup: async () => { throw new Error('backup_failed') },
  }), /backup_failed/)
  assert.equal(JSON.stringify((await client.query('SELECT id,payload,source_version,deleted_at FROM reference_records ORDER BY id')).rows), beforeFail)
  checks.push('real overwrite retains codes on rename, captures inserted code, refuses name-only reuse and backup failure rolls back')

  const duplicateName = `歧义${suffix}`
  const deletedIdentity = (await client.query("INSERT INTO reference_records(category,business_id,payload,deleted_at) VALUES('供应商花名册',$1,$2,now()) RETURNING supplier_code", [randomUUID(), { fields: { 供应商名称: duplicateName, 采购员: actor } }])).rows[0]
  const activeIdentity = (await client.query("INSERT INTO reference_records(category,business_id,payload) VALUES('供应商花名册',$1,$2) RETURNING supplier_code", [randomUUID(), { fields: { 供应商名称: duplicateName, 采购员: actor } }])).rows[0]
  assert.notEqual(deletedIdentity.supplier_code, activeIdentity.supplier_code)
  await assert.rejects(resolveSupplierIdentity(pool, { supplierName: duplicateName }), /ambiguous/)
  assert.equal((await resolveSupplierIdentity(pool, { supplierCode: activeIdentity.supplier_code, supplierName: duplicateName })).supplierCode, activeIdentity.supplier_code)
  const ambiguousReplay = await req('POST', '/api/data/suppliers/import', { rows: [importRow(duplicateName)] })
  assert.equal(ambiguousReplay.json().results[0].status, 'failed', ambiguousReplay.body)
  checks.push('actual SQL refuses active+deleted same-name ambiguity; explicit identity remains exact')

  const exportResponse = await req('GET', '/api/data/suppliers/export.xlsx')
  assert.equal(exportResponse.statusCode, 200, exportResponse.body)
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(exportResponse.rawPayload as never)
  const sheet = workbook.getWorksheet('供应商花名册')!
  assert.equal(sheet.getCell('A1').value, '供应商唯一编号')
  const expected = (await client.query("SELECT supplier_code,payload #>> '{fields,供应商名称}' AS name,deleted_at FROM reference_records WHERE category='供应商花名册' ORDER BY created_at,id")).rows
  assert.equal(sheet.rowCount - 1, expected.length)
  expected.forEach((row, index) => {
    assert.equal(sheet.getCell(index + 2, 1).value, row.supplier_code)
    assert.equal(sheet.getCell(index + 2, 2).value, row.name)
  })
  await client.query("DELETE FROM data_table_grants WHERE union_id=$1 AND category='供应商花名册'", [actor])
  assert.equal((await req('GET', '/api/data/suppliers/export.xlsx')).statusCode, 403)
  checks.push('actual exported Excel reread: all rows code/name stay aligned including deleted identity; grant revocation takes effect')

  await client.query("INSERT INTO data_table_grants(category,union_id,permission) VALUES('供应商花名册',$1,'edit')", [actor])
  await client.query("UPDATE reference_records SET sync_status='pending', last_sync_error='historical', feishu_record_id='rec-historical' WHERE id=$1", [original.id])
  const legacyView = await req('GET', `/api/data/tables/${table}/records?syncStatus=pending&search=${code}`)
  assert.equal(legacyView.statusCode, 200, legacyView.body)
  assert.deepEqual(legacyView.json().records.map((record: { id: string }) => record.id), [original.id])
  const deleted = await req('DELETE', `/api/data/tables/${table}/records/${original.id}`)
  assert.equal(deleted.statusCode, 200, deleted.body)
  assert.deepEqual((await client.query('SELECT supplier_code, feishu_record_id, last_sync_error, deleted_at IS NOT NULL AS deleted FROM reference_records WHERE id=$1', [original.id])).rows, [
    { supplier_code: code, feishu_record_id: 'rec-historical', last_sync_error: 'historical', deleted: true },
  ])
  await client.query('UPDATE users SET is_active=false WHERE feishu_union_id=$1', [actor])
  assert.ok(await clearDepartedSupplierPurchaser(pool, config, { unionId: actor, name: buyerName }) > 0)
  assert.equal((await client.query("SELECT payload #>> '{fields,采购员}' AS purchaser FROM reference_records WHERE id=$1", [importedRecord.id])).rows[0].purchaser, null)
  assert.equal((await client.query("SELECT 1 FROM jobs WHERE job_type IN ('feishu.reference.write','feishu.reference.sync') OR payload->>'reason'='supplier_roster_changed'")).rowCount, 0)
  assert.equal((await client.query("SELECT 1 FROM outbox_messages WHERE topic='feishu.reference.write'")).rowCount, 0)
  checks.push('create, rename, import, overwrite, soft delete and purchaser departure save locally with no Feishu sync tasks')
  console.info(JSON.stringify({ ok: true, checks }))
} finally {
  await app.close().catch(() => undefined)
  await pool.end().catch(() => undefined)
  await client.end().catch(() => undefined)
}
