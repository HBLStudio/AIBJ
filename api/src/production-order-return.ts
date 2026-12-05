import { productionWorkflowReturnTargets } from '../../shared/production-workflow-steps.js'
import { productionNeedsCadConfirmation } from '../../shared/production-entry.js'
import { payloadRecord, type OrderRow } from './production-order-action-context.js'
import { productionHasAttachment } from './production-order-fields.js'
import { SKIP_LABOR_CONFIRMATION_KEY } from './production-order-skip-labor.js'
import { productionWorkflowEvents } from './production-workflow-events.js'

export function clearProductionCadForReassignment(payload: Record<string, unknown>) {
  const fields = { CAD图: [], 业务确认CAD结果: null, 业务确认CAD图时间: null }
  payload.cadImages = []
  delete payload.cadSubmittedAt
  payload.fields = { ...payloadRecord(payload.fields), ...fields }
  return fields
}

export function assertProductionReturnTarget(row: OrderRow, returnToStatus?: string) {
  const payload = payloadRecord(row.payload)
  const targets = productionWorkflowReturnTargets(row.workflow_status ?? '', row.order_type, {
    createMethod: row.create_method,
    workflowEntry: typeof payload.workflowEntry === 'string' ? payload.workflowEntry : null,
    hasCadImages: productionHasAttachment(payload, 'cadImages', 'CAD图'),
    cadResult: row.cad_result,
    sampleResult: row.sample_result,
    remakeResult: row.remake_result,
    workflowEvents: productionWorkflowEvents(row.workflow_events),
    sourceSkipLaborConfirmation: row.source_skip_labor_confirmation,
    needsMold: payload.needsMold === true,
    needsProductImages: payload.needsProductImages !== false,
    needsCadConfirmation: productionNeedsCadConfirmation(payload),
    skipLaborConfirmation: payload[SKIP_LABOR_CONFIRMATION_KEY] === true,
  })
  if (!returnToStatus || !targets.some((target) => target.status === returnToStatus)) {
    throw Object.assign(new Error('production_order_return_target_invalid'), { statusCode: 409 })
  }
}
