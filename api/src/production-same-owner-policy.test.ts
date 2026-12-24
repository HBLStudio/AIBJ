import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import multipart from '@fastify/multipart'
import type { Pool } from 'pg'
import { loadConfig } from '../../shared/config.js'
import { registerProductionWorkspaceRoutes } from './production-order-workspace.js'
import { registerProductionOrderSaveRoute } from './production-order-save.js'
import { getPolicyActionKeys } from './permission-policies.js'
import { getProductionSameOwnerPolicy, productionRecordAccess } from './production-same-owner-access.js'
import { productionSameOwnerTodoSql, productionVisibleListExpressions } from './production-same-owner-list-policy.js'
import { productionStatusSql } from './production-order-list-query.js'

type Role = 'sales' | 'order_follower' | 'production_reader'
type Policy = { role: Role; key: string; effect: 'allow' | 'deny'; published: boolean }
type Query = { sql: string; values: unknown[] }
const id = '8dbd52ce-798c-4a92-9cf8-44a57bdf11e1'
const baseKeys: Record<Role, string[]> = {
  sales: ['workspace.access', 'production.order.edit_sales', 'production.confirm_order', 'production.void'],
  order_follower: ['workspace.access', 'production.order.edit_follower', 'production.confirm_supplier', 'production.confirm_void'],
  production_reader: ['workspace.access'],
}
const deny = (role: Role, key: string, published = true): Policy => ({ role, key, effect: 'deny', published })

async function fixture(t: test.TestContext, role: Role = 'sales', extra: Policy[] = []) {
  const policies: Policy[] = Object.entries(baseKeys).flatMap<Policy>(([code, keys]) =>
    keys.map(key => ({ role: code as Role, key, effect: 'allow' as const, published: true }))).concat(extra)
  const queries: Query[] = []
  const row = {
    id, salesperson_union_id: 'person', handler_union_id: 'person', workflow_status: '待指派跟单员',
    feishu_record_id: null, create_method: 'manual', cad_result: null, order_type: '大货',
    sku: 'BUSINESS', business_sku: 'BUSINESS', follower_sku: 'HIDDEN-FOLLOWER', contract_status: null as string | null,
    created_at: '2026-11-01T00:00:00Z', product_images: [], row_height: null,
    payload: { followerSku: 'HIDDEN-FOLLOWER', followerRequirements: '跟单要求', supplier: '供应商',
      needsCadConfirmation: true, orderQuantity: 10, needsMold: false, remark: '原业务备注',
      finalConfirmationImages: [{ asset_id: 'final', name: '确认图.png', content_type: 'image/png' }] },
  }
  const allows = (code: string, key: string) => policies.some(p => p.role === code && p.key === key && p.published && p.effect === 'allow')
    && !policies.some(p => p.role === code && p.key === key && p.published && p.effect === 'deny')
  const query = async (sql: string, values: unknown[] = []) => {
    queries.push({ sql, values })
    if (sql.includes('FROM auth_sessions')) return { rows: [{ union_id: 'person', user_id: 'user', gray_enabled: true, acting_as_role: role }] }
    // Model real published deny rows, independently from missing allow rows.
    // The array role parameter distinguishes this query from getPolicyActionKeys.
    if (/SELECT DISTINCT (?:deny|p)\.action_key FROM permission_policies/.test(sql) && Array.isArray(values[1])) {
      assert.equal(values[0], 'production')
      assert.match(sql, /(?:deny|p)\.role_code\s*=\s*ANY\(\$2::text\[\]\)/)
      assert.match(sql, /(?:deny|p)\.is_published\s*=\s*true/)
      assert.match(sql, /(?:deny|p)\.effect\s*=\s*'deny'/)
      return { rows: policies.filter(p => (values[1] as string[]).includes(p.role) && p.published && p.effect === 'deny').map(p => ({ action_key: p.key })) }
    }
    if (sql.includes('SELECT p.role_code')) {
      const code = String(values[1])
      return { rows: allows(code, String(values[2])) ? [{ role_code: code }] : [] }
    }
    if (sql.includes('SELECT DISTINCT p.action_key')) {
      const code = String(values[1])
      return { rows: [...new Set(policies.filter(p => p.role === code && allows(code, p.key)).map(p => p.key))].map(action_key => ({ action_key })) }
    }
    // List SQL is inspected below, not evaluated by this fixture. In particular,
    // fixed count responses are never evidence that a SQL predicate is correct.
    if (/SELECT DISTINCT .* AS value/s.test(sql)) return { rows: [] }
    if (/^SELECT COUNT\(\*\)/.test(sql)) return { rows: [{ count: '0', all_count: '0' }] }
    if (sql.includes('AS "todo"')) return { rows: [{ view: 'todo', count: '0' }] }
    if (sql.includes('FROM production_orders po')) return { rows: [{ ...row, list_payload: row.payload }] }
    if (sql.includes('SELECT 1 FROM users')) return { rows: [{}] }
    if (sql.startsWith('SELECT id, name FROM users')) return { rows: [{ id: 'quoter-id', name: '报价员' }] }
    if (sql.includes('FROM reference_records r')) return { rows: [{ payload: { fields: { 供应商名称: '供应商' } }, purchaser_union_id: 'purchaser', purchaser_name: '采购员' }] }
    if (sql.includes('INSERT INTO production_quotes')) return { rows: [{ id: 'local-quote' }] }
    if (sql.includes('SELECT payload, supplier_name, purchaser_union_id FROM production_quotes')) {
      return { rows: [{ payload: { fields: {} }, supplier_name: '供应商', purchaser_union_id: 'purchaser' }] }
    }
    if (sql.includes('INSERT INTO labor_fee_confirmations')) return { rows: [{ id: 'local-labor' }] }
    return { rows: [] }
  }
  const pool = { query, connect: async () => ({ query, release() {} }) } as unknown as Pool
  const session = { userId: 'user', unionId: 'person', actingAsRole: role }
  const app = Fastify()
  await app.register(cookie)
  await app.register(multipart)
  const config = loadConfig({ NODE_ENV: 'test', AUTH_SESSION_COOKIE: 'test_session' })
  await registerProductionWorkspaceRoutes(app, config, pool)
  await registerProductionOrderSaveRoute(app, config, pool)
  t.after(() => app.close())
  const request = (suffix = '', method: 'GET' | 'PATCH' | 'POST' = 'GET', payload?: Record<string, unknown>) =>
    app.inject({ url: '/api/production-workspace' + suffix, method, headers: { cookie: 'test_session=test' }, payload })
  const policy = async () => getProductionSameOwnerPolicy(pool, session, new Set([role]), await getPolicyActionKeys(pool, session, 'production'))
  return { queries, row, request, policy, pool, session }
}

