import assert from 'node:assert/strict'
import test from 'node:test'
import { loadConfig } from '../../shared/config.js'
import { buildApp } from './app.js'
import {
  loadBusinessOverview,
  overviewActiveSql,
  overviewApprovedSql,
  overviewBacklogSql,
  overviewCreatedSql,
  overviewEmployedSql,
  overviewFromDateSql,
  overviewMixSql,
  overviewReturnedSql,
  overviewStageItemsSql,
} from './business-overview-query.js'
import {
  overviewAvgApproveSql,
  overviewLaborAvgApproveSql,
  overviewLaborCreatedSql,
  overviewNewCustomersSql,
  overviewOrdersSql,
} from './business-overview-period-sql.js'
import {
  assembleBacklogStages,
  assembleBusinessOverview,
  assembleOverviewMixDaily,
  overviewAllowed,
  overviewWindow,
  previousWindow,
  trimmedMean,
  type OverviewBacklog,
  type OverviewCount,
  type OverviewRosterPerson,
} from './business-overview.js'

const moneyPattern = /final_amount|采购成本|金价|银价|金额/
const emptyBacklog: OverviewBacklog = { businessConfirmation: 0, quoteReview: 0, laborBossReview: 0, contractNotIssued: 0 }

test('business overview window uses Beijing dates and includes today', () => {
  const beforeMidnight = overviewWindow('today', new Date('2026-09-22T15:30:00.000Z'))
  assert.deepEqual(beforeMidnight, { range: 'today', fromDate: '2026-09-22', toDate: '2026-09-22', days: ['2026-09-22'], grain: 'day' })
  const afterMidnight = overviewWindow('7d', new Date('2026-09-22T16:30:00.000Z'))
  assert.equal(afterMidnight.toDate, '2026-09-23')
  assert.equal(afterMidnight.fromDate, '2026-09-17')
  assert.equal(afterMidnight.days.length, 7)
  assert.equal(afterMidnight.days.at(-1), '2026-09-23')
  assert.equal(overviewWindow('30d', new Date('2026-09-22T00:00:00.000Z')).days.length, 30)
  const previous = previousWindow('7d', new Date('2026-09-22T15:30:00.000Z'))
  assert.equal(previous.fromDate, '2026-09-09')
  assert.equal(previous.toDate, '2026-09-15')
  assert.equal(previous.days.length, 7)
  assert.deepEqual(previousWindow('today', new Date('2026-09-22T15:30:00.000Z')).days, ['2026-09-21'])
  assert.equal(previousWindow('30d', new Date('2026-09-22T15:30:00.000Z')).days.length, 30)
  const all = overviewWindow('all', new Date('2026-09-22T15:30:00.000Z'), '2026-01-15')
  assert.equal(all.range, 'all')
  assert.equal(all.fromDate, '2026-01-15')
  assert.equal(all.toDate, '2026-09-22')
  assert.equal(all.grain, 'month')
  assert.deepEqual(all.days.slice(0, 2), ['2026-01-01', '2026-02-01'])
  assert.equal(all.days.at(-1), '2026-09-01')
  assert.deepEqual(previousWindow('all', new Date('2026-09-22T15:30:00.000Z')).days, [])
  const shortAll = overviewWindow('all', new Date('2026-09-22T15:30:00.000Z'), '2026-09-01')
  assert.equal(shortAll.grain, 'day')
  assert.equal(shortAll.days.length, 22)
})

