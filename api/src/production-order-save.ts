import { hasProductionFollowerRole } from '../../shared/production-following.js'
import { productionNeedsCadConfirmation } from '../../shared/production-entry.js'
import { productionActorOwnsBothFields, productionFollowerCanEditDetailField, productionMabangNumberEditable, productionSameOwnerSupplierStep } from '../../shared/production-field-editing.js'
import { productionIsComplete, productionIsVoid } from '../../shared/production-order-workflow.js'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { getSessionUser } from './feishu-auth.js'
import { canAccessTestRecord } from './test-record-scope.js'
import { enqueueProductionUpdate } from './production-order-actions.js'
import {
  getProductionWorkspaceRoles,
  hasProductionWorkspaceAccess,
  productionAssignmentSubmitted,
  productionSeesAll,
} from './production-order-access.js'
import { productionUpdateFields } from './production-order-fields.js'
import { hasProductionOwnerRole } from '../../shared/production-entry.js'
import { hasPolicyAction } from './permission-policies.js'
import { getProductionSameOwnerPolicy, productionRecordAccess, productionPolicyReader } from './production-same-owner-access.js'
import { assertProductionAttachmentsEditable, assertProductionFieldsEditable, productionDetailFieldPermissions } from './production-order-detail.js'
import { assignmentDetailsSchema, type AssignmentDetailsInput } from '../../shared/production-assignment-details.js'
import { buildAssignmentDetailsPatch } from './production-assignment-details.js'
import { cleanProductionWorkspaceUploads, isProductionWorkflowMedia, persistProductionWorkspaceUpload, PRODUCTION_ATTACHMENT_SLOTS, readProductionWorkspaceUploads, type ProductionWorkspaceUpload } from './production-workspace-uploads.js'
import { diffProductionContractChanges, enqueueProductionContractChangeNotifications } from './contract-change-list.js'
import { syncProductionContractChangesToLinkedChain } from './production-contract-sync.js'

import { existingAssignmentAttachments, mergeProductionWorkspaceAttachments } from './production-workspace-attachments.js'
import { assertProductionSyncTargetsReadonly, productionDesignSyncActive, syncProductionDesignSources } from './production-design-sync.js'
import { assertProductionFinalCadReadonly, productionFinalCadActive, productionFinalFromCadSql, syncProductionFinalCad } from './production-final-cad.js'
import {
  attachmentMutationShape, validateAttachmentMutation, planAttachmentMutation, mirrorExplicitAttachmentFields,
  attachmentIntentFingerprint, attachmentMutationReplayed, type AttachmentMutationInput, type AttachmentMutationReceipt,
} from './production-attachment-mutations.js'

const MAX_ORDER_IMAGE_COUNT = 10
const ATTACHMENT_SLOTS = PRODUCTION_ATTACHMENT_SLOTS
const LIST_ATTACHMENT_REMOVAL_SLOTS = ['cadImages', 'productImages', 'customerLogos', 'dxfFiles', 'finalConfirmationImages'] as const
const isSalesOnlyAttachment = (slot: string) => ['customerLogos', 'dxfFiles'].includes(slot)
const isSharedProductImage = (slot: string) => slot === 'productImages'
const hasFollowerContractDetailInputs = (input: AssignmentDetailsInput) =>
  (Object.keys(input) as Array<keyof AssignmentDetailsInput>).some((key) => input[key] !== undefined && productionFollowerCanEditDetailField(key))
const hasSalesOnlyDetailInputs = (input: AssignmentDetailsInput & { sku?: string; productionRequirements?: string }) =>
  input.sku !== undefined || input.productionRequirements !== undefined || input.expectedQuantity !== undefined || input.quoteDetails !== undefined
const attachmentRemovalSchema = z.object({ slot: z.enum(LIST_ATTACHMENT_REMOVAL_SLOTS), fileToken: z.string().trim().min(1).max(500) })
const payloadSchema = assignmentDetailsSchema.extend({
  ...attachmentMutationShape,
  sku: z.string().trim().max(200).optional(),
  productionRequirements: z.string().trim().max(8_000).optional(),
  followerSku: z.string().trim().max(200).optional(),
  followerRequirements: z.string().trim().max(8_000).optional(),
  removeAttachments: z.array(attachmentRemovalSchema).max(60).optional(),
})

