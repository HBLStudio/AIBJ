import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { productionFollowerRequirementsSql } from './production-order-list-query.js'
import { registerProductionSkuGenerationRoute } from './production-sku-generation.js'
import { parseProductionSku, productionSkuMessages, productionSkuSeriesCodes } from './production-sku-generation-prompt.js'

const userRequirements = '1、类别：项链\n2、材质：S925\n3、电镀：14K厚金0.5咪+真空镀膜\n4、石头：6A白色莫桑石蛋形5x8mm*1粒\n5、总长度：45+5cm\n6、客户LOGO：\n7、其他生产要求：-----------'

test('the prompt has an exact follower-requirements user message and independent injected series numbers', () => {
  const messages = productionSkuMessages(userRequirements, { MON: '100', MOR: '07', GHN: '01' }, '不得输出解释')
  assert.equal(messages.length, 2)
  assert.equal(messages[0].role, 'system')
  assert.match(messages[0].content, /MON=100/)
  assert.match(messages[0].content, /MOR=07/)
  assert.match(messages[0].content, /GHN=01/)
  assert.match(messages[0].content, /石头尺寸.*只有.*一种/s)
  assert.match(messages[0].content, /长度.*石头尺寸前/)
  assert.match(messages[0].content, /电镀颜色代码/)
  assert.deepEqual(messages[1], { role: 'user', content: userRequirements })
})

test('SKU parser accepts a candidate series and rejects prose, lowercase and unlisted prefixes', () => {
  assert.deepEqual(parseProductionSku(' MON100-14K-45+5CM-5X8-0.5VA \n'), {
    sku: 'MON100-14K-45+5CM-5X8-0.5VA', series: 'MON', serial: '100',
  })
  assert.equal(parseProductionSku('SKU：MON100-14K'), null)
  assert.equal(parseProductionSku('mon100-14K'), null)
  assert.equal(parseProductionSku('UNKNOWN01-14K'), null)
  assert.ok(productionSkuSeriesCodes.includes('GHN'))
})

async function generationFixture(t: test.TestContext, source: string, currentSku: string | null = '原AI生成SKU') {
  const row = {
    id: 'order-1', follower_requirements: source, ai_generated_sku: currentSku,
    handler_union_id: 'test-user', salesperson_union_id: 'other-sales', workflow_status: '待合同下单',
  }
  let serialRows = [
    { series: 'MON', max_serial: '99', serial_width: 2 },
    { series: 'GHN', max_serial: '0', serial_width: 2 },
  ]
  const queries: Array<{ sql: string; values: unknown[] }> = []
  const query = async (sql: string, values: unknown[] = []) => {
    queries.push({ sql, values })
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'test-user', user_id: 'user-1', name: '测试用户' }] }
    if (sql.includes('FROM role_assignments')) return { rows: [{ code: 'production_reader' }] }
    if (sql.includes('WITH sku_values AS')) return { rows: serialRows.filter((item) => values[0].includes(item.series)) }
    if (sql.includes('FROM production_orders po')) return { rows: [{ ...row }] }
    return { rows: [] }
  }
  const pool = { query, connect: async () => ({ query, release: () => undefined }) } as unknown as Pool
  const app = Fastify()
  await app.register(cookie)
  await registerProductionSkuGenerationRoute(app, loadConfig({
    NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session', OPENAI_API_KEY: 'test-relay-key', PRODUCTION_WORKSPACE_TEST_ONLY: 'true',
  }), pool)
  t.after(() => app.close())
  const provider = t.mock.method(globalThis, 'fetch', async (_url: string | URL, _request?: RequestInit) =>
    Response.json({ choices: [{ message: { content: 'MON100-14K-45+5CM-5X8-0.5VA' } }] }))
  return {
    queries, provider, row,
    setSerialRows(rows: typeof serialRows) { serialRows = rows },
    generate: () => app.inject({
      method: 'POST', url: `/api/production-workspace/${row.id}/generate-sku`,
      headers: { cookie: 'test_session=test' },
      payload: { productionRequirements: '业务内容不能作为输入', followerRequirements: '未保存的浏览器内容', sku: 'OTHER-SKU' },
    }),
  }
}

