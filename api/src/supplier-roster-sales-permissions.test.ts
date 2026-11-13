import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import type {Pool} from 'pg'
import {loadConfig} from '../../shared/config.js'
import {getDataTablePermissions} from './data-table-permissions.js'
import {registerDataTablePermissionRoutes} from './data-table-permission-routes.js'
import {registerReferenceDataRoutes} from './reference-data-routes.js'
import { sendBusinessNotification } from './feishu-business-notifications.js'
import { summarizeSupplierDuplicates } from './supplier-roster-duplicates.js'

const roster='供应商花名册'
const base='/api/data/tables/'+encodeURIComponent(roster)
test('an ordinary active sales assignment blocks old roster grants and manager fallback under every current identity',async()=>{
  for(const actingAsRole of [null,'sales','quoter','order_follower','super_admin']) {
    const pool={query:async()=>({rows:[{category:roster,permission:'edit',manager:true,roster_blocked:true}]})} as never
    const permissions=await getDataTablePermissions(pool,{unionId:'person',actingAsRole})
    assert.deepEqual(permissions.get(roster),{canRead:false,canEdit:false,canManage:false},String(actingAsRole))
    assert.equal(permissions.get('石头表')?.canRead,true)
  }
})

test('role changes immediately revoke old roster grants; inactive sales assignments do not block other staff', async () => {
  let isSales = false
  const pool = { query: async () => ({ rows: [{ category: roster, permission: 'edit', manager: false, roster_blocked: isSales }] }) } as never
  assert.equal((await getDataTablePermissions(pool, { unionId: 'person' })).get(roster)?.canEdit, true)
  isSales = true
  assert.deepEqual((await getDataTablePermissions(pool, { unionId: 'person' })).get(roster), { canRead: false, canEdit: false, canManage: false })
  isSales = false
  assert.equal((await getDataTablePermissions(pool, { unionId: 'person' })).get(roster)?.canRead, true)
  assert.equal((await getDataTablePermissions(pool, { unionId: 'person', actingAsRole: 'sales' })).get(roster)?.canRead, false)
})

async function fixture(t:test.TestContext, sales=false) {
  const state={targetSales:true,targetActive:true,writes:[] as string[],dataReads:0,candidateSql:''}
  const query=async(sql:string)=>{
    if(sql.includes('FROM auth_sessions')) return {rows:[{union_id:'actor',user_id:'actor-user',name:'管理者'}]}
    if(sql.includes('LEFT JOIN data_table_grants')) return {rows:[{category:roster,permission:'edit',manager:true,roster_blocked:sales}]}
    if(sql.includes('FROM reference_records')) {state.dataReads++;return {rows:[]}}
    if(sql.includes('strpos(lower(name)')) {state.candidateSql=sql;return {rows:[]}}
    return {rows:[]}
  }
  const client={query:async(sql:string)=>{
    state.writes.push(sql)
    if(sql.includes('SELECT is_active')) return {rows:[{is_active:state.targetActive}]}
    if(sql.includes('AS roster_blocked FROM users u')) return {rows:[{roster_blocked:state.targetSales}]}
    if(sql.includes('RETURNING union_id')) return {rows:[{union_id:'target'}]}
    return {rows:[]}
  },release(){}}
  const app=Fastify()
  await app.register(cookie)
  const pool={query,connect:async()=>client} as unknown as Pool
  const config=loadConfig({NODE_ENV:'test',AUTH_SESSION_COOKIE:'test_session'})
  await registerReferenceDataRoutes(app,config,pool)
  await registerDataTablePermissionRoutes(app,config,pool)
  t.after(()=>app.close())
  const request=(method:'GET'|'PUT'|'POST'|'DELETE',url:string,payload?:object)=>app.inject({method,url,payload,cookies:{test_session:'test'}})
  return {state,request}
}

test('sales cannot read roster records, logs, permissions, purchasers or import through an old grant',async t=>{
  const f=await fixture(t,true)
  for(const path of ['/records','/records/record','/duplicate-marks','/change-logs','/permissions']) assert.equal((await f.request('GET',base+path)).statusCode,403,path)
  for (const [method, path] of [['POST', '/records'], ['PUT', '/records/batch'], ['PUT', '/records/paste'], ['PUT', '/records/record'], ['PUT', '/records/record/images'], ['DELETE', '/records/record'], ['PUT', '/permissions']] as const) {
    assert.equal((await f.request(method, base + path)).statusCode, 403, method + path)
  }
  assert.equal((await f.request('GET','/api/data/purchasers')).statusCode,403)
  assert.equal((await f.request('POST','/api/data/suppliers/import',{rows:[]})).statusCode,403)
  assert.equal(f.state.dataReads,0)
  assert.deepEqual(f.state.writes,[])
})