function noBusinessWrites(queries: Query[]) {
  assert.ok(!queries.some(q => /^(?:UPDATE|INSERT INTO) (?:production_orders|production_quotes|labor_fee_confirmations|file_assets|audit_logs)\b/.test(q.sql)))
  assert.ok(!queries.some(q => q.sql === 'COMMIT'))
}

for (const [role, targetRole, editKey, body, field] of [
  ['sales', 'order_follower', 'production.order.edit_follower', { followerSku: 'FORBIDDEN' }, 'canEditFollowerFields'],
  ['order_follower', 'sales', 'production.order.edit_sales', { remark: '禁止写入' }, 'canEditSalesFields'],
] as const) {
  test(`${role}: absence of current-role allow is not a deny of the counterpart responsibility`, async t => {
    const f = await fixture(t, role)
    const policy = await f.policy()
    assert.equal(policy?.role, targetRole)
    assert.ok(policy?.actionKeys.has(editKey))
    assert.ok(f.queries.some(q => Array.isArray(q.values[1]) && q.sql.includes("effect = 'deny'")))
    assert.equal((await f.request('/' + id, 'PATCH', body)).statusCode, 200)
  })

  test(`${role}: published current-role explicit edit deny blocks detail and actual save`, async t => {
    // There deliberately is no current-role allow for editKey: an independent
    // published deny must still be distinguished from the absent allow above.
    const f = await fixture(t, role, [deny(role, editKey)])
    assert.equal(await f.policy(), null)
    const detail = await f.request('/' + id)
    assert.equal(detail.statusCode, 200)
    assert.equal(detail.json()[field], false)
    const response = await f.request('/' + id, 'PATCH', body)
    assert.ok([403, 409].includes(response.statusCode), response.body)
    noBusinessWrites(f.queries)
  })

  test(`${role}: unpublished or another-role deny cannot disable an allowed bridge`, async t => {
    const f = await fixture(t, role, [deny(role, editKey, false), deny('production_reader', editKey)])
    assert.ok((await f.policy())?.actionKeys.has(editKey))
  })

  test(`${role}: an explicit deny wins even when the current role also has a matching allow`, async t => {
    const f = await fixture(t, role, [{ role, key: editKey, effect: 'allow', published: true }, deny(role, editKey)])
    assert.equal(await f.policy(), null)
    const response = await f.request('/' + id, 'PATCH', body)
    assert.ok([403, 409].includes(response.statusCode), response.body)
    noBusinessWrites(f.queries)
  })

  test(`${role}: counterpart published edit and workspace denies remain effective`, async t => {
    for (const key of [editKey, 'workspace.access']) {
      const f = await fixture(t, role, [deny(targetRole, key)])
      assert.equal(await f.policy(), null)
      const response = await f.request('/' + id, 'PATCH', body)
      assert.ok([403, 409].includes(response.statusCode), response.body)
      noBusinessWrites(f.queries)
    }
  })
}

