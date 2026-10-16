import assert from 'node:assert/strict'
import test from 'node:test'
import {
  MIX_OTHER_COLOR,
  MIX_OTHER_NAME,
  MIX_PIE_SLICE_LIMIT,
  MIX_TREND_SERIES_LIMIT,
  formatMixPercent,
  mixRanking,
  mixRowName,
  mixShares,
  mixSliceColor,
  mixTrendClientToViewX,
  mixTrendNearestIndex,
  mixTrendPointerInView,
  mixTrendPoints,
  mixTrendSeries,
  mixTrendShowDayValues,
  mixTrendXAt,
} from './overviewMixChart'
import { completeOverview, type OverviewMixRow, type OverviewPayload } from './businessOverviewModel'

const mix: OverviewMixRow[] = [
  { material: 'S925', style: '吊坠', total: 8 },
  { material: 'S925', style: '戒指', total: 4 },
  { material: '18K', style: '戒指', total: 2 },
  { material: '铜', style: '耳钉', total: 1 },
  { material: '不锈钢', style: '手镯', total: 1 },
  { material: '14K', style: '项链', total: 1 },
  { material: '10K', style: '套链', total: 1 },
  { material: '9K', style: '耳圈', total: 1 },
  { material: 'PT950', style: '配件', total: 1 },
  { material: '合金', style: '手链', total: 1 },
]

test('mix shares collapse the tail into 其他 and keep percents at 100', () => {
  const shares = mixShares(mixRanking(mix, 'material'))
  assert.equal(MIX_PIE_SLICE_LIMIT, 6)
  assert.equal(shares.length, 7)
  assert.deepEqual(shares.slice(0, 2).map((slice) => [slice.name, slice.total, slice.other]), [
    ['S925', 12, false],
    ['18K', 2, false],
  ])
  assert.equal(shares.at(-1)?.name, MIX_OTHER_NAME)
  assert.equal(shares.at(-1)?.total, 3)
  assert.equal(shares.at(-1)?.other, true)
  assert.equal(shares.reduce((total, slice) => total + Math.round(slice.percent * 10), 0), 1000)
  assert.equal(formatMixPercent(shares[0]?.percent ?? 0), '57.1%')
  assert.equal(shares.at(-1)?.color, MIX_OTHER_COLOR)
  assert.equal(mixSliceColor(0), '#0d9f75')
  assert.deepEqual(mixShares([]), [])
  assert.deepEqual(mixShares([{ name: 'S925', total: 4 }]).map((slice) => [slice.name, slice.percent, slice.other]), [['S925', 100, false]])
  assert.equal(formatMixPercent(100), '100%')
  assert.equal(formatMixPercent(9.5), '9.5%')
})

test('mix trend series follow the ranking and fill missing days with zeros', () => {
  const ranked = mixRanking(mix, 'material')
  const series = mixTrendSeries(ranked)
  assert.equal(MIX_TREND_SERIES_LIMIT, MIX_PIE_SLICE_LIMIT)
  assert.deepEqual(series.slice(0, 2).map((item) => item.key), ['S925', '18K'])
  assert.equal(series.at(-1)?.key, MIX_OTHER_NAME)
  assert.equal(series.length, 7)
  const points = mixTrendPoints(
    ['2026-09-16', '2026-09-17', '2026-09-18'],
    [
      { date: '2026-09-16', material: 'S925', style: '吊坠', total: 3 },
      { date: '2026-09-16', material: '合金', style: '手链', total: 1 },
      { date: '2026-09-18', material: 'S925', style: '戒指', total: 2 },
      { date: '2026-09-18', material: '18K', style: '戒指', total: 1 },
    ],
    'material',
    series,
  )
  assert.equal(points[0]?.values.S925, 3)
  assert.equal(points[0]?.values[MIX_OTHER_NAME], 1)
  assert.equal(points[1]?.values.S925, 0)
  assert.equal(points[2]?.values.S925, 2)
  assert.equal(points[2]?.values['18K'], 1)
  assert.equal(mixRowName({ material: 'S925', style: '吊坠' }, 'combo'), 'S925 吊坠')
  const styleShares = mixShares(mixRanking(mix, 'style'))
  assert.equal(styleShares[0]?.name, '吊坠')
  assert.equal(styleShares[0]?.total, 8)
})

test('mix trend shows daily values only for one series and maps hover in viewBox space', () => {
  assert.equal(mixTrendShowDayValues(1), true)
  assert.equal(mixTrendShowDayValues(7), false)
  const naiveLetterboxX = mixTrendClientToViewX(150, 0, 1100, 640)
  assert.equal(mixTrendNearestIndex(naiveLetterboxX, 7, 640), 1)
  const letterboxViewX = 150 - (1100 - 640) / 2
  assert.equal(mixTrendPointerInView(letterboxViewX, 640), false)
  assert.equal(mixTrendNearestIndex(8, 7, 1100), 0)
  assert.equal(mixTrendNearestIndex(mixTrendXAt(1, 7, 1100), 7, 1100), 1)
  assert.equal(mixTrendPointerInView(8, 1100), true)
})

test('completeOverview drops empty mix daily rows', () => {
  const filled = completeOverview({
    mixDaily: [
      { date: '2026-09-16', material: 'S925', style: '吊坠', total: 2 },
      { date: '', material: '铜', style: '耳钉', total: 1 },
      { date: '2026-09-17', material: '18K', style: '戒指', total: 0 },
    ],
  } as OverviewPayload)
  assert.deepEqual(filled.mixDaily, [{ date: '2026-09-16', material: 'S925', style: '吊坠', total: 2 }])
  assert.deepEqual(completeOverview({ summary: { quotesCreated: 1, quotesApproved: 0 } } as OverviewPayload).mixDaily, [])
})