test('the route sends only the saved follower requirements, injects independent counters and writes back a validated SKU', async (t) => {
  const f = await generationFixture(t, userRequirements)
  const response = await f.generate()
  assert.equal(response.statusCode, 200, response.body)
  assert.equal(f.provider.mock.callCount(), 1)
  const body = JSON.parse(String(f.provider.mock.calls[0].arguments[1]?.body)) as { messages: Array<{ role: string; content: string }> }
  assert.equal(body.messages.length, 2)
  assert.equal(body.messages[1].role, 'user')
  assert.equal(body.messages[1].content, userRequirements)
  assert.match(body.messages[0].content, /MON=100/)
  assert.match(body.messages[0].content, /GHN=01/)
  const reads = f.queries.filter(({ sql }) => sql.includes('FROM production_orders po') && !sql.includes('WITH sku_values AS'))
  assert.equal(reads.length, 2)
  for (const { sql, values } of reads) {
    assert.ok(sql.includes(`${productionFollowerRequirementsSql} AS follower_requirements`))
    assert.match(sql, /po\.payload->>'origin' = 'test'/)
    assert.equal(values[0], f.row.id)
  }
  assert.ok(f.queries.some(({ sql, values }) => sql.includes('pg_advisory_xact_lock') && values[0] === 'production-sku-series:MON'))
  const write = f.queries.find(({ sql }) => sql.includes('UPDATE production_orders'))
  assert.match(write?.sql ?? '', /jsonb_set.*\{aiGeneratedSku\}/)
  assert.deepEqual(write?.values, [f.row.id, 'MON100-14K-45+5CM-5X8-0.5VA'])
  assert.deepEqual(response.json(), { aiGeneratedSku: 'MON100-14K-45+5CM-5X8-0.5VA' })
})

test('blank follower requirements do not call the provider or change a prior SKU', async (t) => {
  const f = await generationFixture(t, ' \n ')
  const response = await f.generate()
  assert.equal(response.statusCode, 400, response.body)
  assert.equal(response.json().error, 'ai_sku_generation_follower_requirements_required')
  assert.equal(f.provider.mock.callCount(), 0)
  assert.ok(!f.queries.some(({ sql }) => sql.includes('UPDATE production_orders')))
})

test('an invalid relay key returns a clear error without writing the production order', async (t) => {
  const f = await generationFixture(t, userRequirements)
  f.provider.mock.mockImplementationOnce(async () => new Response('{"code":"INVALID_API_KEY"}', { status: 401 }))
  const response = await f.generate()
  assert.equal(response.statusCode, 502, response.body)
  assert.equal(response.json().error, 'ai_sku_generation_invalid_api_key')
  assert.ok(!f.queries.some(({ sql }) => sql.includes('UPDATE production_orders')))
})

test('a model result outside the generated format and injected sequence is rejected', async (t) => {
  const f = await generationFixture(t, userRequirements)
  f.provider.mock.mockImplementationOnce(async () => Response.json({ choices: [{ message: { content: 'MON101-14K-5X8' } }] }))
  const response = await f.generate()
  assert.equal(response.statusCode, 502, response.body)
  assert.equal(response.json().error, 'ai_sku_generation_sequence_invalid')
  assert.ok(!f.queries.some(({ sql }) => sql.includes('UPDATE production_orders')))
})

for (const [field, expectedError] of [
  ['follower_requirements', 'production_order_follower_requirements_changed'],
  ['ai_generated_sku', 'ai_sku_generation_result_changed'],
] as const) {
  test(`generation protects a concurrent change to ${field}`, async (t) => {
    const f = await generationFixture(t, userRequirements)
    f.provider.mock.mockImplementationOnce(async () => {
      f.row[field] = '另一会话保存的内容'
      return Response.json({ choices: [{ message: { content: 'MON100-14K-45+5CM-5X8-0.5VA' } }] })
    })
    const response = await f.generate()
    assert.equal(response.statusCode, 409, response.body)
    assert.equal(response.json().error, expectedError)
    assert.ok(!f.queries.some(({ sql }) => sql.includes('UPDATE production_orders')))
  })
}

test('a series counter changed during generation rejects the stale number', async (t) => {
  const f = await generationFixture(t, userRequirements)
  f.provider.mock.mockImplementationOnce(async () => {
    f.setSerialRows([
      { series: 'MON', max_serial: '100', serial_width: 3 },
      { series: 'GHN', max_serial: '0', serial_width: 2 },
    ])
    return Response.json({ choices: [{ message: { content: 'MON100-14K-45+5CM-5X8-0.5VA' } }] })
  })
  const response = await f.generate()
  assert.equal(response.statusCode, 409, response.body)
  assert.equal(response.json().error, 'ai_sku_generation_sequence_changed')
  assert.ok(!f.queries.some(({ sql }) => sql.includes('UPDATE production_orders')))
})
