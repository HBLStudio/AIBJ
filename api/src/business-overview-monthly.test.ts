import assert from 'node:assert/strict'
import test from 'node:test'
import { assembleMonthlySku, skuBoardPeriods } from './business-overview-monthly.js'
import {
  overviewSkuQuoterApprovedSql,
  overviewSkuQuoterSubmittedSql,
  overviewSkuSalesOrderedSql,
  overviewSkuSalesProducedSql,
  overviewSkuSalesSubmittedSql,
} from './business-overview-monthly-sql.js'
import { loadOverviewMonthlySku } from './business-overview-monthly-query.js'

const moneyPattern = /final_amount|采购成本|金价|银价|金额/

function count(grain: string, unionId: string, name: string, total: number, avatarUrl: string | null = null) {
  return { grain, unionId, name, avatarUrl, total }
}

test('monthly sku board groups every day under its month then the month total', () => {
  assert.deepEqual(skuBoardPeriods('2026-08-30', '2026-09-02'), [
    '2026-09-02', '2026-09-01', '2026-09', '2026-08-31', '2026-08-30', '2026-08',
  ])
  assert.deepEqual(skuBoardPeriods('2026-07-20', '2026-07-22'), [
    '2026-07-22', '2026-07-21', '2026-07-20', '2026-07',
  ])
  const lateMonth = skuBoardPeriods('2026-07-20', '2026-09-24')
  assert.equal(lateMonth[0], '2026-09-24')
  assert.equal(lateMonth[lateMonth.indexOf('2026-09') - 1], '2026-09-01')
  assert.ok(lateMonth.includes('2026-08-31'))
  assert.ok(lateMonth.includes('2026-07-20'))
  assert.deepEqual(lateMonth.filter((period) => period.length === 7), ['2026-09', '2026-08', '2026-07'])
  const board = assembleMonthlySku({
    fromDate: '2026-08-31',
    toDate: '2026-09-02',
    quoterSubmitted: [
      count('2026-09-02', 'on_lin', '林佩兰', 1),
      count('2026-09', 'on_lin', '林佩兰', 5),
      count('2026-08-31', 'on_lin', '林佩兰', 3),
      count('2026-08', 'on_lin', '林佩兰', 20),
      count('2026-09', 'on_wang', '王沈翔', 8),
    ],
    quoterApproved: [
      count('2026-09-02', 'on_lin', '林佩兰', 1),
      count('2026-09', 'on_lin', '林佩兰', 2),
      count('2026-08', 'on_lin', '林佩兰', 7),
    ],
    salesSubmitted: [
      count('2026-09-02', 'on_chen', '陈灿雪', 2),
      count('2026-09', 'on_chen', '陈灿雪', 12),
      count('2026-08', 'on_chen', '陈灿雪', 30),
      count('2026-09', 'on_left', '已离职', 1),
    ],
    salesOrdered: [
      count('2026-09-02', 'on_chen', '陈灿雪', 1),
      count('2026-09', 'on_chen', '陈灿雪', 3),
      count('2026-08', 'on_chen', '陈灿雪', 4),
    ],
    salesProduced: [
      count('2026-09', 'on_chen', '陈灿雪', 2),
    ],
    roster: [
      { unionId: 'on_lin', name: '林佩兰', avatarUrl: '/lin.png', sales: false, quoter: true },
      { unionId: 'on_wang', name: '王沈翔', avatarUrl: null, sales: false, quoter: true },
      { unionId: 'on_chen', name: '陈灿雪', avatarUrl: '/chen.png', sales: true, quoter: false },
      { unionId: 'on_idle', name: '空闲', avatarUrl: null, sales: true, quoter: true },
    ],
  })
  assert.deepEqual(board.periods, ['2026-09-02', '2026-09-01', '2026-09', '2026-08-31', '2026-08'])
  assert.equal(board.quoters.map((row) => row.name).join(','), '王沈翔,林佩兰')
  assert.equal(board.quoters[1]?.avatarUrl, '/lin.png')
  assert.deepEqual(board.quoters[0]?.submitted, [0, 0, 8, 0, 0])
  assert.deepEqual(board.quoters[1]?.submitted, [1, 0, 5, 3, 20])
  assert.deepEqual(board.quoters[1]?.approved, [1, 0, 2, 0, 7])
  assert.equal(board.salespeople[0]?.name, '陈灿雪')
  assert.equal(board.salespeople[0]?.avatarUrl, '/chen.png')
  assert.deepEqual(board.salespeople[0]?.submitted, [2, 0, 12, 0, 30])
  assert.deepEqual(board.salespeople[0]?.ordered, [1, 0, 3, 0, 4])
  assert.deepEqual(board.salespeople[0]?.produced, [0, 0, 2, 0, 0])
  assert.equal(board.salespeople.some((row) => row.name === '空闲'), false)
  assert.equal(board.salespeople.some((row) => row.name === '已离职'), true)
})

