import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { calculateQuoteCost } from '../../shared/quote-calculation.js'
import { registerQuoteRoutes } from './quotes.js'
import { registerQuoteDetailRoutes } from './quote-details.js'
import { registerQuotePricingRoutes } from './quote-pricing.js'
import { quoteResponseForScope } from './quote-supplier-visibility.js'

const secret = '供应商保密样本'
const referenceFields = { 商品名: '珍珠', 每颗单价: '2', 供应商: secret, supplier_name: secret, 备注: '正常参考备注' }
async function fixture(t: test.TestContext, roles = ['sales'], actingAsRole: string | null = null) {
  const state = {
    fields: { 材质: 'S925', 款式: '戒指', 银价: '16', 银价来源: 'manual', 倒模重量: '0', 报价数量: '1', 报价员: [{id:'person',id_type:'union_id'}] } as Record<string, unknown>,
    rows: [{ id: 'pearl', groupKey: '珍珠费', sourceType: 'reference', referenceBusinessId: 'P-1', referenceCategory: '珍珠费表',
      referenceSnapshot: {sourceVersion: 1, fields: referenceFields}, auxiliaryInfo: '', unitPrice: '2', quantity: '3', subtotal: '6', note: '' }],
    calculation: undefined as unknown,
    version: 1,
  }
  state.calculation = calculateQuoteCost('S925', state.fields, state.rows)
  const quote = () => ({ id: 'quote-id', feishu_record_id: null, owner_id: 'user', status: roles.includes('sales') ? 'business_confirmation' : 'quote_review',
    payload: {fields: structuredClone(state.fields)}, version: state.version, updated_at: new Date('2026-11-12T00:00:00Z') })
  const query = async (sql: string, values: unknown[] = []) => {
    if (sql.includes('FROM auth_sessions')) return {rows:[{union_id:'person',user_id:'user',name:'测试用户',acting_as_role:actingAsRole}],rowCount:1}
    if (sql.includes('SELECT DISTINCT r.code')) return {rows:roles.map(code=>({code})),rowCount:roles.length}
    if (sql.includes('SELECT p.role_code')) return {rows:[{role_code:actingAsRole}],rowCount:1}
    if (sql.includes('FROM quotes q') || sql.includes('FROM quotes WHERE') && sql.includes('FOR UPDATE')) return {rows:[quote()],rowCount:1}
    if (sql.includes('FROM quote_detail_sets')) return {rows:[{rows:structuredClone(state.rows),version:1,casting_fee_suppressed:false}],rowCount:1}
    if (sql.includes('FROM reference_records')) return {rows:[{business_id:'P-1',feishu_record_id:'P-1',source_version:1,payload:{fields:structuredClone(referenceFields)}}],rowCount:1}
    if (sql.includes('SELECT inputs')) return {rows:[{inputs:state.calculation,result_amount:'6.24'}],rowCount:1}
    if (sql.startsWith('INSERT INTO quote_detail_sets')) state.rows=JSON.parse(String(values[2]))
    if (sql.startsWith('UPDATE quotes SET payload')) { state.fields=(values[1] as {fields:Record<string,unknown>}).fields; state.version=Number(values[2]) }
    if (sql.includes('INSERT INTO quote_calculations')) state.calculation=structuredClone(values[3])
    return {rows:[],rowCount:0}
  }
  const pool={query,connect:async()=>({query,release(){}})} as unknown as Pool
  const app=Fastify()
  await app.register(cookie)
  const config=loadConfig({NODE_ENV:'test',AUTH_SESSION_COOKIE:'test_session'})
  await registerQuoteRoutes(app,config,pool)
  await registerQuoteDetailRoutes(app,config,pool)
  await registerQuotePricingRoutes(app,config,pool)
  t.after(()=>app.close())
  const request=(method:'GET'|'PUT'|'PATCH', suffix='', payload?:object)=>app.inject({method,url:'/api/quotes/quote-id'+suffix,payload,cookies:{test_session:'test'}})
  return {state,request}
}

test('sales responses hide reference supplier identities in detail, rows, pricing and every save response',async t=>{
  const f=await fixture(t)
  const before=structuredClone(f.state.calculation)
  for(const suffix of ['', '/detail-rows', '/pricing-inputs', '/pricing-inputs?previewMaterial=S925&previewStyle=戒指']) {
    const response=await f.request('GET',suffix)
    assert.equal(response.statusCode,200,response.body)
    assert.equal(response.body.includes(secret),false,suffix+' leaked supplier')
    assert.equal(response.json().calculation.result,6.24)
  }
  const detail=await f.request('GET','/detail-rows')
  for(const [method,suffix,body] of [
    ['PUT','/detail-rows',{rows:detail.json().rows}],
    ['PATCH','',{specification:'正常规格'}],
    ['PUT','/pricing-inputs',{quoteQuantity:'2'}],
  ] as const) {
    const response=await f.request(method,suffix,body)
    assert.equal(response.statusCode,200,response.body)
    assert.equal(response.body.includes(secret),false,method+suffix+' leaked supplier')
    assert.equal(response.json().calculation.result,6.24)
  }
  assert.equal(f.state.rows[0].referenceSnapshot.fields.供应商,secret)
  assert.ok(JSON.stringify(before).includes(secret))
  assert.ok(JSON.stringify(f.state.calculation).includes(secret),'server pricing snapshot must remain intact')
})

for(const roles of [['quoter'],['super_admin'],['sales','quoter']]) {
  test(roles.join('+')+' keeps legitimate supplier reference access and pricing',async t=>{
    const f=await fixture(t,roles)
    for(const suffix of ['', '/detail-rows', '/pricing-inputs']) {
      const response=await f.request('GET',suffix)
      assert.equal(response.statusCode,200,response.body)
      assert.ok(response.body.includes(secret),suffix)
      assert.equal(response.json().calculation.result,6.24)
    }
  })
}

test('selecting sales identity does not inherit the account quotation or administrator response access', async t => {
  const f = await fixture(t, ['sales', 'quoter', 'super_admin'], 'sales')
  for (const suffix of ['', '/detail-rows', '/pricing-inputs']) {
    const response = await f.request('GET', suffix)
    assert.equal(response.statusCode, 200, response.body)
    assert.equal(response.body.includes(secret), false)
    assert.equal(response.json().calculation.result, 6.24)
  }
})

test('response filtering preserves amounts, missing values, ordinary notes, dates and the original server data', () => {
  const date = new Date('2026-11-12T00:00:00Z')
  const original = { updatedAt: date, rows: [null, { referenceSnapshot: { fields: {
    供应商: secret, supplier_name: secret, 'Supplier-ID': 'private-id', 供应商电话: 'private-phone',
    单价: 0, 数量: '', 缺失: null, 备注: '正常备注', supplierNote: '原有备注',
  } } }], result: 0 }
  const before = structuredClone(original)
  const response = quoteResponseForScope(original, { hasSalesRole: true, hasQuoterRole: false, isSuperAdmin: false })
  assert.deepEqual(original, before)
  assert.equal(response.updatedAt, date)
  assert.deepEqual(response.rows, [null, { referenceSnapshot: { fields: { 单价: 0, 数量: '', 缺失: null, 备注: '正常备注', supplierNote: '原有备注' } } }])
  assert.equal(response.result, 0)
  assert.equal(quoteResponseForScope(null, { hasSalesRole: true, hasQuoterRole: false, isSuperAdmin: false }), null)
})