test('business overview keeps idle staff, drops empty unassigned rows, and hides amounts', () => {
  const roster: OverviewRosterPerson[] = [
    { unionId: 'on_chen', name: '陈灿雪', avatarUrl: null, sales: true, quoter: false },
    { unionId: 'on_lin', name: '林佩兰', avatarUrl: '/avatar', sales: false, quoter: true },
    { unionId: 'on_both', name: '王沈翔', avatarUrl: null, sales: true, quoter: true },
  ]
  const created: OverviewCount[] = [
    { day: '2026-09-22', unionId: 'on_chen', name: '旧名', total: 3 },
    { day: '2026-09-21', unionId: '', name: '未分配', total: 1 },
    { day: '2026-09-21', unionId: 'on_left', name: '已离职', total: 2 },
  ]
  const overview = assembleBusinessOverview({
    generatedAt: '2026-09-22T08:00:00.000Z',
    window: { range: '7d', fromDate: '2026-09-16', toDate: '2026-09-22', days: ['2026-09-21', '2026-09-22'] },
    created,
    approved: [{ day: '2026-09-22', unionId: 'on_lin', name: '林佩兰', total: 4 }],
    returned: [{ day: '2026-09-22', total: 2 }, { day: '2026-09-21', total: 1 }],
    laborCreated: [{ day: '2026-09-22', total: 3 }],
    laborApproved: [{ day: '2026-09-22', total: 2 }],
    orders: [
      { day: '2026-09-22', unionId: 'on_chen', name: '陈灿雪', total: 5 },
      { day: '2026-09-22', unionId: 'on_he', name: '贺俊俊', total: 14 },
    ],
    roster,
    previousCreated: [{ day: '2026-09-15', unionId: 'on_chen', name: '陈灿雪', total: 8 }],
    previousApproved: [{ day: '2026-09-15', unionId: 'on_lin', name: '林佩兰', total: 6 }],
    previousReturned: [{ day: '2026-09-15', total: 1 }],
    previousLaborCreated: [{ day: '2026-09-15', total: 4 }],
    previousLaborApproved: [{ day: '2026-09-15', total: 3 }],
    previousOrders: [{ day: '2026-09-15', unionId: 'on_chen', name: '陈灿雪', total: 2 }],
    avgApproveHours: 5.54,
    laborAvgApproveHours: 2.16,
    newCustomers: 4,
    previousAvgApproveHours: 6.1,
    previousLaborAvgApproveHours: 3,
    previousNewCustomers: 1,
    backlog: { businessConfirmation: 4, quoteReview: 2, laborBossReview: 1, contractNotIssued: 3 },
    mix: [
      { material: 'S925银', style: '吊坠', total: 3 },
      { material: 'S925', style: '吊坠', total: 2 },
      { material: '合金', style: '戒指', total: 1 },
      { material: '钛', style: '', total: 1 },
      { material: '', style: '耳钉', total: 1 },
      { material: '铜', style: '未知款', total: 0 },
    ],
  })
  assert.deepEqual(overview.salespeople.map((person) => [person.name, person.total, person.avatarUrl]), [
    ['陈灿雪', 3, null],
    ['已离职', 2, null],
    ['未分配', 1, null],
    ['王沈翔', 0, null],
  ])
  assert.equal(overview.salespeople[0]?.byDay[1], 3)
  assert.deepEqual(overview.quoters.map((person) => person.name), ['林佩兰', '王沈翔'])
  assert.equal(overview.summary.quotesCreated, 6)
  assert.equal(overview.summary.quotesApproved, 4)
  assert.equal(overview.summary.quotesReturned, 3)
  assert.equal(overview.summary.avgApproveHours, 5.5)
  assert.equal(overview.summary.newCustomers, 4)
  assert.equal(overview.summary.laborCreated, 3)
  assert.equal(overview.summary.laborApproved, 2)
  assert.equal(overview.summary.laborAvgApproveHours, 2.2)
  assert.equal(overview.summary.productionOrders, 19)
  assert.deepEqual(overview.orderSalespeople.map((person) => [person.name, person.total]), [
    ['贺俊俊', 14],
    ['陈灿雪', 5],
    ['王沈翔', 0],
  ])
  assert.deepEqual(overview.previous, {
    quotesCreated: 8,
    quotesApproved: 6,
    quotesReturned: 1,
    avgApproveHours: 6.1,
    newCustomers: 1,
    laborCreated: 4,
    laborApproved: 3,
    laborAvgApproveHours: 3,
    productionOrders: 2,
  })
  assert.equal(overview.dailyGrain, 'day')
  assert.equal(overview.daily[1]?.quotesCreated, 3)
  assert.equal(overview.daily[1]?.quotesReturned, 2)
  assert.equal(overview.daily[1]?.laborCreated, 3)
  const leftover = assembleBusinessOverview({
    generatedAt: '2026-09-22T08:00:00.000Z',
    window: { range: 'all', fromDate: '2026-08-01', toDate: '2026-09-22', days: ['2026-08-01', '2026-09-01'], grain: 'month' },
    created: [{ day: '2026-08-20', unionId: 'on_chen', name: '陈灿雪', total: 2 }, { day: '2026-09-03', unionId: 'on_chen', name: '陈灿雪', total: 5 }],
    approved: [],
    returned: [],
    laborCreated: [],
    laborApproved: [],
    orders: [],
    roster,
    previousCreated: [],
    previousApproved: [],
    previousReturned: [],
    previousLaborCreated: [],
    previousLaborApproved: [],
    previousOrders: [],
    avgApproveHours: null,
    laborAvgApproveHours: null,
    newCustomers: 0,
    previousAvgApproveHours: null,
    previousLaborAvgApproveHours: null,
    previousNewCustomers: 0,
    backlog: emptyBacklog,
    mix: [],
  })
  assert.equal(leftover.dailyGrain, 'month')
  assert.equal(leftover.daily[0]?.quotesCreated, 2)
  assert.equal(leftover.daily[1]?.quotesCreated, 5)
  assert.equal(leftover.salespeople.find((person) => person.name === '陈灿雪')?.total, 7)
  assert.deepEqual(overview.backlog, { businessConfirmation: 4, quoteReview: 2, laborBossReview: 1, contractNotIssued: 3 })
  assert.deepEqual(overview.backlogStages, {
    businessConfirmation: { oldestEnteredAt: null, holderName: null },
    quoteReview: { oldestEnteredAt: null, holderName: null },
    laborBossReview: { oldestEnteredAt: null, holderName: null },
    contractNotIssued: { oldestEnteredAt: null, holderName: null },
  })
  assert.deepEqual(overview.mix.map((row) => [row.material, row.style, row.total]), [
    ['S925', '吊坠', 5],
    ['合金', '戒指', 1],
    ['钛', '未填写', 1],
    ['未填写', '耳钉', 1],
  ])
  assert.deepEqual(overview.mixDaily, [])
  assert.equal(JSON.stringify(overview).includes('final_amount'), false)
  assert.doesNotMatch(JSON.stringify(overview), moneyPattern)
})