type Actor = { userId: string | null; unionId: string; name?: string; actingAsRole?: string | null }
type Slot = (typeof ATTACHMENT_SLOTS)[number]
type UploadedFile = ProductionWorkspaceUpload
type AttachmentRemoval = z.infer<typeof attachmentRemovalSchema>

export { mergeProductionWorkspaceAttachments, removeProductionWorkspaceAttachments } from './production-workspace-attachments.js'

function payloadRecord(value: unknown) {
  return value && typeof value === 'object' && !Array.isArray(value) ? { ...value as Record<string, unknown> } : {}
}

function imageCount(value: unknown) {
  return Array.isArray(value) ? value.length : 0
}


function statusCode(error: unknown) {
  return (error as { statusCode?: number }).statusCode ?? 500
}

export function productionSavePatchFields(input: {
  canSales: boolean
  canFollow: boolean
  sku?: string
  productionRequirements?: string
  followerSku?: string
  followerRequirements?: string
}) {
  const payload: Record<string, unknown> = {}
  const fields: Record<string, unknown> = {}
  if (input.canSales) {
    if (input.sku !== undefined) {
      payload.sku = input.sku
      Object.assign(fields, productionUpdateFields({ sku: input.sku }))
    }
    if (input.productionRequirements !== undefined) {
      payload.productionRequirements = input.productionRequirements
      Object.assign(fields, productionUpdateFields({ productionRequirements: input.productionRequirements }))
    }
  }
  if (input.canFollow) {
    if (input.followerSku !== undefined) {
      payload.followerSku = input.followerSku
      Object.assign(fields, productionUpdateFields({ followerSku: input.followerSku }))
    }
    if (input.followerRequirements !== undefined) {
      payload.followerRequirements = input.followerRequirements
      Object.assign(fields, productionUpdateFields({ followerRequirements: input.followerRequirements }))
    }
  }
  return { payload, fields }
}

