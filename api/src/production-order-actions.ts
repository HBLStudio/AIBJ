import { hasProductionFollowerRole } from '../../shared/production-following.js'
import { productionSameOwnerSupplierStep } from '../../shared/production-field-editing.js'
import { FOLLOWER_PRODUCTION_ACTIONS, productionCanRestoreRemake, SALES_PRODUCTION_ACTIONS } from '../../shared/production-actions.js'
import type { AppConfig } from '../../shared/config.js'
import { enqueueProductionWithdrawalNotifications } from './production-order-notifications.js'
import { productionContractPreviouslyIssuedSql, productionCurrentQuoteLateralSql, productionLaborReviewSubmittedSql } from './production-order-list-query.js'
import { confirmProductionSupplier, withdrawProductionSubmission } from './production-order-submission.js'
import { payloadRecord, type Actor, type OrderRow } from './production-order-action-context.js'
import type { Pool } from 'pg'
import { applyProductionMediaAction } from './production-order-media-action.js'
import fs from 'node:fs/promises'
import {
isProductionCadResult,
isProductionRemakeResult,
isProductionSampleResult,
productionActionAllowed,
productionCanDirectVoid,
productionActionReasonRequired,
productionNextStatus,
productionRequiresSupplierScreenshot,
type ProductionAction,
} from '../../shared/production-order-workflow.js'
import {
  persistConfirmationImages,
  recordStateChangeConfirmation,
  recordStateChangeRequest,
  type PersistedConfirmationAttachment,
  type UploadedConfirmationImage,
} from './production-state-changes.js'
import { getProductionRecordFieldAccess, getProductionFieldActionKeys, getProductionSameOwnerPolicy, productionPolicyReader } from './production-same-owner-access.js'
import { getProductionWorkspaceRoles, hasProductionWorkspaceAccess, productionAssignmentSubmitted, canActOnProductionOrder } from './production-order-access.js'
import { productionHasAttachment, productionUpdateFields } from './production-order-fields.js'
import { enqueueProductionUpdate } from './production-order-updates.js'
import { createProductionBulkCopy } from './production-order-bulk-conversion.js'
import { assignProductionHandler } from './production-order-assignment.js'
import { archiveDirectlyVoidedProductionOrder } from './production-order-direct-void.js'
import { assertProductionVoidMode } from './production-order-void-validation.js'
import { hasProductionOwnerRole, productionNeedsCadConfirmation } from '../../shared/production-entry.js'
import { productionPayloadBoolean } from '../../shared/production-payload-values.js'
import { productionNeedsLaborConfirmation } from '../../shared/production-labor-choice.js'
import { productionSourceSkipLaborSql, productionWorkflowEventsSql } from './production-workflow-events.js'
import { assertProductionReturnTarget, clearProductionCadForReassignment } from './production-order-return.js'
import { productionDesignSyncActive, syncProductionDesignSources } from './production-design-sync.js'
import { productionFinalCadActive, productionFinalFromCadSql, syncProductionFinalCad } from './production-final-cad.js'
import { productionDesignSalespersonSql } from './production-order-resubmit.js'
import { canAccessTestRecord } from './test-record-scope.js'
export { applyProductionContractExportStatus, enqueueProductionOrderFieldUpdate, enqueueProductionUpdate, resolveBossUnionId, revertProductionContractExportStatus, revertProductionContractIssueStatus, setProductionWorkflowStatusByRecordId } from './production-order-updates.js'

function productionCommentApprovalAction(action: ProductionAction, extra?: string) {
  if (action === 'confirm_cad' && extra) return `${action}:${extra}`
  if (action === 'confirm_sample' && extra === '退回重交影像') return `${action}:${extra}`
  return action
}

export function clearProductionSampleMedia(payload: Record<string, unknown>, patch: Record<string, unknown>) {
  delete payload.sampleImages
  delete payload.samplePhotosSubmittedAt
  const fields = payload.fields && typeof payload.fields === 'object' && !Array.isArray(payload.fields)
    ? { ...payload.fields as Record<string, unknown> }
    : null
  if (fields) {
    fields.样品实物图 = []
    payload.fields = fields
  }
  // Keep the Feishu mirror aligned with the new sample-media round.
  patch.样品实物图 = []
}