for(const permission of ['read','edit']) test('granting roster '+permission+' to sales is rejected after the target lock, but removal works',async t=>{
  const f=await fixture(t)
  const response=await f.request('PUT',base+'/permissions',{unionId:'target',permission,enabled:true})
  assert.equal(response.statusCode,400,response.body)
  assert.equal(response.json().error,'supplier_roster_sales_forbidden')
  assert.ok(f.state.writes.some(sql=>sql.includes('FOR UPDATE')))
  assert.ok(f.state.writes.includes('ROLLBACK'))
  assert.equal(f.state.writes.some(sql=>sql.includes('INSERT INTO data_table_grants')),false)
  assert.equal(f.state.writes.some(sql=>sql.includes('INSERT INTO data_table_permission_events') || sql === 'COMMIT'),false)
  const removed=await f.request('PUT',base+'/permissions',{unionId:'target',permission,enabled:false})
  assert.equal(removed.statusCode,200,removed.body)
  f.state.targetSales=false
  const granted=await f.request('PUT',base+'/permissions',{unionId:'target',permission,enabled:true})
  assert.equal(granted.statusCode,200,granted.body)
})

test('roster candidate searches exclude sales, other tables retain their candidates',async t=>{
  const f=await fixture(t)
  assert.equal((await f.request('GET','/api/data/permission-people?q=员工&category='+encodeURIComponent(roster))).statusCode,200)
  assert.match(f.state.candidateSql,/NOT EXISTS/)
  assert.match(f.state.candidateSql,/r\.code = 'sales'/)
  await f.request('GET','/api/data/permission-people?q=员工&category='+encodeURIComponent('石头表'))
  assert.doesNotMatch(f.state.candidateSql,/r\.code = 'sales'/)
})

test('queued roster notices recheck permissions at delivery and never send to sales with retained grants', async t => {
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('forbidden_external_delivery') })
  for (const type of ['supplier.roster.duplicates', 'supplier.roster.purchaser_departed']) {
    const writes: string[] = []
    const pool = { query: async (sql: string) => {
      if (sql.includes('FROM notifications')) return { rows: [{ notification_type: type, recipient_union_id: 'sales', feishu_message_id: null }] }
      if (sql.includes('LEFT JOIN data_table_grants')) return { rows: [{ category: roster, permission: 'edit', manager: true, roster_blocked: true }] }
      writes.push(sql)
      return { rows: [] }
    } } as unknown as Pool
    assert.equal(await sendBusinessNotification(pool, loadConfig({ NODE_ENV: 'test' }), 'notice'), null)
    assert.deepEqual(writes, ["UPDATE notifications SET feishu_status = 'not_applicable' WHERE id = $1"])
  }
})

test('authorized non-sales roster staff still receive a queued notice once', async t => {
  let sends = 0
  let receipt: string | null = null
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
    if (String(input).includes('/auth/')) return Response.json({ code: 0, tenant_access_token: 'fixture-token', expire: 7200 })
    sends++
    return Response.json({ code: 0, data: { message_id: 'fixture-receipt' } })
  })
  const pool = { query: async (sql: string) => {
    if (sql.includes('FROM notifications')) return { rows: [{ notification_type: 'supplier.roster.duplicates', recipient_union_id: 'staff',
      title: '供应商重复归属预警', body: '请核对资料', created_at: '2026-11-12T01:00:00Z', feishu_message_id: receipt }] }
    if (sql.includes('LEFT JOIN data_table_grants')) return { rows: [{ category: roster, permission: 'edit', manager: false, roster_blocked: false }] }
    if (sql.includes('UPDATE notifications')) receipt = 'fixture-receipt'
    return { rows: [] }
  } } as unknown as Pool
  const config = loadConfig({ NODE_ENV: 'test', FEISHU_APP_ID: 'roster-fixture', FEISHU_APP_SECRET: 'fixture-secret' })
  assert.equal(await sendBusinessNotification(pool, config, 'notice'), 'fixture-receipt')
  assert.equal(await sendBusinessNotification(pool, config, 'notice'), 'fixture-receipt')
  assert.equal(sends, 1)
})

test('duplicate roster reminders use the active non-sales editor audience', async () => {
  let audienceSql = ''
  let writes = 0
  const query = async (sql: string) => {
    if (sql.includes('FROM reference_records')) return { rows: [{ supplier: '供应商样本', purchasers: ['甲', '乙'], rows: 2 }] }
    if (sql.includes('SELECT DISTINCT u.feishu_union_id')) { audienceSql = sql; return { rows: [] } }
    if (sql.includes('INSERT INTO notifications')) writes++
    return { rows: [] }
  }
  const result = await summarizeSupplierDuplicates({ connect: async () => ({ query, release() {} }) } as unknown as Pool,
    { WEB_BASE_URL: 'https://example.test' }, { summaryDate: '2026-11-12' })
  assert.equal(result.duplicates.length, 1)
  assert.equal(writes, 0)
  assert.match(audienceSql, /AND NOT \(EXISTS/)
  assert.match(audienceSql, /ra\.is_active = true AND r\.code = 'sales'/)
})
