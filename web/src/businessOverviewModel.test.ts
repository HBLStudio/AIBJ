import assert from 'node:assert/strict'
import test from 'node:test'
import {
  APPROVED_SERIES_COLOR,
  CREATED_SERIES_COLOR,
  LONG_WAIT_LABEL,
  NEUTRAL_DELTA_COLOR,
  POSITIVE_COLOR,
  RANK_COLORS,
  RANK_LIMIT,
  RETURN_COLOR,
  RETURNED_SERIES_COLOR,
  WARNING_COLOR,
  WEEKDAY_WAIT_MS,
  backlogStageOrder,
  backlogTotal,
  comboRanking,
  completeMonthlySku,
  completeOverview,
  formatHours,
  monthlyLabel,
  skuPeriodLabel,
  skuDaysInRange,
  defaultSkuDateRange,
  pagedSkuDays,
  skuRangeLabel,
  personHasSkuInPeriods,
  hoursDelta,
  isUnassignedRankName,
  materialRanking,
  periodDelta,
  periodDeltaBaseline,
  periodDeltaTone,
  skuPageRangeLabel,
  trendYTicks,
  rankedPeople,
  shanghaiWeekdayMillis,
  showPeriodDelta,
  stageAgeCaption,
  styleRanking,
  topRanked,
  waitedLongerThanWeekdays,
  type OverviewMixRow,
  type OverviewPayload,
} from './businessOverviewModel'

const mix: OverviewMixRow[] = [
  { material: 'S925', style: '吊坠', total: 8 },
  { material: 'S925', style: '戒指', total: 4 },
  { material: '18K', style: '戒指', total: 2 },
  { material: '合金', style: '耳钉', total: 1 },
  { material: '钛', style: '吊坠', total: 1 },
  { material: 'PT950', style: '戒指', total: 0 },
]

test('material and style rankings drop zeros and keep totals', () => {
  assert.deepEqual(materialRanking(mix).map((item) => [item.name, item.total]), [
    ['S925', 12],
    ['18K', 2],
    ['合金', 1],
    ['钛', 1],
  ])
  assert.deepEqual(styleRanking(mix).map((item) => [item.name, item.total]), [
    ['吊坠', 9],
    ['戒指', 6],
    ['耳钉', 1],
  ])
  assert.deepEqual(comboRanking(mix).map((item) => [item.name, item.total]), [
    ['S925 吊坠', 8],
    ['S925 戒指', 4],
    ['18K 戒指', 2],
    ['合金 耳钉', 1],
    ['钛 吊坠', 1],
  ])
  assert.equal(RANK_LIMIT, 8)
  assert.deepEqual(topRanked([1, 2, 3, 4, 5, 6, 7, 8, 9]), [1, 2, 3, 4, 5, 6, 7, 8])
})

