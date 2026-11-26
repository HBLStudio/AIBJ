import assert from 'node:assert/strict'
import test from 'node:test'
import { reconstructProgressStart, type ProgressHistoryEvent } from './production-progress-history.js'

const event = (at: string, kind: 'production' | 'contract', before: Record<string, unknown>, after: Record<string, unknown>): ProgressHistoryEvent => ({ at, kind, before, after })
test('history needs proof of both statuses, including mold confirmation and original bulk history only', () => {
  const events = [
    event('2026-11-01T02:00:00Z', 'production', { status: '待确认供应商' }, { workflow_status: '待合同下单', orderType: '大货', needsMold: true }),
    event('2026-11-02T02:00:00Z', 'contract', { status: '未下发' }, { status: '已下发' }),
    event('2026-11-04T02:00:00Z', 'production', { status: '待确认模具影像' }, { workflow_status: '待提交样品图' }),
  ]
  assert.equal(reconstructProgressStart(events), '2026-11-04T02:00:00Z')
  assert.equal(reconstructProgressStart(events.slice(1, 2)), null, 'contract date alone cannot prove product node')
  assert.equal(reconstructProgressStart([events[2]!]), null, 'product event alone cannot prove contract issued')
  assert.equal(reconstructProgressStart([...events, event('2026-11-20T02:00:00Z', 'contract', { status: '已变更' }, { status: '已下发' })]), '2026-11-04T02:00:00Z')
})
test('contract export can prove simultaneous product entry only with prior workflow and mold facts', () => {
  const before = event('2026-11-01T02:00:00Z', 'production', {}, { workflow_status: '待合同下单', orderType: '大货', needsMold: false })
  const issue = event('2026-11-02T02:00:00Z', 'contract', { status: '未下发' }, { status: '已下发' })
  assert.equal(reconstructProgressStart([before, issue]), issue.at)
  assert.equal(reconstructProgressStart([{ ...before, after: { workflow_status: '待合同下单', orderType: '大货' } }, issue]), null)
  assert.equal(reconstructProgressStart([{ ...before, after: { ...before.after, orderType: ['大货'] } }, issue]), issue.at)
  assert.equal(reconstructProgressStart([{ ...before, after: { ...before.after, orderType: ['样品'] } }, issue]), issue.at)
  assert.equal(reconstructProgressStart([issue, event('2026-11-20T02:00:00Z', 'production', { status: '待提交样品图' }, { followerRequirements: '改资料' })]), null, 'later edits do not prove when product entry happened')
})

test('a return and later re-entry uses the latest target-node entry as the new timing start', () => {
  const events = [
    event('2026-11-01T02:00:00Z', 'production', { status: '待确认供应商' }, { workflow_status: '待合同下单', orderType: '样品' }),
    event('2026-11-01T03:00:00Z', 'contract', { status: '未下发' }, { status: '已下发' }),
    event('2026-11-01T04:00:00Z', 'production', { status: '待合同下单' }, { workflow_status: '待提交样品图', orderType: '样品' }),
    event('2026-11-04T02:00:00Z', 'production', { status: '待提交样品图' }, { workflow_status: '退回跟单', orderType: '样品' }),
    event('2026-11-08T02:00:00Z', 'production', { status: '退回跟单' }, { workflow_status: '待提交样品图', orderType: '样品' }),
  ]
  assert.equal(reconstructProgressStart(events), '2026-11-08T02:00:00Z')
})