for (const deniedRole of ['sales', 'order_follower'] as const) {
  test(`${deniedRole}: published confirm-supplier deny blocks POST without disabling other allowed actions`, async t => {
    const f = await fixture(t, 'sales', [deny(deniedRole, 'production.confirm_supplier')])
    const policy = await f.policy()
    assert.ok(policy?.actionKeys.has('production.order.edit_follower'))
    assert.ok(policy?.actionKeys.has('production.confirm_void'))
    assert.ok(!policy?.actionKeys.has('production.confirm_supplier'))
    const response = await f.request('/' + id + '/actions', 'POST',
      { action: 'confirm_supplier', supplier: '供应商', quoterUnionId: 'quoter', needLaborConfirmation: true })
    assert.equal(response.statusCode, 403, response.body)
    noBusinessWrites(f.queries)
  })
}

test('published deny is read for all current roles rather than the borrowed role', async t => {
  const f = await fixture(t, 'sales', [deny('production_reader', 'production.order.edit_follower')])
  const keys = await getPolicyActionKeys(f.pool, f.session, 'production')
  const roles = new Set(['sales', 'quoter'])
  await getProductionSameOwnerPolicy(f.pool, f.session, roles, keys)
  const read = f.queries.find(q => Array.isArray(q.values[1]) && /FROM permission_policies/.test(q.sql))
  assert.ok(read)
  assert.deepEqual(read.values, ['production', [...roles]])
})

test('bridging never applies to different owners, another persons order, or reader identity', async t => {
  const f = await fixture(t)
  const keys = await getPolicyActionKeys(f.pool, f.session, 'production')
  for (const [sales, follower] of [['person', 'other'], ['other', 'person'], ['other', 'other']]) {
    const access = productionRecordAccess(new Set(['sales']), keys, 'person', sales, follower, await f.policy())
    assert.equal(access.sameOwnerAccess, undefined)
    assert.ok(!access.actionKeys.has('production.order.edit_follower'))
  }
  const reader = await fixture(t, 'production_reader')
  assert.equal(await reader.policy(), null)
  assert.equal((await reader.request('/' + id, 'PATCH', { remark: '禁止写入' })).statusCode, 403)
  noBusinessWrites(reader.queries)
})

test('ordinary source edit deny blocks bridge; normal same-owner supplier POST still creates subsequent work', async t => {
  const blocked = await fixture(t, 'sales', [deny('sales', 'production.order.edit_sales')])
  assert.equal(await blocked.policy(), null)
  const f = await fixture(t)
  const response = await f.request('/' + id + '/actions', 'POST',
    { action: 'confirm_supplier', supplier: '供应商', quoterUnionId: 'quoter', needLaborConfirmation: true })
  assert.equal(response.statusCode, 200, response.body)
  assert.ok(f.queries.some(q => q.sql.includes('INSERT INTO production_quotes')))
  assert.ok(f.queries.some(q => q.sql === 'COMMIT'))
})