test('monthly sku board merges the same display name onto one union_id row', () => {
  const board = assembleMonthlySku({
    fromDate: '2026-08-31',
    toDate: '2026-09-01',
    quoterSubmitted: [],
    quoterApproved: [],
    salesSubmitted: [
      count('2026-09', 'on_huang', '黄彬琳', 22),
      count('2026-09', '', '黄彬琳', 1),
    ],
    salesOrdered: [
      count('2026-08', '', '黄彬琳', 9),
    ],
    salesProduced: [
      count('2026-09', '', '未分配', 307),
    ],
    roster: [
      { unionId: 'on_huang', name: '黄彬琳', avatarUrl: '/huang.png', sales: true, quoter: true },
    ],
  })
  const huang = board.salespeople.filter((row) => row.name === '黄彬琳')
  assert.equal(huang.length, 1)
  assert.equal(huang[0]?.unionId, 'on_huang')
  assert.equal(huang[0]?.avatarUrl, '/huang.png')
  assert.deepEqual(board.periods, ['2026-09-01', '2026-09', '2026-08-31', '2026-08'])
  assert.deepEqual(huang[0]?.submitted, [0, 23, 0, 0])
  assert.deepEqual(huang[0]?.ordered, [0, 0, 0, 9])
  assert.equal(board.salespeople.filter((row) => row.name === '未分配').length, 1)
  assert.deepEqual(board.salespeople.find((row) => row.name === '未分配')?.produced, [0, 307, 0, 0])
})

test('monthly sku sql counts submit then approve, labor records, and every day plus months', () => {
  assert.match(overviewSkuQuoterSubmittedSql, /sku_quoter_submitted/)
  assert.match(overviewSkuQuoterSubmittedSql, /quote\.submit_review/)
  assert.match(overviewSkuQuoterSubmittedSql, /报价员/)
  assert.match(overviewSkuQuoterSubmittedSql, /to_char\(day, 'YYYY-MM-DD'\) AS grain/)
  assert.match(overviewSkuQuoterSubmittedSql, /to_char\(day, 'YYYY-MM'\)/)
  assert.doesNotMatch(overviewSkuQuoterSubmittedSql, /to_char\(\$2::date, 'YYYY-MM'\)/)
  assert.doesNotMatch(overviewSkuQuoterSubmittedSql, /'today'/)
  assert.doesNotMatch(overviewSkuQuoterSubmittedSql, /YYYY-MM-01/)
  assert.match(overviewSkuQuoterSubmittedSql, /COUNT\(DISTINCT entity_id\)/)
  assert.match(overviewSkuQuoterApprovedSql, /sku_quoter_approved/)
  assert.match(overviewSkuQuoterApprovedSql, /quote\.approve/)
  assert.match(overviewSkuSalesSubmittedSql, /sku_sales_submitted/)
  assert.match(overviewSkuSalesSubmittedSql, /quote\.submit_review/)
  assert.match(overviewSkuSalesSubmittedSql, /业务员/)
  assert.match(overviewSkuSalesSubmittedSql, /LIKE 'ou_%'/)
  assert.match(overviewSkuSalesOrderedSql, /sku_sales_ordered/)
  assert.match(overviewSkuSalesOrderedSql, /labor_fee_confirmations/)
  assert.match(overviewSkuSalesOrderedSql, /关联报价ID/)
  assert.doesNotMatch(overviewSkuSalesOrderedSql, /labor\.submit_review/)
  assert.match(overviewSkuSalesProducedSql, /sku_sales_produced/)
  assert.match(overviewSkuSalesProducedSql, /labor\.approve/)
  assert.doesNotMatch(overviewSkuQuoterSubmittedSql, moneyPattern)
  assert.doesNotMatch(overviewSkuQuoterApprovedSql, moneyPattern)
  assert.doesNotMatch(overviewSkuSalesSubmittedSql, moneyPattern)
  assert.doesNotMatch(overviewSkuSalesOrderedSql, moneyPattern)
  assert.doesNotMatch(overviewSkuSalesProducedSql, moneyPattern)
})