test('business overview access follows the acting role before real roles', () => {
  assert.equal(overviewAllowed('boss', []), true)
  assert.equal(overviewAllowed('sales', ['super_admin']), false)
  assert.equal(overviewAllowed(null, ['super_admin']), true)
  assert.equal(overviewAllowed(null, ['quoter']), false)
})

test('business overview keeps a missing average empty instead of zero', () => {
  const overview = assembleBusinessOverview({
    generatedAt: '2026-09-22T08:00:00.000Z',
    window: { range: 'today', fromDate: '2026-09-22', toDate: '2026-09-22', days: ['2026-09-22'] },
    created: [],
    approved: [],
    returned: [],
    laborCreated: [],
    laborApproved: [],
    orders: [],
    roster: [],
    previousCreated: [],
    previousApproved: [],
    previousReturned: [],
    previousLaborCreated: [],
    previousLaborApproved: [],
    previousOrders: [],
    avgApproveHours: null,
    laborAvgApproveHours: null,
    newCustomers: 0,
    previousAvgApproveHours: null,
    previousLaborAvgApproveHours: null,
    previousNewCustomers: 0,
    backlog: emptyBacklog,
    mix: [],
  })
  assert.equal(overview.summary.avgApproveHours, null)
  assert.equal(overview.summary.laborAvgApproveHours, null)
  assert.equal(overview.summary.quotesReturned, 0)
  assert.equal(overview.backlogStages.quoteReview.holderName, null)
})