// Read only the outer query clauses; nested lateral SELECT/WHERE and CASE
// expressions must not be confused with the list's WHERE or ORDER BY.
function clause(sql: string, start: string, end = ['ORDER', 'LIMIT', 'OFFSET', 'UNION']) {
  // The aggregate moved accepting predicates into the single-pass is_todo
  // projection; inspect the todo expression itself so other cards cannot create false permission evidence.
  if (start === 'WHERE' && sql.includes('AS "todo"')) {
    if (sql.includes('AS is_todo')) {
      const marker = 'AS is_done,\n'
      const from = sql.indexOf(marker)
      return sql.slice(from + marker.length, sql.indexOf('AS is_todo'))
    }
    return sql.slice(sql.indexOf('COUNT(*) FILTER (WHERE ') + 'COUNT(*) FILTER (WHERE '.length, sql.indexOf(')::text AS "todo"'))
  }
  const source = sql.startsWith('WITH paged_orders AS (')
    ? sql.slice('WITH paged_orders AS ('.length, sql.indexOf('\n       )\n       SELECT'))
    : sql
  let depth = 0
  let begin = -1
  for (const token of source.matchAll(/'(?:''|[^'])*'|[()]|[a-z_][a-z_0-9]*/gi)) {
    if (token[0] === '(') depth++
    else if (token[0] === ')') depth--
    else if (depth === 0) {
      const word = token[0].toUpperCase()
      if (begin < 0 && word === start) begin = token.index
      else if (begin >= 0 && end.includes(word)) return source.slice(begin, token.index)
    }
  }
  assert.ok(begin >= 0, `missing outer ${start}`)
  return source.slice(begin)
}

test('visible expressions guard follower SKU by same-order ownership or issued/changed contract', () => {
  const expressions = productionVisibleListExpressions(false, 'ACTOR_OWNS_BOTH')
  const follower = expressions.followerSku.expression
  assert.match(follower, /CASE WHEN ACTOR_OWNS_BOTH OR current_pq\.contract_status IN \('已下发', '已变更'\) THEN/)
  assert.match(follower, /ELSE '' END$/)
  assert.ok(expressions.sku.expression.includes(follower))
  assert.match(expressions.supplier.expression, /CASE WHEN ACTOR_OWNS_BOTH THEN/)
  const noBridge = productionVisibleListExpressions(false, 'FALSE')
  assert.match(noBridge.followerSku.expression, /CASE WHEN FALSE OR current_pq\.contract_status IN/)
  assert.ok(!productionVisibleListExpressions(true, 'FALSE').followerSku.expression.includes('CASE WHEN FALSE'))
})

for (const field of ['followerSku', 'sku'] as const) {
  test(`${field}: actual list search/filter/sort, summaries and cascading candidates reuse guarded values`, async t => {
    const f = await fixture(t)
    f.row.handler_union_id = 'other'
    const filters = encodeURIComponent(JSON.stringify([{ field, values: ['HIDDEN-FOLLOWER'] }]))
    const response = await f.request(`?query=LOOKUP&sortField=${field}&sortDirection=asc&columnFilters=${filters}`)
    assert.equal(response.statusCode, 200, response.body)
    assert.equal(response.json().records[0].followerSku, null)
    assert.equal(response.json().records[0].sku, 'BUSINESS')
    const list = f.queries.find(q => q.sql.includes('SELECT po.id, po.feishu_record_id, production_business.business_id'))
    assert.ok(list)
    const owner = list.sql.match(/\(po\.salesperson_union_id = \$\d+ AND COALESCE\(NULLIF\(po\.handler_union_id, ''\), NULLIF\(po\.payload->>'handlerId', ''\)\) = \$\d+\)/)?.[0]
    assert.ok(owner, 'missing per-order ownership guard')
    const expressions = productionVisibleListExpressions(false, owner)
    const predicate = clause(list.sql, 'WHERE')
    const hasGuardedSkuSearch = (sql: string, params: unknown[]) => {
      const searchIndex = params.indexOf('%lookup%')
      assert.notEqual(searchIndex, -1)
      const placeholder = `$${searchIndex + 1}`
      assert.ok(sql.includes(`${expressions.businessSku.expression} ILIKE ${placeholder}`), 'search must include the business SKU')
      assert.ok(sql.includes(`${expressions.followerSku.expression} ILIKE ${placeholder}`), 'search must guard the follower SKU')
    }
    assert.ok(list.sql.includes(`${expressions.followerSku.expression} AS follower_sku`))
    hasGuardedSkuSearch(predicate, list.values)
    assert.ok(predicate.includes(`${expressions[field].expression} ILIKE`), 'column filter must use visible value')
    assert.ok(clause(list.sql, 'ORDER').includes(`${expressions[field].expression} ASC`))
    const dependent = f.queries.filter(q => q !== list && q.sql.includes('FROM production_orders po')
      && (q.sql.includes('COUNT(*)') || /SELECT DISTINCT .* AS value/s.test(q.sql)))
    assert.ok(dependent.some(q => q.sql.includes('AS "todo"')), 'summary query was not exercised')
    assert.ok(dependent.some(q => /SELECT DISTINCT .* AS value/s.test(q.sql)), 'cascading options were not exercised')
    for (const q of dependent) {
      assert.ok(q.sql.includes(`${expressions[field].expression} ILIKE`), 'counts/options must retain visible filter')
      hasGuardedSkuSearch(q.sql, q.values)
    }
  })
}

