import assert from 'node:assert/strict'
import test from 'node:test'
import { productionDuration, productionTimelinessDurations, productionTimelinessTimes, type ProductionTimelinessEvent } from './production-timeliness.js'

const date = (day: number) => `2026-12-${String(day).padStart(2, '0')}T02:00:00Z`
const event = (action: string, day: number, facts: Partial<ProductionTimelinessEvent> = {}) => ({ action, createdAt: date(day), ...facts })
const issue = (day: number, beforeStatus = '未下发') => event('contract.export', day, { beforeStatus, afterStatus: '已下发' })
const durations = (events: ProductionTimelinessEvent[]) => productionTimelinessDurations(productionTimelinessTimes(events), date(1))

test('timeliness compares Beijing dates for days and elapsed time for hours', () => {
  assert.equal(productionDuration('2026-12-24T15:59:00Z', '2026-12-24T16:01:00Z', '天'), 1)
  assert.equal(productionDuration('2026-12-24T08:00:00Z', '2026-12-24T08:00:00Z', '天'), 0)
  assert.equal(productionDuration(null, date(1), '天'), null)
  assert.equal(productionDuration('2026-12-01T03:00:00Z', date(1), '天'), null)
  assert.equal(productionDuration('2026-12-24T08:00:00Z', '2026-12-24T10:30:00Z', '小时'), 2.5)
})

test('labor tracks submission to the quoter through actual issue and ignores review and repeat exports', () => {
  const order = [
    event('production_order.submit_cad', 2), event('production_order.confirm_cad:可生产', 3),
    event('production_order.confirm_supplier', 3, { skipsLabor: false }),
    event('labor.submit_review', 4), event('labor.approve', 5), issue(7), issue(8, '已下发'),
    event('production_order.submit_sample_photos', 9),
  ]
  assert.deepEqual(durations(order), {
    supplierConfirmationDays: 2, cadDrawingDays: 2, laborConfirmationDays: 4, supplierProductionDays: 2, fullProcessDays: 8,
  })
  const updated = [...order, event('labor.update_labor', 10), event('labor.submit_review', 11)]
  assert.equal(durations(updated).laborConfirmationDays, null)
  assert.equal(productionTimelinessTimes(updated).contractExportedAt, null)
  assert.equal(durations([...updated, issue(13, '已变更')]).laborConfirmationDays, 3)
  assert.equal(durations([...updated, issue(13, '已变更')]).fullProcessDays, null)
})

test('reopened steps clear previous results without borrowing the source sample phase', () => {
  const original = [event('production_order.confirm_cad:可生产', 2), event('production_order.confirm_supplier', 3, { skipsLabor: false }),
    issue(4), event('production_order.submit_sample_photos', 5)]
  const returnedPhoto = [...original, event('production_order.confirm_sample', 6, { sampleResult: '退回重交影像' })]
  assert.equal(durations(returnedPhoto).supplierProductionDays, null)
  assert.equal(durations(returnedPhoto).laborConfirmationDays, 1)
  assert.equal(durations([...returnedPhoto, event('production_order.submit_sample_photos', 8)]).supplierProductionDays, 4)
  const returnedSupplier = [...original, event('production_order.contract_return_modification', 6)]
  assert.equal(durations(returnedSupplier).supplierConfirmationDays, null)
  assert.equal(durations(returnedSupplier).cadDrawingDays, 1)
  assert.equal(durations([...original, event('production_order.return_to_step', 6), event('production_order.submit_cad', 7)]).cadDrawingDays, null)
  assert.equal(durations(original.map((item) => ({ ...item, phase: 'sample' }))).fullProcessDays, null)
})

test('explicitly skipped labor and product photos leave the relevant durations blank', () => {
  const events = [event('production_order.confirm_supplier', 1, { skipsLabor: true }), issue(2),
    event('production_order.submit_sample_photos', 5, { skipsProductImages: true })]
  assert.deepEqual(durations(events), {
    supplierConfirmationDays: 0, cadDrawingDays: null, laborConfirmationDays: null, supplierProductionDays: null, fullProcessDays: null,
  })
})