test('headline copy stays compact and fills missing overview fields', () => {
  assert.equal(periodDelta(12, 8), '↑4')
  assert.equal(periodDelta(1, 3), '↓2')
  assert.equal(periodDelta(2, 2), '')
  assert.equal(periodDeltaBaseline('today'), '较昨日')
  assert.equal(periodDeltaBaseline('7d'), '较前7天')
  assert.equal(periodDeltaBaseline('30d'), '较前30天')
  assert.equal(periodDeltaBaseline('all'), '')
  assert.equal(formatHours(null), '—')
  assert.equal(formatHours(0.4), '0.4')
  assert.equal(formatHours(5.5), '5.5')
  assert.equal(formatHours(6), '6')
  assert.equal(hoursDelta(5.5, 6.1), '↓0.6')
  assert.equal(hoursDelta(7, 5), '↑2')
  assert.equal(hoursDelta(null, 4), '')
  assert.deepEqual(trendYTicks(1), [1, 0])
  assert.deepEqual(trendYTicks(12), [12, 5, 0])
  assert.deepEqual(trendYTicks(150), [150, 50, 0])
  assert.equal(isUnassignedRankName('未分配'), true)
  assert.equal(isUnassignedRankName('陈灿雪'), false)
  assert.equal(skuPageRangeLabel(['2026-09-22', '2026-09-21', '2026-09-16'], '2026-09-22'), '9/16 – 今天')
  assert.equal(skuPageRangeLabel(['2026-09-01'], '2026-09-22'), '9/1')
  assert.deepEqual(rankedPeople([{ name: '王沈翔', total: 0 }, { name: '林佩兰', total: 9 }]).map((item) => item.name), ['林佩兰'])
  const filled = completeOverview({ summary: { quotesCreated: 1, quotesApproved: 0 } } as OverviewPayload)
  assert.equal(filled.summary.quotesReturned, 0)
  assert.equal(filled.summary.avgApproveHours, null)
  assert.equal(filled.previous.newCustomers, 0)
  assert.deepEqual(filled.orderSalespeople, [])
  assert.deepEqual(filled.mix, [])
  assert.deepEqual(filled.mixDaily, [])
  assert.equal(filled.dailyGrain, 'day')
  assert.equal(filled.backlog.contractNotIssued, 0)
  assert.equal(showPeriodDelta('7d'), true)
  assert.equal(showPeriodDelta('all'), false)
  assert.notEqual(CREATED_SERIES_COLOR, APPROVED_SERIES_COLOR)
  assert.notEqual(CREATED_SERIES_COLOR, RETURNED_SERIES_COLOR)
  assert.notEqual(APPROVED_SERIES_COLOR, RETURNED_SERIES_COLOR)
  assert.equal(new Set(Object.values(RANK_COLORS)).size, Object.keys(RANK_COLORS).length)
  assert.deepEqual(filled.backlogStages.businessConfirmation, { oldestEnteredAt: null, holderName: null })
  assert.deepEqual(filled.backlogStages.laborBossReview, { oldestEnteredAt: null, holderName: null })
  assert.deepEqual(filled.monthlySku, { fromDate: '', toDate: '', periods: [], quoters: [], salespeople: [] })
  assert.equal(monthlyLabel('2026-09'), '2026/9')
  assert.equal(skuPeriodLabel('2026-09-24', '2026-09', '2026-09-24'), '今天')
  assert.equal(skuPeriodLabel('2026-09-23', '2026-09', '2026-09-24'), '9/23')
  assert.equal(skuPeriodLabel('2026-09-01', '2026-09', '2026-09-24'), '9/1')
  assert.equal(skuPeriodLabel('2026-09', '2026-09', '2026-09-24'), '本月')
  assert.equal(skuPeriodLabel('2026-08', '2026-09', '2026-09-24'), '2026/8')
  const periods = ['2026-09-24', '2026-09-01', '2026-09', '2026-08-31', '2026-08-01', '2026-08']
  assert.deepEqual(defaultSkuDateRange('2026-07-20', '2026-09-24'), { start: '2026-09-01', end: '2026-09-24' })
  assert.deepEqual(defaultSkuDateRange('2026-09-10', '2026-09-24'), { start: '2026-09-10', end: '2026-09-24' })
  assert.equal(skuRangeLabel('2026-09-01', '2026-09-24', '2026-09-24'), '9/1 – 今天')
  assert.deepEqual(skuDaysInRange(periods, '2026-09-01', '2026-09-24'), ['2026-09-24', '2026-09-01'])
  assert.deepEqual(skuDaysInRange(periods, '2026-08-01', '2026-08-31'), ['2026-08-31', '2026-08-01'])
  const eightDays = ['2026-09-24', '2026-09-23', '2026-09-22', '2026-09-21', '2026-09-20', '2026-09-19', '2026-09-18', '2026-09-01']
  assert.deepEqual(pagedSkuDays(eightDays, 1).days, eightDays.slice(0, 7))
  assert.equal(pagedSkuDays(eightDays, 1).pageSize, 7)
  assert.deepEqual(pagedSkuDays(eightDays, 2).days, ['2026-09-01'])
  assert.equal(pagedSkuDays(eightDays, 9).page, 2)
  assert.equal(personHasSkuInPeriods({ unionId: null, name: '林佩兰', avatarUrl: null, submitted: [1, 0, 5], approved: [0, 0, 0], ordered: [0, 0, 0], produced: [0, 0, 0] }, [0, 1]), true)
  assert.equal(personHasSkuInPeriods({ unionId: null, name: '王沈翔', avatarUrl: null, submitted: [0, 0, 8], approved: [0, 0, 0], ordered: [0, 0, 0], produced: [0, 0, 0] }, [0, 1]), false)
  const monthly = completeMonthlySku({
    fromDate: '2026-08-01',
    toDate: '2026-09-24',
    periods: ['2026-09-24', '2026-09-01', '2026-09', '2026-08-31', '2026-08', 'today', 'bad'],
    quoters: [{ unionId: null, name: '林佩兰', avatarUrl: null, submitted: [1, 0, 5], approved: [], ordered: [], produced: [] }],
  })
  assert.deepEqual(monthly.periods, ['2026-09-24', '2026-09-01', '2026-09', '2026-08-31', '2026-08'])
  assert.deepEqual(monthly.quoters[0]?.submitted, [1, 0, 5, 0, 0])
  assert.deepEqual(monthly.quoters[0]?.approved, [0, 0, 0, 0, 0])
  assert.deepEqual(monthly.quoters[0]?.ordered, [0, 0, 0, 0, 0])
  assert.equal(monthly.quoters[0]?.avatarUrl, null)
})