// Remove the status CASE as a unit before reading the accepting IN list. Its
// internal THEN '待确认供应商' is not evidence that the predicate accepts that stage.
function acceptedStages(sql: string) {
  const reduced = sql.split(productionStatusSql()).join('RESOLVED_STATUS')
  const lists = [...reduced.matchAll(/RESOLVED_STATUS\s+IN\s*\(([^()]*)\)/g)]
  return lists.flatMap(match => [...match[1].matchAll(/'([^']*)'/g)].map(value => value[1]))
}

test('bridge todo stages map only effective actions, including empty and non-step actions', () => {
  const pairs = [
    ['confirm_order', '待指派跟单员'], ['submit_cad', '待提交CAD'], ['confirm_cad', '待确认CAD'],
    ['confirm_supplier', '待确认供应商'], ['submit_mold_photos', '待提交模具影像'], ['confirm_mold', '待确认模具影像'],
    ['submit_sample_photos', '待提交样品图'], ['confirm_sample', '待确认样品'],
    ['confirm_remake', '待重新做判断'], ['confirm_void', '待确认作废'],
  ]
  for (const [action, stage] of pairs) {
    assert.deepEqual(acceptedStages(productionSameOwnerTodoSql({ role: 'order_follower', actionKeys: new Set(['production.' + action]) })), [stage])
  }
  for (const actionKeys of [new Set<string>(), new Set(['production.order.edit_follower', 'production.void', 'production.withdraw_submission'])]) {
    assert.equal(productionSameOwnerTodoSql({ role: 'order_follower', actionKeys }), 'FALSE')
  }
  assert.equal(productionSameOwnerTodoSql(null), 'FALSE')
})

for (const deniedRole of ['sales', 'order_follower'] as const) {
  test(`${deniedRole}: supplier deny removes the accepting todo stage from list, total and summary SQL`, async t => {
    const f = await fixture(t, 'sales', [deny(deniedRole, 'production.confirm_supplier')])
    const response = await f.request('?view=todo')
    assert.equal(response.statusCode, 200)
    assert.ok(!response.json().records[0].actions.includes('confirm_supplier'))
    const list = f.queries.find(q => q.sql.includes('SELECT po.id, po.feishu_record_id, production_business.business_id'))
    const total = f.queries.find(q => q.sql.startsWith('SELECT COUNT(*)::text AS count'))
    const summary = f.queries.find(q => q.sql.includes('AS "todo"'))
    assert.ok(list && total && summary)
    for (const sql of [clause(list.sql, 'WHERE'), clause(total.sql, 'WHERE'), clause(summary.sql, 'WHERE')]) {
      const accepted = acceptedStages(sql)
      assert.ok(accepted.length > 0, 'the test must inspect real accepting IN lists')
      assert.ok(!accepted.includes('待确认供应商'))
      assert.ok(accepted.includes('待确认作废'), 'unrelated allowed follower action must survive')
    }
  })
}

test('allowed supplier action adds the same accepting todo stage to list, total and summary', async t => {
  const f = await fixture(t)
  const response = await f.request('?view=todo')
  assert.equal(response.statusCode, 200)
  assert.ok(response.json().records[0].actions.includes('confirm_supplier'))
  const queries = f.queries.filter(q => q.sql.includes('SELECT po.id, po.feishu_record_id, production_business.business_id')
    || q.sql.startsWith('SELECT COUNT(*)::text AS count') || q.sql.includes('AS "todo"'))
  assert.equal(queries.length, 3)
  for (const q of queries) assert.ok(acceptedStages(clause(q.sql, 'WHERE')).includes('待确认供应商'))
})