test('monthly sku query uses the earliest overview day through Beijing today', async () => {
  const sqls: string[] = []
  const pool = {
    query: async (sql: string) => {
      sqls.push(sql)
      if (sql.includes('overview_from_date')) return { rows: [{ overview_from_date: '2026-07-20' }] }
      if (sql.includes('sku_quoter_approved')) return { rows: [{ grain: '2026-09', union_id: 'on_lin', name: '林佩兰', avatar_url: '/lin.png', sku_quoter_approved: 2 }] }
      if (sql.includes('sku_quoter_submitted')) return { rows: [
        { grain: '2026-09-24', union_id: 'on_lin', name: '林佩兰', avatar_url: '/lin.png', sku_quoter_submitted: 1 },
        { grain: '2026-09', union_id: 'on_lin', name: '林佩兰', avatar_url: '/lin.png', sku_quoter_submitted: 4 },
      ] }
      if (sql.includes('sku_sales_submitted')) return { rows: [{ grain: '2026-08', union_id: 'on_chen', name: '陈灿雪', avatar_url: null, sku_sales_submitted: 9 }] }
      if (sql.includes('sku_sales_ordered')) return { rows: [] }
      if (sql.includes('sku_sales_produced')) return { rows: [] }
      if (sql.includes('is_sales')) {
        return { rows: [
          { union_id: 'on_lin', name: '林佩兰', avatar_url: '/lin.png', is_sales: false, is_quoter: true },
          { union_id: 'on_chen', name: '陈灿雪', avatar_url: null, is_sales: true, is_quoter: false },
        ] }
      }
      return { rows: [] }
    },
  }
  const board = await loadOverviewMonthlySku(pool as never, new Date('2026-09-24T08:00:00.000Z'))
  assert.equal(board.fromDate, '2026-07-20')
  assert.equal(board.toDate, '2026-09-24')
  assert.equal(board.periods[0], '2026-09-24')
  assert.equal(board.periods[board.periods.indexOf('2026-09') - 1], '2026-09-01')
  assert.ok(board.periods.includes('2026-08-31'))
  assert.ok(board.periods.includes('2026-07-20'))
  assert.deepEqual(board.periods.filter((period) => period.length === 7), ['2026-09', '2026-08', '2026-07'])
  assert.equal(board.quoters[0]?.name, '林佩兰')
  assert.equal(board.quoters[0]?.avatarUrl, '/lin.png')
  const todayIndex = board.periods.indexOf('2026-09-24')
  const monthIndex = board.periods.indexOf('2026-09')
  const augustIndex = board.periods.indexOf('2026-08')
  assert.equal(board.quoters[0]?.submitted[todayIndex], 1)
  assert.equal(board.quoters[0]?.submitted[monthIndex], 4)
  assert.equal(board.quoters[0]?.approved[monthIndex], 2)
  assert.equal(board.salespeople[0]?.name, '陈灿雪')
  assert.equal(board.salespeople[0]?.submitted[augustIndex], 9)
  assert.equal(sqls.filter((sql) => sql.includes('sku_quoter_submitted')).length, 1)
  assert.equal(sqls.filter((sql) => sql.includes('sku_sales_produced')).length, 1)
  assert.equal(sqls.filter((sql) => sql.includes('is_sales')).length, 1)
})
