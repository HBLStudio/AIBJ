import { CONTRACT_ISSUE_STATUSES } from './contract-export-access.js'
import type { ProductionWorkflowStep } from './production-workflow-steps.js'

export type ProductionWorkflowEventFacts = {
  action: string
  phase?: 'sample' | 'bulk'
  cadResult?: string | null
  sampleResult?: string | null
  remakeResult?: string | null
  beforeStatus?: string | null
  afterStatus?: string | null
}

const stepActions: Record<string, readonly string[]> = {
  'handler-assign': ['confirm_order'],
  'cad-submit': ['submit_cad'],
  'cad-review': ['confirm_cad', 'void'],
  supplier: ['confirm_supplier'],
  labor: ['labor.approve'],
  contract: ['contract.export'],
  'mold-media': ['submit_mold_photos'],
  'mold-review': ['confirm_mold'],
  'sample-media': ['submit_sample_photos'],
  'sample-review': ['confirm_sample', 'confirm_remake'],
  'sample-remake': ['confirm_remake'],
  'void-request': ['void'],
  void: ['void', 'confirm_void', 'confirm_remake'],
}

export function productionEventAction(event: ProductionWorkflowEventFacts) {
  return event.action.replace(/^production_order\./, '').split(':')[0]
}

function eventMatchesStep(step: ProductionWorkflowStep, event: ProductionWorkflowEventFacts) {
  if (step.phase === 'sample' ? event.phase !== 'sample' : event.phase === 'sample') return false
  const action = productionEventAction(event)
  if (!(stepActions[baseStepKey(step.key)] ?? []).includes(action)) return false
  if (action === 'void') {
    const key = baseStepKey(step.key)
    if (key === 'cad-review') return event.beforeStatus == null && event.afterStatus == null
    if (key === 'void-request') return event.afterStatus === '待确认作废'
    if (key === 'void') return event.afterStatus === '已作废'
  }
  if (action === 'contract.export' && (event.beforeStatus != null || event.afterStatus != null)) {
    return CONTRACT_ISSUE_STATUSES.has(event.beforeStatus ?? '') && event.afterStatus === '已下发'
  }
  return true
}

function baseStepKey(key: string) {
  return key.replace(/^bulk-/, '').replace(/-\d+$/, '')
}

export function productionWorkflowStepReached(step: ProductionWorkflowStep, events: readonly ProductionWorkflowEventFacts[]) {
  return currentSubmissionEvents(step, events).some((event) => eventMatchesStep(step, event))
}

function currentSubmissionEvents<T extends ProductionWorkflowEventFacts>(step: ProductionWorkflowStep, events: readonly T[]) {
  const key = baseStepKey(step.key)
  if (!['supplier', 'labor', 'contract', 'mold-media', 'mold-review', 'sample-media', 'sample-review', 'sample-remake'].includes(key)) return events
  let boundary = -1
  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index]!
    const action = productionEventAction(event)
    const resetsStep = (action === 'withdraw_submission' && ['supplier', 'labor', 'contract'].includes(key))
      || (action === 'contract_update_labor' && key !== 'supplier')
    if (resetsStep && (step.phase === 'sample' ? event.phase === 'sample' : event.phase !== 'sample')) {
      boundary = index
      break
    }
  }
  return boundary < 0 ? events : events.slice(boundary + 1)
}

export function productionWorkflowStepEvent<T extends ProductionWorkflowEventFacts>(step: ProductionWorkflowStep, events: readonly T[]): T | undefined {
  events = currentSubmissionEvents(step, events)
  const key = baseStepKey(step.key)
  const cycle = step.cycle ?? 1
  if (key === 'cad-review') {
    const confirmation = events.slice().reverse().find((event) => eventMatchesStep(step, event) && productionEventAction(event) === 'confirm_cad')
    if (confirmation) return confirmation
  }
  const matches = events.filter((event) => {
    if (!eventMatchesStep(step, event)) return false
    const action = productionEventAction(event)
    if (key === 'void' && action === 'confirm_remake') {
      return event.remakeResult === '确认退货' || event.afterStatus === '已作废' || event.action.endsWith(':确认退货')
    }
    if (key === 'sample-review') return action === 'confirm_sample'
    if (key === 'sample-remake') return action === 'confirm_remake'
    return true
  })
  return key === 'contract' || key === 'mold-media' || key === 'mold-review' ? matches.at(-1) : matches[cycle - 1]
}

export function productionCadWasVoided(event: ProductionWorkflowEventFacts | undefined, fallbackResult?: string | null) {
  if (!event) return false
  if (productionEventAction(event) === 'void') return true
  const result = event.cadResult ?? event.action.split(':')[1] ?? fallbackResult
  return result === '作废'
}

export function productionSampleWasReturned(event: ProductionWorkflowEventFacts | undefined, fallbackResult?: string | null) {
  return event?.sampleResult === '重新做'
    || event?.sampleResult === '退回重交影像'
    || event?.remakeResult === '可以重新提供样品'
    || fallbackResult === '重新做'
    || fallbackResult === '退回重交影像'
    || fallbackResult === '可以重新提供样品'
}