test('overview mix daily buckets by month and keeps period totals', () => {
  assert.deepEqual(assembleOverviewMixDaily([
    { day: '2026-08-20', material: 'S925银', style: '吊坠', total: 2 },
    { day: '2026-08-22', material: 'S925', style: '吊坠', total: 1 },
    { day: '2026-09-03', material: 'S925', style: '戒指', total: 5 },
    { day: '2026-09-03', material: '铜', style: '耳钉', total: 1 },
    { day: '2026-07-01', material: 'S925', style: '吊坠', total: 9 },
    { material: 'S925', style: '吊坠', total: 4 },
  ], ['2026-08-01', '2026-09-01'], 'month'), [
    { date: '2026-08-01', material: 'S925', style: '吊坠', total: 3 },
    { date: '2026-09-01', material: 'S925', style: '戒指', total: 5 },
    { date: '2026-09-01', material: '铜', style: '耳钉', total: 1 },
  ])
  const overview = assembleBusinessOverview({
    generatedAt: '2026-09-22T08:00:00.000Z',
    window: { range: 'all', fromDate: '2026-08-01', toDate: '2026-09-22', days: ['2026-08-01', '2026-09-01'], grain: 'month' },
    created: [],
    approved: [],
    returned: [],
    laborCreated: [],
    laborApproved: [],
    orders: [],
    roster: [],
    previousCreated: [],
    previousApproved: [],
    previousReturned: [],
    previousLaborCreated: [],
    previousLaborApproved: [],
    previousOrders: [],
    avgApproveHours: null,
    laborAvgApproveHours: null,
    newCustomers: 0,
    previousAvgApproveHours: null,
    previousLaborAvgApproveHours: null,
    previousNewCustomers: 0,
    backlog: emptyBacklog,
    mix: [
      { day: '2026-08-20', material: 'S925', style: '吊坠', total: 2 },
      { day: '2026-09-03', material: 'S925', style: '吊坠', total: 1 },
    ],
  })
  assert.deepEqual(overview.mix, [{ material: 'S925', style: '吊坠', total: 3 }])
  assert.deepEqual(overview.mixDaily, [
    { date: '2026-08-01', material: 'S925', style: '吊坠', total: 2 },
    { date: '2026-09-01', material: 'S925', style: '吊坠', total: 1 },
  ])
})

test('trimmed mean drops the slowest and fastest 5 percent', () => {
  assert.equal(trimmedMean([]), null)
  assert.equal(trimmedMean([2]), 2)
  assert.equal(trimmedMean([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 100]), 10.5)
})

test('business overview stage age uses current stint and top holder including 未分配', () => {
  const stages = assembleBacklogStages([
    { overviewStage: 'businessConfirmation', oldestEnteredAt: '2026-09-10T00:00:00.000Z', holderName: '陈灿雪' },
    { overviewStage: 'quoteReview', oldestEnteredAt: '2026-09-12T00:00:00.000Z', holderName: '' },
    { overviewStage: 'laborBossReview', oldestEnteredAt: '2026-09-01T00:00:00.000Z', holderName: '未分配' },
    { overviewStage: 'ignored', oldestEnteredAt: '2026-09-01T00:00:00.000Z', holderName: 'x' },
  ])
  assert.equal(stages.businessConfirmation.holderName, '陈灿雪')
  assert.equal(stages.quoteReview.holderName, '未分配')
  assert.equal(stages.laborBossReview.oldestEnteredAt, '2026-09-01T00:00:00.000Z')
  assert.equal(stages.contractNotIssued.oldestEnteredAt, null)
})