export async function registerProductionOrderSaveRoute(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.patch<{ Params: { orderId: string } }>('/api/production-workspace/:orderId', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const roles = await getProductionWorkspaceRoles(pool, session)
    if (!hasProductionWorkspaceAccess(roles)) return reply.code(403).send({ error: 'production_workspace_forbidden' })
    const [canSales, canFollow] = await Promise.all([
      hasPolicyAction(pool, session, 'production', 'production.order.edit_sales'),
      hasPolicyAction(pool, session, 'production', 'production.order.edit_follower'),
    ])
    const policyKeys = new Set([
      ...(canSales ? ['production.order.edit_sales'] : []),
      ...(canFollow ? ['production.order.edit_follower'] : []),
    ])
    const sameOwnerPolicy = await getProductionSameOwnerPolicy(pool, session, roles, policyKeys)
    const potentialSales = canSales || sameOwnerPolicy?.role === 'sales'
    const potentialFollow = canFollow || sameOwnerPolicy?.role === 'order_follower'
    try {
      let rawInput: unknown = request.body ?? {}
      let uploadedFiles: UploadedFile[] = []
      if (request.isMultipart()) {
        try {
          ;({ rawInput, uploadedFiles } = await readProductionWorkspaceUploads(request, potentialSales, potentialFollow))
        } catch (error) {
          const failure = error as { statusCode?: number; code?: string; message?: string }
          const malformed = failure.code?.startsWith('FST_') || failure.code === 'ERR_STREAM_PREMATURE_CLOSE' || /multipart|premature close|terminated early/i.test(failure.message ?? '')
          const status = failure.statusCode ?? (malformed ? 400 : 500)
          if (status >= 500) request.log.error({ err: error }, 'Production order upload failed')
          return reply.code(status).send({ error: failure.statusCode ? failure.message : status === 400 ? 'production_order_input_invalid' : 'production_order_save_failed' })
        }
      }
      const parsed = payloadSchema.safeParse(rawInput)
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message.startsWith('production_order_') ? parsed.error.issues[0].message : 'production_order_input_invalid' })
      try { validateAttachmentMutation(parsed.data, uploadedFiles, parsed.data.removeAttachments ?? []) } catch {
        return reply.code(400).send({ error: 'production_order_attachment_intent_invalid' })
      }
      if (!Object.keys(parsed.data).length && uploadedFiles.length === 0) return reply.code(400).send({ error: 'production_order_fields_required' })
      if (!potentialSales && hasSalesOnlyDetailInputs(parsed.data)) {
        return reply.code(403).send({ error: 'production_order_save_forbidden' })
      }
      if (!potentialSales && !potentialFollow && hasFollowerContractDetailInputs(parsed.data)) {
        return reply.code(403).send({ error: 'production_order_save_forbidden' })
      }
      if (!potentialFollow && (parsed.data.followerSku !== undefined || parsed.data.followerRequirements !== undefined || uploadedFiles.some((file) => !isSalesOnlyAttachment(file.slot) && !isSharedProductImage(file.slot)))) {
        return reply.code(403).send({ error: 'production_order_save_forbidden' })
      }
      if (!potentialFollow && parsed.data.removeAttachments?.some((item) => !isSalesOnlyAttachment(item.slot) && !isSharedProductImage(item.slot))) {
        return reply.code(403).send({ error: 'production_order_save_forbidden' })
      }
      if (!potentialSales && uploadedFiles.some((file) => isSalesOnlyAttachment(file.slot))) {
        return reply.code(403).send({ error: 'production_order_save_forbidden' })
      }
      if (!potentialSales && parsed.data.removeAttachments?.some((item) => isSalesOnlyAttachment(item.slot))) {
        return reply.code(403).send({ error: 'production_order_save_forbidden' })
      }
      if (!potentialSales && !potentialFollow && (uploadedFiles.some((file) => isSharedProductImage(file.slot)) || parsed.data.removeAttachments?.some((item) => isSharedProductImage(item.slot)))) {
        return reply.code(403).send({ error: 'production_order_save_forbidden' })
      }
      try {
        const mutation = parsed.data.attachmentMutationId ? {
          unionId: session.unionId, fingerprint: await attachmentIntentFingerprint(parsed.data, uploadedFiles),
        } : undefined
        await saveProductionWorkspaceRecord(pool, config, request.params.orderId, session, roles, {
          canSales,
          canFollow,
          ...parsed.data,
          uploadedFiles,
          ...(mutation ? { mutation } : {}),
        })
        return { ok: true }
      } catch (error) {
        request.log.warn({ phase: 'save_attachments', statusCode: statusCode(error), err: error,
          uploadedCount: uploadedFiles.length, removalCount: parsed.data.removeAttachments?.length ?? 0 }, 'Production order save rejected')
        if (statusCode(error) >= 500) request.log.error({ err: error }, 'Production order field save failed')
        return reply.code(statusCode(error)).send({ error: error instanceof Error ? error.message : 'production_order_save_failed' })
      }
    } finally {
      await cleanProductionWorkspaceUploads(request)
    }
  })
}