test('delta tone, boss order and backlog totals', () => {
  assert.equal(backlogTotal({ businessConfirmation: 4, quoteReview: 2, laborBossReview: 1, contractNotIssued: 3 }), 10)
  assert.equal(periodDeltaTone('created', 12, 8), POSITIVE_COLOR)
  assert.equal(periodDeltaTone('approved', 4, 4), NEUTRAL_DELTA_COLOR)
  assert.equal(periodDeltaTone('returned', 2, 1), WARNING_COLOR)
  assert.equal(periodDeltaTone('returned', 1, 3), POSITIVE_COLOR)
  assert.equal(periodDeltaTone('created', 1, 3), RETURN_COLOR)
  assert.equal(periodDeltaTone('hours', 5.5, 6.1), POSITIVE_COLOR)
  assert.equal(periodDeltaTone('hours', 7, 5), RETURN_COLOR)
  assert.deepEqual(backlogStageOrder(false), ['businessConfirmation', 'quoteReview', 'laborBossReview', 'contractNotIssued'])
  assert.deepEqual(backlogStageOrder(true), ['laborBossReview', 'businessConfirmation', 'quoteReview', 'contractNotIssued'])
})

test('oldest stage age and 2 Shanghai weekdays exclude Saturday and Sunday', () => {
  const now = new Date('2026-09-22T08:00:00.000Z')
  assert.equal(stageAgeCaption(null, now), null)
  assert.equal(stageAgeCaption('2026-09-22T07:30:00.000Z', now), '不到 1 小时')
  assert.equal(stageAgeCaption('2026-09-22T02:00:00.000Z', now), '已停 6 小时')
  assert.equal(stageAgeCaption('2026-09-20T08:00:00.000Z', now), '已停 2 天')
  const thursdayStart = new Date('2026-09-16T16:00:00.000Z')
  const saturdayStart = new Date('2026-09-18T16:00:00.000Z')
  const mondayStart = new Date('2026-09-20T16:00:00.000Z')
  assert.equal(shanghaiWeekdayMillis(thursdayStart, saturdayStart), WEEKDAY_WAIT_MS)
  assert.equal(waitedLongerThanWeekdays(thursdayStart.toISOString(), saturdayStart), false)
  assert.equal(waitedLongerThanWeekdays(thursdayStart.toISOString(), new Date(mondayStart.getTime() + 1)), true)
  assert.equal(waitedLongerThanWeekdays('2026-09-21T08:00:00.000Z', now), false)
  assert.equal(waitedLongerThanWeekdays(null, now), false)
  assert.equal(LONG_WAIT_LABEL, '等得较久')
  const filled = completeOverview({
    backlogStages: { quoteReview: { oldestEnteredAt: '2026-09-10T00:00:00.000Z', holderName: '未分配' } },
  } as OverviewPayload)
  assert.equal(filled.backlogStages.quoteReview.oldestEnteredAt, '2026-09-10T00:00:00.000Z')
  assert.equal(filled.backlogStages.quoteReview.holderName, '未分配')
  assert.equal(filled.backlogStages.contractNotIssued.holderName, null)
})