test('business overview queries count quotes and people without money columns', () => {
  const sql = [
    overviewCreatedSql,
    overviewApprovedSql,
    overviewReturnedSql,
    overviewMixSql,
    overviewAvgApproveSql,
    overviewLaborAvgApproveSql,
    overviewLaborCreatedSql,
    overviewNewCustomersSql,
    overviewOrdersSql,
    overviewFromDateSql,
    overviewBacklogSql,
    overviewStageItemsSql,
    overviewActiveSql,
    overviewEmployedSql,
  ].join('\n')
  assert.match(overviewCreatedSql, /quotes_created/)
  assert.match(overviewCreatedSql, /删除标记/)
  assert.match(overviewApprovedSql, /quote\.approve/)
  assert.match(overviewReturnedSql, /quotes_returned/)
  assert.match(overviewReturnedSql, /quote\.return/)
  assert.match(overviewMixSql, /mix_total/)
  assert.match(overviewMixSql, /材质/)
  assert.match(overviewMixSql, /YYYY-MM-DD/)
  assert.match(overviewMixSql, /GROUP BY 1, 2, 3/)
  assert.doesNotMatch(overviewMixSql, /production_orders/)
  assert.match(overviewFromDateSql, /overview_from_date/)
  assert.match(overviewFromDateSql, /production_orders/)
  assert.match(overviewFromDateSql, /labor_fee_confirmations/)
  assert.match(overviewAvgApproveSql, /avg_approve_hours/)
  assert.match(overviewAvgApproveSql, /FLOOR\(c \* 0\.05\)/)
  assert.match(overviewAvgApproveSql, /MIN\(a\.created_at\)/)
  assert.doesNotMatch(overviewAvgApproveSql, /percentile_cont/i)
  assert.match(overviewLaborAvgApproveSql, /labor_avg_approve_hours/)
  assert.match(overviewLaborCreatedSql, /labor_created/)
  assert.match(overviewNewCustomersSql, /客户名称/)
  assert.match(overviewNewCustomersSql, /new_customers/)
  assert.match(overviewOrdersSql, /orders_created/)
  assert.match(overviewOrdersSql, /production_orders/)
  assert.match(overviewOrdersSql, /quote_id IS NULL/)
  assert.match(overviewOrdersSql, /handler_union_id/)
  assert.match(overviewOrdersSql, /salespersonUnionId/)
  assert.match(overviewOrdersSql, /created_by/)
  assert.match(overviewOrdersSql, /ou_%/)
  assert.match(overviewBacklogSql, /backlog_business_confirmation/)
  assert.match(overviewBacklogSql, /backlog_quote_review/)
  assert.match(overviewBacklogSql, /backlog_labor_boss/)
  assert.match(overviewBacklogSql, /backlog_contract_open/)
  assert.match(overviewBacklogSql, /老板审核/)
  assert.match(overviewBacklogSql, /未下发/)
  assert.doesNotMatch(overviewBacklogSql, /已撤回/)
  assert.match(overviewStageItemsSql, /overview_stage/)
  assert.match(overviewStageItemsSql, /oldest_entered_at/)
  assert.match(overviewStageItemsSql, /after_value->>'status'/)
  assert.match(overviewStageItemsSql, /audit_logs/)
  assert.match(overviewStageItemsSql, /business_confirmation/)
  assert.match(overviewStageItemsSql, /quote_review/)
  assert.match(overviewStageItemsSql, /老板审核/)
  assert.match(overviewStageItemsSql, /未下发/)
  assert.match(overviewStageItemsSql, /未分配/)
  assert.match(overviewStageItemsSql, /'-infinity'::timestamptz/)
  assert.doesNotMatch(overviewStageItemsSql, /已撤回/)
  assert.match(overviewActiveSql, /auth_sessions/)
  assert.match(overviewActiveSql, /audit_logs/)
  assert.match(overviewEmployedSql, /order_follower/)
  assert.match(overviewEmployedSql, /'sales'/)
  assert.doesNotMatch(sql, moneyPattern)
})