async function saveProductionWorkspaceRecord(
  pool: Pool,
  config: AppConfig,
  orderId: string,
  session: Actor,
  roles: Set<string>,
  input: AssignmentDetailsInput & AttachmentMutationInput & {
    canSales: boolean
    canFollow: boolean
    sku?: string
    productionRequirements?: string
    followerSku?: string
    followerRequirements?: string
    removeAttachments?: AttachmentRemoval[]
    uploadedFiles: UploadedFile[]
    mutation?: AttachmentMutationReceipt
  },
) {
  const client = await pool.connect()
  const writtenPaths: string[] = []
  let commitStarted = false
  try {
    await client.query('BEGIN')
    // Serialize the same globally unique operation even when reused on another
    // order, so audit primary-key collisions cannot turn into duplicate writes.
    if (input.attachmentMutationId) await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`production-attachment:${input.attachmentMutationId}`])
    const locked = await client.query<{
      id: string
      feishu_record_id: string | null
      create_method: string
      order_type: string | null
      cad_result: string | null
      sample_result: string | null
      shipped: string | null
      void_status: string | null
      remake_result: string | null
      handler_union_id: string | null
      salesperson_union_id: string | null
      workflow_status: string | null
      payload: unknown
      sku: string | null
      created_at: string | Date
      final_confirmation_from_cad?: boolean
    }>(
      `SELECT po.id, po.feishu_record_id, po.create_method, po.order_type, po.cad_result, po.sample_result, po.shipped, po.void_status, po.remake_result, po.handler_union_id, po.salesperson_union_id, po.workflow_status, po.payload, po.sku, po.created_at, ${productionFinalFromCadSql()} AS final_confirmation_from_cad
         FROM production_orders po
        WHERE po.id = $1 AND po.deleted_at IS NULL AND po.create_method <> 'excel'
          AND (NOT $2::boolean OR po.payload->>'origin' = 'test')
        FOR UPDATE OF po`,
      [orderId, config.PRODUCTION_WORKSPACE_TEST_ONLY],
    )
    const row = locked.rows[0]
    if (!row || !canAccessTestRecord(row, session.unionId)) throw Object.assign(new Error('production_order_not_found'), { statusCode: 404 })
    {
      // The policy readers use only query(); bind them to this transaction
      // rather than borrowing another pool connection while holding the row.
      const policyReader = { query: client.query.bind(client) } as Pool
      roles = await getProductionWorkspaceRoles(policyReader, session)
      if (!hasProductionWorkspaceAccess(roles)) throw Object.assign(new Error('production_workspace_forbidden'), { statusCode: 403 })
      input.canSales = await hasPolicyAction(policyReader, session, 'production', 'production.order.edit_sales')
      input.canFollow = await hasPolicyAction(policyReader, session, 'production', 'production.order.edit_follower')
    }
    const currentKeys = new Set([
      ...(input.canSales ? ['production.order.edit_sales'] : []),
      ...(input.canFollow ? ['production.order.edit_follower'] : []),
    ])
    const handler = row.handler_union_id || payloadRecord(row.payload).handlerId as string | undefined
    const sourceSync = productionDesignSyncActive(payloadRecord(row.payload), row.salesperson_union_id, handler)
    assertProductionSyncTargetsReadonly(sourceSync, input)
    const finalFromCad = productionFinalCadActive(row, payloadRecord(row.payload))
    assertProductionFinalCadReadonly(finalFromCad, input)
    const sameOwnerPolicy = await getProductionSameOwnerPolicy(productionPolicyReader(client.query.bind(client)), session, roles, currentKeys)
    const access = productionRecordAccess(roles, currentKeys, session.unionId, row.salesperson_union_id, handler, sameOwnerPolicy)
    roles = access.roles
    const workspaceEditor = roles.has('workspace_editor')
    input.canSales = access.actionKeys.has('production.order.edit_sales')
    input.canFollow = access.actionKeys.has('production.order.edit_follower')
    if (!productionSeesAll(roles)) {
      const payload = payloadRecord(row.payload)
      const handlerId = row.handler_union_id || (typeof payload.handlerId === 'string' ? payload.handlerId : '')
      const isSales = hasProductionOwnerRole(roles) && row.salesperson_union_id === session.unionId
      const isFollower = hasProductionFollowerRole(roles) && handlerId === session.unionId && productionAssignmentSubmitted(row.workflow_status, row.salesperson_union_id, handlerId)
      if (!isSales && !isFollower) throw Object.assign(new Error('production_order_not_found'), { statusCode: 404 })
    }
    const mabangOnly = input.mabangOrder !== undefined && input.uploadedFiles.length === 0
      && Object.keys(input).every((key) => ['canSales', 'canFollow', 'mabangOrder', 'uploadedFiles'].includes(key))
    const payload = payloadRecord(row.payload)
    const isSalesOwner = hasProductionOwnerRole(roles) && row.salesperson_union_id === session.unionId
    const handlerId = row.handler_union_id || (typeof payload.handlerId === 'string' ? payload.handlerId : '')
    const isAssignedFollower = hasProductionFollowerRole(roles) && handlerId === session.unionId && productionAssignmentSubmitted(row.workflow_status, row.salesperson_union_id, handlerId)
    const sameOwnerFollower = productionActorOwnsBothFields(row.salesperson_union_id, handlerId, session.unionId)
    const workflowStatus = productionSameOwnerSupplierStep(row.workflow_status, row.salesperson_union_id, handlerId) ? '待确认供应商'
      : row.create_method !== 'sample_to_bulk' && row.workflow_status === '待确认供应商' && productionNeedsCadConfirmation(payload) && !row.cad_result?.trim()
      ? '待提交CAD'
      : row.workflow_status
    const attachmentSlots = [
      ...input.uploadedFiles.map(file => file.slot), ...(input.removeAttachments ?? []).map(item => item.slot),
      ...Object.keys(input.attachmentModes ?? {}) as Slot[],
    ]
    if (input.attachmentMutationId && input.mutation
      && await attachmentMutationReplayed(client, input.attachmentMutationId, row.id, session, input.mutation)) {
      // Acknowledge an already committed operation even if its stage has since
      // advanced. Current ownership and field policy still apply; no writes or
      // restoration of the old result occur.
      for (const slot of attachmentSlots) {
        const salesAllowed = input.canSales && (workspaceEditor || roles.has('super_admin') || isSalesOwner)
        const followerAllowed = input.canFollow && (workspaceEditor || roles.has('super_admin') || isAssignedFollower)
        const allowed = isSharedProductImage(slot)
          ? (salesAllowed || followerAllowed)
          : isSalesOnlyAttachment(slot)
            ? salesAllowed
            : followerAllowed
        if (!allowed) throw Object.assign(new Error('production_order_attachment_locked'), { statusCode: 409 })
      }
      await client.query('COMMIT')
      return
    }
    const voided = productionIsVoid({ voidStatus: row.void_status, remakeResult: row.remake_result, workflowStatus: row.workflow_status })
    const complete = productionIsComplete({
      createMethod: row.create_method,
      orderType: row.order_type,
      voidStatus: row.void_status,
      cadResult: row.cad_result,
      sampleResult: row.sample_result ?? null,
      remakeResult: row.remake_result,
      shipped: row.shipped ?? null,
      contractExportedAt: null,
      handlerUnionId: handlerId || null,
      hasFollowerSku: Boolean(typeof payload.followerSku === 'string' && payload.followerSku.trim()),
      orderQuantity: null,
      workflowStatus: row.workflow_status,
    })
    if (!workspaceEditor && !mabangOnly && !sameOwnerFollower && (voided || row.void_status === '作废' || row.remake_result === '确认退货')) {
      throw Object.assign(new Error('production_order_action_forbidden'), { statusCode: 409 })
    }
    const fieldPermissions = productionDetailFieldPermissions({
      salesPolicy: input.canSales,
      followerPolicy: input.canFollow,
      isSuperAdmin: roles.has('super_admin'),
      isSalesOwner,
      isAssignedFollower,
      sameOwnerFollower,
      workspaceEditor,
      voided,
      complete,
      workflowStatus,
    })
    if (input.mabangOrder !== undefined && !productionMabangNumberEditable({ salesPolicy: input.canSales, isSuperAdmin: roles.has('super_admin') || workspaceEditor, isSalesOwner, followerContractEdit: fieldPermissions.canEditFollowerContractFields })) {
      throw Object.assign(new Error('production_order_sales_fields_locked'), { statusCode: 409 })
    }
    const hasSalesFields = hasSalesOnlyDetailInputs(input)
    const hasFollowerFields = input.followerSku !== undefined || input.followerRequirements !== undefined
    const hasFollowerContractFields = hasFollowerContractDetailInputs({ ...input, mabangOrder: undefined })
    assertProductionFieldsEditable(fieldPermissions, hasSalesFields, hasFollowerFields, hasFollowerContractFields)
    assertProductionAttachmentsEditable({
      salesPolicy: input.canSales,
      followerPolicy: input.canFollow,
      isSuperAdmin: roles.has('super_admin'),
      isSalesOwner,
      isAssignedFollower,
      sameOwnerFollower,
      workspaceEditor,
      voided,
      complete,
      workflowStatus,
    }, attachmentSlots)
    const removed = planAttachmentMutation(payload, input, input.removeAttachments ?? [])
    for (const slot of ATTACHMENT_SLOTS) {
      if (isProductionWorkflowMedia(slot)) continue
      const incoming = input.uploadedFiles.filter((file) => file.slot === slot).length
      const existing = slot === 'productImages' || slot === 'customerLogos' || slot === 'dxfFiles' ? existingAssignmentAttachments(removed.payload, slot).length : imageCount(removed.payload[slot])
      const total = slot === 'cadImages' && incoming > 0 && input.attachmentModes?.cadImages !== 'append' ? incoming : existing + incoming
      if (total > MAX_ORDER_IMAGE_COUNT) {
        throw Object.assign(new Error('too_many_production_order_attachments'), { statusCode: 413 })
      }
    }
    const allowAssignmentPatch = fieldPermissions.canEditSalesFields || fieldPermissions.canEditFollowerContractFields || input.mabangOrder !== undefined
    const businessPatch = allowAssignmentPatch ? await buildAssignmentDetailsPatch(input, payload, new Date(row.created_at), client) : { payload: {}, fields: {} }
    const uploadedMeta: Record<Slot, Array<Record<string, unknown>>> = { cadImages: [], sampleImages: [], moldImages: [], productImages: [], customerLogos: [], dxfFiles: [], finalConfirmationImages: [] }
    for (const file of input.uploadedFiles) {
      const assetId = crypto.randomUUID()
      const safeName = file.filename.replace(/[^\w.-]+/g, '_') || 'attachment.bin'
      const storagePath = path.posix.join('production-order-assets', orderId, `${assetId}-${safeName}`)
      const absolutePath = path.resolve(config.BUSINESS_DATA_DIR, storagePath)
      await fs.mkdir(path.dirname(absolutePath), { recursive: true })
      writtenPaths.push(absolutePath)
      const stored = await persistProductionWorkspaceUpload(file, absolutePath)
      await client.query(
        `INSERT INTO file_assets (id, storage_path, original_name, content_type, byte_size, sha256, access_scope)
         VALUES ($1, $2, $3, $4, $5, $6, 'production_order')`,
        [assetId, storagePath, file.filename, file.mimetype, stored.byteLength, stored.sha256],
      )
      uploadedMeta[file.slot].push({ asset_id: assetId, name: file.filename, content_type: file.mimetype })
    }
    const patch = productionSavePatchFields(input)
    Object.assign(removed.payload, patch.payload, businessPatch.payload)
    if (input.mabangOrder !== undefined) removed.payload.fields = { ...payloadRecord(removed.payload.fields), 马帮订单: input.mabangOrder }
    const nextPayload = mergeProductionWorkspaceAttachments(removed.payload, uploadedMeta, input.attachmentModes)
    mirrorExplicitAttachmentFields(nextPayload, input.attachmentModes)
    const nextPayloadRecord = payloadRecord(nextPayload)
    const beadCompleted = row.order_type === '串珠款'
      && row.workflow_status !== '已结单'
      && typeof nextPayloadRecord.followerSku === 'string'
      && nextPayloadRecord.followerSku.trim().length > 0
    const feishuFields = { ...patch.fields, ...businessPatch.fields }
    Object.assign(feishuFields, syncProductionDesignSources(nextPayload, sourceSync, row.sku))
    Object.assign(feishuFields, syncProductionFinalCad(nextPayload, finalFromCad))
    if (uploadedMeta.cadImages.length || removed.removedBySlot.cadImages?.length || input.attachmentModes?.cadImages) feishuFields.CAD图 = nextPayload.cadImages
    if (uploadedMeta.sampleImages.length) feishuFields.样品实物图 = nextPayload.sampleImages
    if (uploadedMeta.productImages.length || removed.removedBySlot.productImages?.length || input.attachmentModes?.productImages) feishuFields.产品图片 = nextPayload.productImages
    if (uploadedMeta.customerLogos.length || removed.removedBySlot.customerLogos?.length || input.attachmentModes?.customerLogos) feishuFields.客户logo = nextPayload.customerLogos
    if (uploadedMeta.dxfFiles.length || removed.removedBySlot.dxfFiles?.length) feishuFields.镭射DXF文件 = nextPayload.dxfFiles
    const assignments = ['payload = $2', 'sync_status = CASE WHEN $3 THEN \'pending\' ELSE sync_status END', 'updated_at = now()']
    const values: unknown[] = [orderId, nextPayload, Boolean(row.feishu_record_id && Object.keys(feishuFields).length)]
    if (input.canSales && input.sku !== undefined) {
      values.push(input.sku)
      assignments.push(`sku = $${values.length}`)
    }
    if (beadCompleted) {
      values.push('已完成')
      assignments.push(`workflow_status = $${values.length}`)
    }
    const changeList = diffProductionContractChanges(
      { orderType: row.order_type, payload: removed.beforePayload },
      { orderType: row.order_type, payload: nextPayload },
    )
    const auditId = input.attachmentMutationId ?? crypto.randomUUID()
    await client.query(`UPDATE production_orders SET ${assignments.join(', ')} WHERE id = $1`, values)
    await client.query(
      `INSERT INTO audit_logs (actor_id, acting_as_role, action, entity_type, entity_id, before_value, after_value, source, id)
       VALUES ($1, $2, 'production_order.fields.save', 'production_order', $3, $4, $5, 'web', $6::uuid)`,
      [session.userId, session.actingAsRole ?? null, orderId, { ...removed.beforePayload, sku: row.sku },
        { ...nextPayload, sku: input.sku ?? row.sku, ...(beadCompleted ? { workflowStatus: '已完成' } : {}), ...(input.mutation ? { _attachmentMutation: input.mutation } : {}), ...(changeList.length ? { _changeList: changeList } : {}) },
        auditId],
    )
    await enqueueProductionUpdate(client, orderId, row.feishu_record_id, feishuFields)
    if (changeList.length > 0 && (workflowStatus !== '待指派跟单员' || Boolean(row.feishu_record_id))) {
      const linkedSync = await syncProductionContractChangesToLinkedChain(client, config, {
        orderId,
        feishuRecordId: row.feishu_record_id,
        orderType: row.order_type,
        beforePayload: removed.beforePayload,
        afterPayload: nextPayload,
        changes: changeList,
      })
      if (workflowStatus !== '待指派跟单员' || Boolean(linkedSync.linkedQuoteId)) {
        await enqueueProductionContractChangeNotifications(client, config, {
          orderId,
          changes: changeList,
          operatorUnionId: session.unionId,
          operatorName: session.name,
          eventKey: auditId,
          salespersonUnionId: row.salesperson_union_id,
          followerUnionId: handlerId || null,
          quoterUnionId: linkedSync.quoterUnionId,
          beforePurchaserUnionId: linkedSync.beforePurchaserUnionId,
          afterPurchaserUnionId: linkedSync.afterPurchaserUnionId,
          beforeSupplierName: linkedSync.beforeSupplierName,
          afterSupplierName: linkedSync.afterSupplierName,
          beforeContractStatus: linkedSync.beforeContractStatus,
          afterContractStatus: linkedSync.afterContractStatus,
        })
      }
    }
    commitStarted = true
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    // A transport error during COMMIT has an unknown outcome. Keep staged
    // files, since a committed payload may already reference them; the same
    // mutation id resolves the outcome safely on retry.
    if (!commitStarted) await Promise.all(writtenPaths.map((filePath) => fs.unlink(filePath).catch(() => undefined)))
    throw error
  } finally {
    client.release()
  }
}
