import { CONTRACT_ISSUE_STATUSES } from './contract-export-access.js'
import { productionEventAction, type ProductionWorkflowEventFacts } from './production-workflow-events.js'

export type ProductionTimelinessEvent = ProductionWorkflowEventFacts & {
  createdAt: string
  skipsLabor?: boolean | null
  skipsProductImages?: boolean | null
}

const emptyTimes = {
  cadConfirmedAt: null,
  supplierConfirmedAt: null,
  laborSubmittedAt: null,
  contractExportedAt: null,
  samplePhotosSubmittedAt: null,
} satisfies Record<string, string | null>

export type ProductionTimelinessTimes = { [Key in keyof typeof emptyTimes]: string | null }

/** Apply each recorded transition in order, clearing only the steps it reopens. */
export function productionTimelinessTimes(events: readonly ProductionTimelinessEvent[]): ProductionTimelinessTimes {
  const times: ProductionTimelinessTimes = { ...emptyTimes }
  const clearIssue = () => {
    times.contractExportedAt = null
    times.samplePhotosSubmittedAt = null
  }
  const reopenSupplier = () => {
    times.supplierConfirmedAt = null
    times.laborSubmittedAt = null
    clearIssue()
  }
  for (const event of events) {
    if (event.phase === 'sample' || !Number.isFinite(Date.parse(event.createdAt))) continue
    const action = productionEventAction(event)
    const result = event.action.split(':')[1]
    switch (action) {
      case 'return_to_step':
      case 'resubmit':
        Object.assign(times, emptyTimes)
        break
      case 'submit_cad':
        times.cadConfirmedAt = null
        break
      case 'confirm_cad':
        times.cadConfirmedAt = (event.cadResult ?? result) === '可生产' ? event.createdAt : null
        break
      case 'withdraw_submission':
      case 'contract_return_modification':
      case 'labor.return_to_follower':
        reopenSupplier()
        break
      case 'confirm_supplier':
        reopenSupplier()
        times.supplierConfirmedAt = event.createdAt
        if (event.skipsLabor === false || (event.skipsLabor == null && event.afterStatus === '工费确认中')) {
          times.laborSubmittedAt = event.createdAt
        }
        break
      case 'contract_update_labor':
      case 'labor.update_labor':
        times.laborSubmittedAt = event.createdAt
        clearIssue()
        break
      case 'labor.withdraw_approval':
        clearIssue()
        break
      case 'contract.export':
        if (CONTRACT_ISSUE_STATUSES.has(event.beforeStatus ?? '') && event.afterStatus === '已下发') {
          times.contractExportedAt = event.createdAt
          times.samplePhotosSubmittedAt = null
        }
        break
      case 'submit_sample_photos':
        if (!event.skipsProductImages) times.samplePhotosSubmittedAt = event.createdAt
        break
      case 'return_to_product_media':
        times.samplePhotosSubmittedAt = null
        break
      case 'confirm_sample':
        if (['重新做', '退回重交影像'].includes(event.sampleResult ?? result ?? '')) times.samplePhotosSubmittedAt = null
        break
      case 'confirm_remake':
        if (result === '恢复返工' || event.remakeResult === '可以重新提供样品') times.samplePhotosSubmittedAt = null
        break
    }
  }
  return times
}

const shanghaiDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' })

export function productionDuration(start: string | null, end: string | null, unit: '天' | '小时') {
  if (!start || !end) return null
  const from = Date.parse(start)
  const to = Date.parse(end)
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) return null
  if (unit === '小时') return Math.round((to - from) / 36000) / 100
  const dateAtUtcMidnight = (time: number) => Date.parse(shanghaiDate.format(time) + 'T00:00:00Z')
  return (dateAtUtcMidnight(to) - dateAtUtcMidnight(from)) / 86400000
}

export function productionTimelinessDurations(times: ProductionTimelinessTimes, assignedAt: string | null) {
  return {
    supplierConfirmationDays: productionDuration(assignedAt, times.supplierConfirmedAt, '天'),
    cadDrawingDays: productionDuration(assignedAt, times.cadConfirmedAt, '天'),
    laborConfirmationDays: productionDuration(times.laborSubmittedAt, times.contractExportedAt, '天'),
    supplierProductionDays: productionDuration(times.contractExportedAt, times.samplePhotosSubmittedAt, '天'),
    fullProcessDays: productionDuration(assignedAt, times.samplePhotosSubmittedAt, '天'),
  }
}

export function productionTimelinessColumnValues(events: readonly ProductionTimelinessEvent[], assignedAt: string | null) {
  const times = productionTimelinessTimes(events)
  return {
    supplierConfirmedAt: times.supplierConfirmedAt,
    cadConfirmedAt: times.cadConfirmedAt,
    procurementOrderedAt: times.contractExportedAt,
    samplePhotosSubmittedAt: times.samplePhotosSubmittedAt,
    ...productionTimelinessDurations(times, assignedAt),
  }
}

export type ProductionTimelinessColumnValues = ReturnType<typeof productionTimelinessColumnValues>