function overviewPool(options: { acting?: string | null; roles?: string[]; failOn?: string }) {
  const sqls: string[] = []
  const pool = {
    sqls,
    query: async (sql: string, params?: unknown[]) => {
      sqls.push(sql)
      if (options.failOn && sql.includes(options.failOn)) throw new Error('db down')
      if (sql.includes('overview_from_date')) return { rows: [{ overview_from_date: '2026-01-15' }] }
      if (sql.includes('s.acting_as_role')) {
        return { rows: [{ union_id: 'on_user', name: '测试', avatar_url: null, user_id: 'user-1', acting_as_role: options.acting ?? null }] }
      }
      if (sql.includes('FROM permission_policies p')) {
        if (sql.includes('p.role_code = $2')) {
          const role = String(params?.[1] ?? '')
          return { rows: (options.roles ?? ['boss']).includes(role) ? [{ role_code: role }] : [] }
        }
        return { rows: (options.roles ?? ['boss']).map((code) => ({ code })) }
      }
      if (sql.includes('JOIN permission_policies p')) return { rows: (options.roles ?? ['boss']).map((code) => ({ code })) }
      if (sql.includes('quotes_created')) return { rows: [{ day: params?.[0], union_id: 'on_chen', name: '陈灿雪', quotes_created: 4 }] }
      if (sql.includes('quotes_returned')) return { rows: [{ day: params?.[1], quotes_returned: 1 }] }
      if (sql.includes('quotes_approved')) return { rows: [{ day: params?.[1], union_id: 'on_lin', name: '林佩兰', quotes_approved: 2 }] }
      if (sql.includes('mix_total')) return { rows: [{ day: params?.[0], material: 'S925银', style: '吊坠', mix_total: 2 }] }
      if (sql.includes('labor_avg_approve_hours')) return { rows: [{ labor_avg_approve_hours: 2.16 }] }
      if (sql.includes('avg_approve_hours')) return { rows: [{ avg_approve_hours: 1.24 }] }
      if (sql.includes('new_customers')) return { rows: [{ new_customers: 3 }] }
      if (sql.includes('backlog_business_confirmation')) {
        return { rows: [{ backlog_business_confirmation: 4, backlog_quote_review: 2, backlog_labor_boss: 1, backlog_contract_open: 3 }] }
      }
      if (sql.includes('oldest_entered_at')) {
        return { rows: [
          { overview_stage: 'businessConfirmation', oldest_entered_at: '2026-09-10T00:00:00.000Z', holder_name: '陈灿雪' },
          { overview_stage: 'laborBossReview', oldest_entered_at: '2026-09-01T00:00:00.000Z', holder_name: '未分配' },
        ] }
      }
      if (sql.includes('labor_created')) return { rows: [{ day: params?.[1], labor_created: 2 }] }
      if (sql.includes('labor_approved')) return { rows: [{ day: params?.[1], labor_approved: 1 }] }
      if (sql.includes('orders_created')) return { rows: [{ day: params?.[1], union_id: 'on_chen', name: '陈灿雪', orders_created: 5 }] }
      if (sql.includes('sku_quoter_approved')) return { rows: [{ grain: '2026-09', union_id: 'on_lin', name: '林佩兰', avatar_url: null, sku_quoter_approved: 5 }] }
      if (sql.includes('sku_quoter_submitted')) return { rows: [{ grain: '2026-09', union_id: 'on_lin', name: '林佩兰', avatar_url: null, sku_quoter_submitted: 2 }] }
      if (sql.includes('sku_sales_submitted')) return { rows: [{ grain: '2026-09', union_id: 'on_chen', name: '陈灿雪', avatar_url: null, sku_sales_submitted: 12 }] }
      if (sql.includes('sku_sales_ordered')) return { rows: [{ grain: '2026-09', union_id: 'on_chen', name: '陈灿雪', avatar_url: null, sku_sales_ordered: 3 }] }
      if (sql.includes('sku_sales_produced')) return { rows: [{ grain: '2026-09', union_id: 'on_chen', name: '陈灿雪', avatar_url: null, sku_sales_produced: 1 }] }
      if (sql.includes('is_sales')) {
        return { rows: [
          { union_id: 'on_chen', name: '陈灿雪', avatar_url: null, is_sales: true, is_quoter: false },
          { union_id: 'on_lin', name: '林佩兰', avatar_url: null, is_sales: false, is_quoter: true },
        ] }
      }
      return { rows: [] }
    },
  }
  return pool
}