export async function applyProductionAction(
  pool: Pool,
  orderId: string,
  session: Actor,
  action: ProductionAction,
  input: {
    reason?: string
    expectedVoidMode?: 'direct' | 'request' | 'confirm' | 'design'
    cadResult?: string
    sampleResult?: string
    shipped?: string
    orderType?: string
    needsCadConfirmation?: boolean
    needsProductImages?: boolean
    needsMold?: boolean
    orderQuantity?: number | null
    handlerId?: string
    urgency?: string
    remakeResult?: string
    supplier?: string
    quoterUnionId?: string
    needLaborConfirmation?: boolean
    returnToStatus?: string
    closeReviewCard?: boolean
    isMobileRequest?: boolean
    confirmationFiles?: UploadedConfirmationImage[]
  },
  testOnly = false,
  notificationConfig?: Pick<AppConfig, 'PUBLIC_BASE_URL' | 'WEB_BASE_URL'> & { BUSINESS_DATA_DIR?: string },
) {
  const closeAction = action === 'request_close' || action === 'approve_close' || action === 'reject_close'
  let roles: Set<string> = await getProductionWorkspaceRoles(pool, session)
  if (!hasProductionWorkspaceAccess(roles)) throw Object.assign(new Error('production_workspace_forbidden'), { statusCode: 403 })
  if (!canActOnProductionOrder(roles)) throw Object.assign(new Error('production_order_action_forbidden'), { statusCode: 403 })
  let currentKeys = await getProductionFieldActionKeys(pool, session, action)
  if (!currentKeys.has(`production.${action}`)
    && !(await getProductionSameOwnerPolicy(pool, session, roles, currentKeys))?.actionKeys.has(`production.${action}`)) {
    throw Object.assign(new Error('production_order_action_forbidden'), { statusCode: 403 })
  }
  if (action === 'withdraw_submission' && !notificationConfig) throw new Error('production_order_notification_failed')
  const client = await pool.connect()
  let copiedOrderId: string | null = null
  const writtenConfirmationPaths: string[] = []
  try {
    await client.query('BEGIN')
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))', [orderId])
    const locked = await client.query<OrderRow & { contract_previously_issued?: boolean; design_salesperson?: boolean }>(
      `SELECT po.id, po.feishu_record_id, po.quote_id, po.quote_version, po.created_by, po.create_method, po.order_type, po.void_status, po.void_confirmed_at, po.cad_result,
              po.sample_result, po.remake_result, po.shipped, po.handler_union_id, po.salesperson_union_id, po.payload,
              po.workflow_status, po.close_status, po.close_requested_by_union_id, po.close_requested_at,
              po.close_request_note, po.close_reviewed_by_union_id, po.close_reviewed_at, po.close_review_note,
              po.pause_status, po.pause_requested_by_union_id, po.pause_requested_at, po.pause_request_note,
              po.pause_confirmed_by_union_id, po.pause_confirmed_at, po.pause_confirm_note,
              ${productionFinalFromCadSql()} AS final_confirmation_from_cad,
              ${productionDesignSalespersonSql()} AS design_salesperson,
              ${action === 'withdraw_submission' ? `current_pq.labor_status, ${productionLaborReviewSubmittedSql} AS labor_review_submitted, COALESCE(current_pq.ambiguous, false) AS related_quote_ambiguous` : `NULL::text AS labor_status, false AS labor_review_submitted, false AS related_quote_ambiguous`},
              ${action === 'return_to_step' ? productionWorkflowEventsSql('po') : 'NULL'} AS workflow_events,
              ${action === 'return_to_step' ? productionSourceSkipLaborSql('po') : 'NULL'} AS source_skip_labor_confirmation,
              COALESCE(
                NULLIF(BTRIM(po.payload->>'material'), ''),
                NULLIF(BTRIM(po.payload #>> '{fields,材质}'), ''),
                NULLIF(BTRIM(q.payload #>> '{fields,材质}'), ''),
                (
                  SELECT NULLIF(BTRIM(pq.payload #>> '{fields,材质}'), '')
                    FROM production_quotes pq
                   WHERE pq.deleted_at IS NULL
                     AND (pq.production_order_id = po.id OR pq.production_record_id = po.feishu_record_id)
                   ORDER BY pq.updated_at DESC, pq.id DESC
                   LIMIT 1
                )
              ) AS material,
              (
                SELECT MAX(c.payload #>> '{fields,合同导出时间}')
                  FROM production_quotes pq
                  JOIN supplier_contracts c ON c.production_quote_id = pq.id
                 WHERE (pq.production_record_id = po.feishu_record_id OR pq.production_order_id = po.id) AND pq.deleted_at IS NULL
                   AND pq.contract_status IN ('已下发', '已变更')
              ) AS contract_exported_at,
              ${productionContractPreviouslyIssuedSql()} AS contract_previously_issued
         FROM production_orders po
         LEFT JOIN quotes q ON q.id = po.quote_id
         ${action === 'withdraw_submission' ? productionCurrentQuoteLateralSql('po') : ''}
        WHERE po.id = $1 AND po.deleted_at IS NULL AND po.create_method <> 'excel'
          AND (NOT $2::boolean OR po.payload->>'origin' = 'test')
        FOR UPDATE OF po`,
      [orderId, testOnly],
    )
    const row = locked.rows[0]
    if (!row || !canAccessTestRecord(row, session.unionId)) throw Object.assign(new Error('production_order_not_found'), { statusCode: 404 })
    const reader = productionPolicyReader(client.query.bind(client))
    const authorizeLocked = async () => {
      const currentRoles = await getProductionWorkspaceRoles(reader, session)
      if (!hasProductionWorkspaceAccess(currentRoles) || !canActOnProductionOrder(currentRoles)) throw Object.assign(new Error('production_order_action_forbidden'), { statusCode: 403 })
      currentKeys = await getProductionFieldActionKeys(reader, session, action)
      const current = await getProductionRecordFieldAccess(reader, session, currentRoles,
        row.salesperson_union_id, row.handler_union_id || payloadRecord(row.payload).handlerId as string | undefined, currentKeys)
      if (!current.actionKeys.has(`production.${action}`)) throw Object.assign(new Error('production_order_action_forbidden'), { statusCode: 403 })
      return current
    }
    const access = await authorizeLocked()
    roles = access.roles
    if (!access.actionKeys.has(`production.${action}`)) throw Object.assign(new Error('production_order_action_forbidden'), { statusCode: 403 })
    if (action === 'withdraw_submission' && !roles.has('super_admin')) {
      const follower = row.handler_union_id || payloadRecord(row.payload).handlerId
      if (!hasProductionFollowerRole(roles) || follower !== session.unionId || !productionAssignmentSubmitted(row.workflow_status, row.salesperson_union_id, typeof follower === 'string' ? follower : null)) {
        throw Object.assign(new Error('production_order_action_forbidden'), { statusCode: 403 })
      }
    }
    if (!closeAction && !roles.has('super_admin')) {
      const handlerId = row.handler_union_id || (payloadRecord(row.payload).handlerId as string | undefined)
      const isSales = hasProductionOwnerRole(roles) && row.salesperson_union_id === session.unionId
      const isFollower = hasProductionFollowerRole(roles) && handlerId === session.unionId && productionAssignmentSubmitted(row.workflow_status, row.salesperson_union_id, handlerId)
      if (!isSales && !isFollower) throw Object.assign(new Error('production_order_not_found'), { statusCode: 404 })
      if (((action === 'void' || action === 'request_pause' || action === 'request_resume' || (action === 'confirm_cad' && input.cadResult === '作废')) && !isSales)
        || ((action === 'confirm_void' || action === 'confirm_pause' || action === 'confirm_resume' || action === 'withdraw_submission') && !isFollower)) {
        throw Object.assign(new Error('production_order_action_forbidden'), { statusCode: 403 })
      }
    }
    const payload = payloadRecord(row.payload)
    if (!closeAction && roles.has('design_dev') && !roles.has('super_admin')) {
      const isFollower = hasProductionFollowerRole(roles) && (row.handler_union_id || payload.handlerId) === session.unionId && productionAssignmentSubmitted(row.workflow_status, row.salesperson_union_id, session.unionId)
      const isOwner = hasProductionOwnerRole(roles) && row.salesperson_union_id === session.unionId
      if (!(FOLLOWER_PRODUCTION_ACTIONS.has(action) && isFollower) && !(SALES_PRODUCTION_ACTIONS.has(action) && isOwner)) {
        throw Object.assign(new Error('production_order_action_forbidden'), { statusCode: 403 })
      }
    }
    if (!roles.has('super_admin') && ['submit_mold_photos', 'confirm_mold', 'submit_sample_photos', 'confirm_sample', 'mark_shipped'].includes(action)) {
      const allowedActor = action === 'submit_mold_photos' || action === 'submit_sample_photos'
        ? hasProductionFollowerRole(roles) && (row.handler_union_id || payload.handlerId) === session.unionId
        : hasProductionOwnerRole(roles) && row.salesperson_union_id === session.unionId
      if (!allowedActor) throw Object.assign(new Error('production_order_action_forbidden'), { statusCode: 403 })
    }
    const historyBefore = structuredClone({ ...payload, handler_union_id: row.handler_union_id || payload.handlerId || null, cadResult: row.cad_result, sampleResult: row.sample_result, voidStatus: row.void_status, orderType: row.order_type, status: row.workflow_status, remakeResult: row.remake_result, shipped: row.shipped, closeStatus: row.close_status, closeRequestedBy: row.close_requested_by_union_id, closeRequestedAt: row.close_requested_at, closeRequestNote: row.close_request_note, closeReviewedBy: row.close_reviewed_by_union_id, closeReviewedAt: row.close_reviewed_at, closeReviewNote: row.close_review_note, pauseStatus: row.pause_status ?? null, pause_status: row.pause_status ?? null })
    const state = {
      designSalesperson: row.design_salesperson === true,
      createMethod: row.create_method,
      orderType: row.order_type,
      voidStatus: row.void_status,
      voidConfirmedAt: row.void_confirmed_at,
      cadResult: row.cad_result,
      sampleResult: row.sample_result,
      remakeResult: row.remake_result,
      shipped: row.shipped,
      contractExportedAt: row.contract_exported_at,
      handlerUnionId: row.handler_union_id || (typeof payload.handlerId === 'string' ? payload.handlerId : null),
      salespersonUnionId: row.salesperson_union_id,
      orderQuantity: null,
      workflowStatus: row.workflow_status,
      closeStatus: row.close_status,
      pauseStatus: row.pause_status ?? null,
      laborStatus: row.labor_status ?? null,
      laborReviewSubmitted: row.labor_review_submitted === true,
      relatedQuoteAmbiguous: row.related_quote_ambiguous === true,
      contractPreviouslyIssued: row.contract_previously_issued,
      isLocalProduction: row.feishu_record_id == null,
      hasFollowerSku: Boolean(typeof payload.followerSku === 'string' && payload.followerSku.trim()),
      supplier: typeof payload.supplier === 'string' ? payload.supplier : null,
      quoterUnionId: typeof payload.quoterUnionId === 'string' ? payload.quoterUnionId : null,
      skipLaborConfirmation: !productionNeedsLaborConfirmation(payload),
      hasCadImages: productionHasAttachment(payload, 'cadImages', 'CAD图'),
      hasSampleImages: productionHasAttachment(payload, 'sampleImages', '样品实物图'),
      hasMoldImages: productionHasAttachment(payload, 'moldImages', '模具影像'),
      moldPhotosSubmittedAt: typeof payload.moldPhotosSubmittedAt === 'string' ? payload.moldPhotosSubmittedAt : null,
      moldConfirmedAt: typeof payload.moldConfirmedAt === 'string' ? payload.moldConfirmedAt : null,
      needsMold: productionPayloadBoolean(payload, 'needsMold') === true,
      needsCadConfirmation: productionNeedsCadConfirmation(payload),
      needsProductImages: productionPayloadBoolean(payload, 'needsProductImages') !== false,
      sampleReturnedAt: null as Date | string | null,
      samplePhotosSubmittedAt: typeof payload.samplePhotosSubmittedAt === 'string' ? payload.samplePhotosSubmittedAt : null,
      cadSubmittedAt: typeof payload.cadSubmittedAt === 'string' ? payload.cadSubmittedAt : null,
    }
    const extra = action === 'confirm_cad'
      ? input.cadResult
      : action === 'confirm_sample'
        ? input.sampleResult
        : action === 'confirm_remake'
          ? input.remakeResult
          : action === 'confirm_supplier'
            ? (input.needLaborConfirmation === false ? 'skip_labor' : 'confirm_labor')
            : action === 'return_to_step'
              ? input.returnToStatus
              : undefined
    if (action === 'request_close' && !roles.has('super_admin')) {
      const handlerId = row.handler_union_id || (payloadRecord(row.payload).handlerId as string | undefined)
      if (!hasProductionFollowerRole(roles) || handlerId !== session.unionId
        || !productionAssignmentSubmitted(row.workflow_status, row.salesperson_union_id, handlerId)) {
        throw Object.assign(new Error('production_order_action_forbidden'), { statusCode: 403 })
      }
    }
    if ((action === 'approve_close' || action === 'reject_close') && !roles.has('production_closer')) {
      throw Object.assign(new Error('production_order_action_forbidden'), { statusCode: 403 })
    }
    if ((action === 'approve_close' || action === 'reject_close') && input.closeReviewCard !== true) {
      throw Object.assign(new Error('production_order_close_review_feishu_required'), { statusCode: 403 })
    }
    if (action === 'submit_sample_photos' && state.needsProductImages !== false && input.isMobileRequest === false) {
      throw Object.assign(new Error('production_order_mobile_required'), { statusCode: 403 })
    }
    if (!productionActionAllowed(state, action)) throw Object.assign(new Error(action === 'withdraw_submission' ? 'production_order_withdrawal_not_allowed' : 'production_order_action_forbidden'), { statusCode: 409 })
    const restoringRemake = action === 'confirm_remake' && input.remakeResult === '恢复返工'
    if (action === 'confirm_remake' && restoringRemake !== productionCanRestoreRemake(state)) {
      throw Object.assign(new Error('production_order_action_forbidden'), { statusCode: 409 })
    }
    if (restoringRemake && !roles.has('super_admin')
      && (!hasProductionFollowerRole(roles) || state.handlerUnionId !== session.unionId)) {
      throw Object.assign(new Error('production_order_action_forbidden'), { statusCode: 403 })
    }
    if (action === 'return_to_step') assertProductionReturnTarget(row, input.returnToStatus)
    assertProductionVoidMode(state, action, input, typeof payload.handlerId === 'string' ? payload.handlerId : undefined)
    if (action === 'void' && productionCanDirectVoid(state)) {
      if ((row.workflow_status ?? '待指派跟单员') !== '待指派跟单员' && !input.reason?.trim()) {
        throw Object.assign(new Error('production_order_reason_required'), { statusCode: 400 })
      }
      const result = await archiveDirectlyVoidedProductionOrder(client, row, session, input.reason)
      await authorizeLocked()
      await client.query('COMMIT')
      return result
    }
    if (productionActionReasonRequired(action, extra) && !input.reason?.trim()) {
      throw Object.assign(new Error('production_order_reason_required'), { statusCode: 400 })
    }
    let currentConfirmationAttachments: PersistedConfirmationAttachment[] = []
    if (productionRequiresSupplierScreenshot(action)) {
      if (!input.confirmationFiles?.length) {
        throw Object.assign(new Error('production_order_supplier_screenshot_required'), { statusCode: 400 })
      }
      const businessDataDir = notificationConfig?.BUSINESS_DATA_DIR
      if (!businessDataDir) {
        throw Object.assign(new Error('production_order_storage_not_configured'), { statusCode: 500 })
      }
      const persisted = await persistConfirmationImages(client, businessDataDir, orderId, input.confirmationFiles)
      currentConfirmationAttachments = persisted.attachments
      writtenConfirmationPaths.push(...persisted.writtenPaths)
      const existingConfirmImages = Array.isArray(payload.supplierConfirmImages) ? payload.supplierConfirmImages : []
      payload.supplierConfirmImages = [...existingConfirmImages, ...currentConfirmationAttachments]
    }
    const patch: Record<string, unknown> = {}
    const column: Record<string, unknown> = {}
    let withdrawalRecipients: Array<string | null | undefined> = []
    const now = new Date()
    if (action === 'confirm_cad') {
      if (!input.cadResult || !isProductionCadResult(input.cadResult)) throw Object.assign(new Error('production_order_cad_result_invalid'), { statusCode: 400 })
      column.cad_result = input.cadResult
      column.cad_confirmed_at = now
      Object.assign(patch, productionUpdateFields({ cadResult: input.cadResult, cadConfirmedAt: now }))
    } else if (action === 'confirm_sample') {
      if (!input.sampleResult || !isProductionSampleResult(input.sampleResult)) throw Object.assign(new Error('production_order_sample_result_invalid'), { statusCode: 400 })
      if (input.sampleResult === '确认做大货' && row.order_type !== '样品') {
        throw Object.assign(new Error('production_order_bulk_conversion_sample_only'), { statusCode: 409 })
      }
      if (row.order_type === '大货' && !['入库发货', '退回重交影像'].includes(input.sampleResult)) {
        throw Object.assign(new Error('production_order_sample_result_invalid'), { statusCode: 400 })
      }
      if (input.sampleResult === '退回重交影像' && state.needsProductImages === false) {
        throw Object.assign(new Error('production_order_sample_result_invalid'), { statusCode: 400 })
      }
      if (input.sampleResult === '退回重交影像') {
        column.sample_result = null
        column.sample_confirmed_at = null
        clearProductionSampleMedia(payload, patch)
      } else {
        column.sample_result = input.sampleResult
        column.sample_confirmed_at = now
        Object.assign(patch, productionUpdateFields({ sampleResult: input.sampleResult }))
        if (input.sampleResult === '入库发货') {
          column.shipped = '已发货'
          Object.assign(patch, productionUpdateFields({ shipped: '已发货' }))
        }
        if (input.sampleResult === '确认做大货') {
          copiedOrderId = await createProductionBulkCopy(client, row, payload, session, input, now)
        }
        if (input.sampleResult === '重新做') clearProductionSampleMedia(payload, patch)
      }
    } else if (action === 'void') {
      column.pause_status = null
      await recordStateChangeRequest(client, {
        orderId,
        changeType: 'void',
        status: 'pending_confirm',
        workflowStatusBefore: row.workflow_status,
        actorUnionId: session.unionId,
        actorName: session.name,
        reason: input.reason,
        now,
      })
    } else if (action === 'request_pause') {
      Object.assign(column, {
        pause_status: '待确认暂停',
        pause_requested_by_union_id: session.unionId,
        pause_requested_at: now,
        pause_request_note: input.reason?.trim() || null,
        pause_confirmed_by_union_id: null,
        pause_confirmed_at: null,
        pause_confirm_note: null,
      })
      await recordStateChangeRequest(client, {
        orderId,
        changeType: 'pause',
        status: 'pending_confirm',
        workflowStatusBefore: row.workflow_status,
        actorUnionId: session.unionId,
        actorName: session.name,
        reason: input.reason,
        now,
      })
    } else if (action === 'confirm_pause') {
      Object.assign(column, {
        pause_status: '已暂停',
        pause_confirmed_by_union_id: session.unionId,
        pause_confirmed_at: now,
        pause_confirm_note: input.reason?.trim() || null,
      })
      await recordStateChangeConfirmation(client, {
        orderId,
        changeType: 'pause',
        workflowStatusBefore: row.workflow_status,
        actorUnionId: session.unionId,
        actorName: session.name,
        note: input.reason,
        attachments: currentConfirmationAttachments,
        now,
      })
    } else if (action === 'request_resume') {
      Object.assign(column, {
        pause_status: '待确认启用',
        pause_requested_by_union_id: session.unionId,
        pause_requested_at: now,
        pause_request_note: input.reason?.trim() || null,
        pause_confirmed_by_union_id: null,
        pause_confirmed_at: null,
        pause_confirm_note: null,
      })
      await recordStateChangeRequest(client, {
        orderId,
        changeType: 'resume',
        status: 'pending_confirm',
        workflowStatusBefore: row.workflow_status,
        actorUnionId: session.unionId,
        actorName: session.name,
        reason: input.reason,
        now,
      })
    } else if (action === 'confirm_resume') {
      Object.assign(column, {
        pause_status: null,
        pause_confirmed_by_union_id: session.unionId,
        pause_confirmed_at: now,
        pause_confirm_note: input.reason?.trim() || null,
      })
      await recordStateChangeConfirmation(client, {
        orderId,
        changeType: 'resume',
        workflowStatusBefore: row.workflow_status,
        actorUnionId: session.unionId,
        actorName: session.name,
        note: input.reason,
        attachments: currentConfirmationAttachments,
        now,
      })
    } else if (action === 'mark_shipped') {
      if (input.shipped !== undefined && input.shipped !== '已发货') throw Object.assign(new Error('production_order_shipped_invalid'), { statusCode: 400 })
      column.shipped = '已发货'
      Object.assign(patch, productionUpdateFields({ shipped: '已发货' }))
    } else if (action === 'confirm_order') {
      const assignment = await assignProductionHandler(client, row.id, payload, input, row.workflow_status !== '待指派跟单员', session.unionId)
      Object.assign(column, assignment.column)
      Object.assign(patch, assignment.patch)
    } else if (action === 'confirm_void') {
      column.void_status = '作废'
      column.void_confirmed_at = now
      column.pause_status = null
      Object.assign(patch, productionUpdateFields({ voidStatus: '作废' }))
      await recordStateChangeConfirmation(client, {
        orderId,
        changeType: 'void',
        workflowStatusBefore: row.workflow_status,
        actorUnionId: session.unionId,
        actorName: session.name,
        note: input.reason,
        attachments: currentConfirmationAttachments,
        now,
      })
    } else if (action === 'confirm_remake') {
      const remakeResult = restoringRemake ? '可以重新提供样品' : input.remakeResult
      if (!remakeResult || !isProductionRemakeResult(remakeResult)) throw Object.assign(new Error('production_order_sample_result_invalid'), { statusCode: 400 })
      column.remake_result = remakeResult
      if (remakeResult === '确认退货') {
        column.void_status = '作废'
        Object.assign(patch, productionUpdateFields({ voidStatus: '作废' }))
      } else {
        clearProductionSampleMedia(payload, patch)
        column.sample_result = null
        column.sample_confirmed_at = null
        column.sample_returned_at = null
        Object.assign(patch, productionUpdateFields({ sampleResult: null }))
        if (restoringRemake) {
          column.void_status = null
          Object.assign(patch, productionUpdateFields({ voidStatus: null }))
        }
      }
    } else if (action === 'submit_cad') {
      if (!productionHasAttachment(payload, 'cadImages', 'CAD图')) {
        throw Object.assign(new Error('production_order_cad_required'), { statusCode: 400 })
      }
      payload.cadSubmittedAt = now.toISOString()
    } else if (action === 'submit_sample_photos' || action === 'submit_mold_photos' || action === 'confirm_mold') {
      applyProductionMediaAction(payload, action, now, state.needsProductImages)
      if (action === 'submit_sample_photos' && state.needsProductImages === false && (row.order_type === '大货' || row.order_type === '样品')) {
        column.sample_result = '入库发货'
        column.sample_confirmed_at = now
        column.shipped = '已发货'
        Object.assign(patch, productionUpdateFields({ sampleResult: '入库发货', shipped: '已发货' }))
      }
    } else if (action === 'confirm_supplier') {
      Object.assign(patch, syncProductionDesignSources(payload, productionDesignSyncActive(payload, row.salesperson_union_id, state.handlerUnionId)))
      Object.assign(patch, syncProductionFinalCad(payload, productionFinalCadActive(row, payload)))
      Object.assign(patch, await confirmProductionSupplier(client, row, payload, input, session.unionId, productionFinalCadActive(row, payload)))
    } else if (action === 'withdraw_submission') {
      const withdrawal = await withdrawProductionSubmission(client, row, payload)
      Object.assign(patch, withdrawal.patch)
      withdrawalRecipients = withdrawal.recipientUnionIds
    } else if (action === 'return_to_step') {
      Object.assign(column, { workflow_status: '待指派跟单员', cad_result: null, cad_confirmed_at: null })
      Object.assign(patch, clearProductionCadForReassignment(payload))
    } else if (action === 'request_close') {
      const reviewers = await client.query(
        `SELECT 1
           FROM users u
           JOIN role_assignments ra ON ra.user_id = u.id AND ra.is_active = true
           JOIN roles r ON r.id = ra.role_id AND r.code = 'production_closer'
          WHERE u.is_active = true AND u.feishu_union_id IS NOT NULL AND u.feishu_union_id NOT LIKE 'ou_%'
          LIMIT 1`,
      )
      if (!reviewers.rowCount) throw Object.assign(new Error('production_close_reviewer_missing'), { statusCode: 409 })
      Object.assign(column, {
        close_status: '待审核',
        close_requested_by_union_id: session.unionId,
        close_requested_at: now,
        close_request_note: input.reason?.trim() || null,
        close_reviewed_by_union_id: null,
        close_reviewed_at: null,
        close_review_note: null,
      })
    } else if (action === 'approve_close') {
      Object.assign(column, {
        close_status: '已通过',
        close_reviewed_by_union_id: session.unionId,
        close_reviewed_at: now,
        close_review_note: input.reason?.trim() || null,
        workflow_status: '已结单',
      })
    } else if (action === 'reject_close') {
      Object.assign(column, {
        close_status: '已拒绝',
        close_reviewed_by_union_id: session.unionId,
        close_reviewed_at: now,
        close_review_note: input.reason?.trim() || null,
      })
    } else {
      throw Object.assign(new Error('production_order_action_invalid'), { statusCode: 400 })
    }
    const nextStatus = action === 'confirm_order' && row.workflow_status !== '待指派跟单员'
        ? row.workflow_status
        : productionNextStatus(action, extra, typeof column.order_type === 'string' ? column.order_type : row.order_type, productionHasAttachment(payload, 'cadImages', 'CAD图'), productionNeedsCadConfirmation(payload), productionPayloadBoolean(payload, 'needsProductImages') !== false)
    if (nextStatus) column.workflow_status = productionSameOwnerSupplierStep(nextStatus, row.salesperson_union_id, typeof column.handler_union_id === 'string' ? column.handler_union_id : state.handlerUnionId) ? '待确认供应商' : nextStatus
    Object.assign(patch, syncProductionDesignSources(payload, productionDesignSyncActive(payload, row.salesperson_union_id,
      'handler_union_id' in column ? column.handler_union_id as string | null : row.handler_union_id || payload.handlerId as string | undefined)))
    Object.assign(patch, syncProductionFinalCad(payload, productionFinalCadActive({ ...row, handler_union_id: 'handler_union_id' in column ? column.handler_union_id as string | null : row.handler_union_id }, payload)))
    const assignments: string[] = ['payload = $2', 'sync_status = CASE WHEN $3 THEN \'pending\' ELSE sync_status END']
    const values: unknown[] = [orderId, { ...payload }, Boolean(row.feishu_record_id && Object.keys(patch).length)]
    const add = (sql: string, value: unknown) => {
      values.push(value)
      assignments.push(`${sql} = $${values.length}`)
    }
    if ('cad_result' in column) add('cad_result', column.cad_result)
    if ('cad_confirmed_at' in column) add('cad_confirmed_at', column.cad_confirmed_at)
    if ('sample_result' in column) add('sample_result', column.sample_result)
    if ('sample_confirmed_at' in column) add('sample_confirmed_at', column.sample_confirmed_at)
    if ('shipped' in column) add('shipped', column.shipped)
    if ('void_status' in column) add('void_status', column.void_status)
    if ('order_type' in column) add('order_type', column.order_type)
    if ('handler_union_id' in column) add('handler_union_id', column.handler_union_id)
    if ('remake_result' in column) add('remake_result', column.remake_result)
    if ('sample_returned_at' in column) add('sample_returned_at', column.sample_returned_at)
    if ('void_confirmed_at' in column) add('void_confirmed_at', column.void_confirmed_at)
    if ('workflow_status' in column) add('workflow_status', column.workflow_status)
    if ('close_status' in column) add('close_status', column.close_status)
    if ('close_requested_by_union_id' in column) add('close_requested_by_union_id', column.close_requested_by_union_id)
    if ('close_requested_at' in column) add('close_requested_at', column.close_requested_at)
    if ('close_request_note' in column) add('close_request_note', column.close_request_note)
    if ('close_reviewed_by_union_id' in column) add('close_reviewed_by_union_id', column.close_reviewed_by_union_id)
    if ('close_reviewed_at' in column) add('close_reviewed_at', column.close_reviewed_at)
    if ('close_review_note' in column) add('close_review_note', column.close_review_note)
    if ('pause_status' in column) add('pause_status', column.pause_status)
    if ('pause_requested_by_union_id' in column) add('pause_requested_by_union_id', column.pause_requested_by_union_id)
    if ('pause_requested_at' in column) add('pause_requested_at', column.pause_requested_at)
    if ('pause_request_note' in column) add('pause_request_note', column.pause_request_note)
    if ('pause_confirmed_by_union_id' in column) add('pause_confirmed_by_union_id', column.pause_confirmed_by_union_id)
    if ('pause_confirmed_at' in column) add('pause_confirmed_at', column.pause_confirmed_at)
    if ('pause_confirm_note' in column) add('pause_confirm_note', column.pause_confirm_note)
    await client.query(`UPDATE production_orders SET ${assignments.join(', ')} WHERE id = $1`, values)
    const reason = input.reason?.trim() || null
    if (reason) {
      await client.query(
        `INSERT INTO production_order_comments (production_order_id, author_union_id, author_name, body, comment_type, approval_action)
         VALUES ($1, $2, $3, $4, 'general', $5)`,
        [orderId, session.unionId, session.name?.trim() || session.unionId, reason, productionCommentApprovalAction(action, extra)],
      )
    }
    const auditAction = restoringRemake ? 'production_order.confirm_remake:恢复返工' : 'production_order.' + action
    const audit = await client.query<{ id: string }>(
      `INSERT INTO audit_logs (actor_id, acting_as_role, action, entity_type, entity_id, before_value, after_value, source)
       VALUES ($1, $2, $3, 'production_order', $4, $5, $6, 'web') RETURNING id::text AS id`,
      [
        session.userId,
        session.actingAsRole ?? null,
        auditAction,
        orderId,
        historyBefore,
        { ...payload, ...column, reason, skipLaborConfirmation: !productionNeedsLaborConfirmation(payload),
          ...(currentConfirmationAttachments.length ? { supplierConfirmImages: currentConfirmationAttachments } : {}),
          ...(action === 'confirm_sample' && input.sampleResult === '退回重交影像' ? { sampleResult: input.sampleResult } : {}) },
      ],
    )
    await enqueueProductionUpdate(client, orderId, row.feishu_record_id, patch)
    if (action === 'withdraw_submission' && notificationConfig) {
      try {
        if (!audit.rows[0]?.id) throw new Error('withdrawal_audit_missing')
        await enqueueProductionWithdrawalNotifications(client, notificationConfig, {
          orderId, eventId: audit.rows[0].id, actorUnionId: session.unionId, recipientUnionIds: withdrawalRecipients, reason: reason ?? '',
        })
      } catch (cause) {
        throw Object.assign(new Error('production_order_notification_failed', { cause }), { statusCode: 503 })
      }
    }
    await authorizeLocked()
    await client.query('COMMIT')
    return { id: orderId, deleted: false, auditId: audit.rows[0]?.id ?? null, ...column, ...(copiedOrderId ? { copiedOrderId } : {}) }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    await Promise.all(writtenConfirmationPaths.map((filePath) => fs.unlink(filePath).catch(() => undefined)))
    throw error
  } finally {
    client.release()
  }
}