async function overviewApp(pool: ReturnType<typeof overviewPool> | null) {
  return buildApp(loadConfig({ NODE_ENV: 'test', API_HOST: '127.0.0.1', API_PORT: '8791', AUTH_SESSION_COOKIE: 'aibj_session' }), pool as never)
}

test('business overview rejects anonymous, other roles, and a bad range', async () => {
  const anonymous = await overviewApp(overviewPool({}))
  const missing = await anonymous.inject({ method: 'GET', url: '/api/overview' })
  assert.equal(missing.statusCode, 401)
  await anonymous.close()

  const actingSales = overviewPool({ acting: 'sales', roles: ['super_admin'] })
  const salesApp = await overviewApp(actingSales)
  const forbidden = await salesApp.inject({ method: 'GET', url: '/api/overview', cookies: { aibj_session: 'session-1' } })
  assert.equal(forbidden.statusCode, 403)
  assert.equal(forbidden.json().error, 'overview_forbidden')
  assert.equal(actingSales.sqls.some((sql) => sql.includes('quotes_created')), false)
  await salesApp.close()

  const boss = overviewPool({ roles: ['boss'] })
  const bossApp = await overviewApp(boss)
  const invalid = await bossApp.inject({ method: 'GET', url: '/api/overview?range=year', cookies: { aibj_session: 'session-1' } })
  assert.equal(invalid.statusCode, 400)
  assert.equal(invalid.json().error, 'invalid_overview_range')
  assert.equal(boss.sqls.some((sql) => sql.includes('quotes_created')), false)

  const ok = await bossApp.inject({ method: 'GET', url: '/api/overview?range=today', cookies: { aibj_session: 'session-1' } })
  assert.equal(ok.statusCode, 200)
  const body = ok.json()
  assert.equal(body.summary.quotesCreated, 4)
  assert.equal(body.summary.quotesReturned, 1)
  assert.equal(body.summary.avgApproveHours, 1.2)
  assert.equal(body.summary.newCustomers, 3)
  assert.equal(body.summary.laborCreated, 2)
  assert.equal(body.summary.laborAvgApproveHours, 2.2)
  assert.equal(body.summary.productionOrders, 5)
  assert.equal(body.previous.quotesCreated, 4)
  assert.equal(body.previous.newCustomers, 3)
  assert.equal(body.previous.productionOrders, 5)
  assert.deepEqual(body.backlog, { businessConfirmation: 4, quoteReview: 2, laborBossReview: 1, contractNotIssued: 3 })
  assert.equal(body.backlogStages.businessConfirmation.holderName, '陈灿雪')
  assert.equal(body.backlogStages.laborBossReview.holderName, '未分配')
  assert.equal(body.backlogStages.quoteReview.oldestEnteredAt, null)
  assert.deepEqual(body.mix, [{ material: 'S925', style: '吊坠', total: 2 }])
  assert.deepEqual(body.mixDaily, [{ date: body.fromDate, material: 'S925', style: '吊坠', total: 2 }])
  assert.equal(body.salespeople[0].name, '陈灿雪')
  assert.equal(body.quoters[0].name, '林佩兰')
  assert.equal(body.monthlySku.quoters[0].name, '林佩兰')
  assert.equal(body.monthlySku.periods[0], body.monthlySku.toDate)
  const monthIndex = body.monthlySku.periods.indexOf('2026-09')
  assert.ok(monthIndex >= 0)
  assert.equal(body.monthlySku.quoters[0].approved[monthIndex], 5)
  assert.equal(body.monthlySku.salespeople[0].submitted[monthIndex], 12)
  assert.equal(body.monthlySku.salespeople[0].ordered[monthIndex], 3)
  assert.equal(body.days.length, 1)
  assert.equal(body.dailyGrain, 'day')
  assert.equal(boss.sqls.filter((sql) => sql.includes('quotes_created')).length, 2)
  assert.equal(boss.sqls.filter((sql) => sql.includes('quotes_returned')).length, 2)
  assert.equal(boss.sqls.filter((sql) => sql.includes('orders_created')).length, 2)
  assert.equal(boss.sqls.filter((sql) => sql.includes('new_customers')).length, 2)
  assert.equal(boss.sqls.some((sql) => sql.includes('FLOOR(c * 0.05)')), true)
  assert.doesNotMatch(JSON.stringify(body), moneyPattern)

  const allRange = await bossApp.inject({ method: 'GET', url: '/api/overview?range=all', cookies: { aibj_session: 'session-1' } })
  assert.equal(allRange.statusCode, 200)
  assert.equal(allRange.json().range, 'all')
  assert.equal(allRange.json().fromDate, '2026-01-15')
  assert.equal(allRange.json().dailyGrain, 'month')
  assert.equal(allRange.json().previous.quotesCreated, 0)
  assert.equal(boss.sqls.filter((sql) => sql.includes('overview_from_date')).length, 3)
  assert.equal(boss.sqls.filter((sql) => sql.includes('sku_quoter_approved')).length, 2)
  assert.match(overviewFromDateSql, /overview_from_date/)
  await bossApp.close()
})

test('all-range overview skips the previous period queries', async () => {
  const pool = overviewPool({ roles: ['boss'] })
  const overview = await loadBusinessOverview(pool as never, 'all', new Date('2026-09-22T15:30:00.000Z'))
  assert.equal(overview.range, 'all')
  assert.equal(overview.fromDate, '2026-01-15')
  assert.equal(overview.toDate, '2026-09-22')
  assert.equal(overview.dailyGrain, 'month')
  assert.equal(overview.previous.quotesCreated, 0)
  assert.equal(overview.previous.newCustomers, 0)
  assert.equal(pool.sqls.filter((sql) => sql.includes('overview_from_date')).length, 1)
  assert.equal(pool.sqls.filter((sql) => sql.includes('quotes_created')).length, 1)
  assert.equal(pool.sqls.filter((sql) => sql.includes('new_customers')).length, 1)
})

test('business overview reports a database failure without partial numbers', async () => {
  const pool = overviewPool({ roles: ['super_admin'], failOn: 'quotes_created' })
  const app = await overviewApp(pool)
  const response = await app.inject({ method: 'GET', url: '/api/overview', cookies: { aibj_session: 'session-1' } })
  assert.equal(response.statusCode, 503)
  assert.equal(response.json().error, 'overview_unavailable')
  assert.match(response.json().requestId, /^[0-9a-f-]{36}$/)
  await app.close()
})

test('production KPI enforces overview access and validates the month before counting', async () => {
  const path = '/api/overview/production-kpi'
  const forbiddenPool = overviewPool({ acting: 'sales', roles: ['super_admin'] })
  const forbidden = await overviewApp(forbiddenPool)
  assert.equal((await forbidden.inject({ url: path })).statusCode, 401)
  assert.equal((await forbidden.inject({ url: path, cookies: { aibj_session: 'session-1' } })).statusCode, 403)
  assert.ok(!forbiddenPool.sqls.some((sql) => sql.includes('candidate_orders')))
  await forbidden.close()

  const allowedPool = overviewPool({ roles: ['boss'] })
  const allowed = await overviewApp(allowedPool)
  const cookies = { aibj_session: 'session-1' }
  for (const month of ['', '0000-01', '2026-13', '2026-2', '9999-12']) {
    const invalid = await allowed.inject({ url: path + '?month=' + month, cookies })
    assert.equal(invalid.statusCode, 400)
  }
  assert.ok(!allowedPool.sqls.some((sql) => sql.includes('candidate_orders')))
  const report = await allowed.inject({ url: path + '?month=2026-01', cookies })
  assert.equal(report.statusCode, 200)
  assert.deepEqual(report.json().totals, { cad: 0, bulk: 0, sample: 0 })
  assert.equal(report.json().month, '2026-01')
  await allowed.close()
})
