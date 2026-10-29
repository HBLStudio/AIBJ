import { productionNeedsCadConfirmation } from '../../shared/production-entry.js'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { getSessionUser } from './feishu-auth.js'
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
import { assertProductionAttachmentsEditable, assertProductionFieldsEditable, productionDetailFieldPermissions } from './production-order-detail.js'
import { assignmentDetailsSchema, hasAssignmentDetails, type AssignmentDetailsInput } from '../../shared/production-assignment-details.js'
import { buildAssignmentDetailsPatch } from './production-assignment-details.js'

const MAX_ORDER_ATTACHMENT_TOTAL_BYTES = 16 * 1024 * 1024
const MAX_ORDER_IMAGE_COUNT = 10
const ATTACHMENT_SLOTS = ['cadImages', 'sampleImages', 'moldImages', 'productImages', 'customerLogos', 'dxfFiles', 'finalConfirmationImages'] as const
const LIST_ATTACHMENT_REMOVAL_SLOTS = ['cadImages', 'productImages', 'customerLogos', 'dxfFiles', 'finalConfirmationImages'] as const
const isSalesAttachment = (slot: string) => ['moldImages', 'productImages', 'customerLogos', 'dxfFiles'].includes(slot)
const attachmentRemovalSchema = z.object({ slot: z.enum(LIST_ATTACHMENT_REMOVAL_SLOTS), fileToken: z.string().trim().min(1).max(500) })
const payloadSchema = assignmentDetailsSchema.extend({
  sku: z.string().trim().max(200).optional(),
  productionRequirements: z.string().trim().max(8_000).optional(),
  followerSku: z.string().trim().max(200).optional(),
  followerRequirements: z.string().trim().max(8_000).optional(),
  removeAttachments: z.array(attachmentRemovalSchema).max(60).optional(),
})

type Actor = { userId: string | null; unionId: string; actingAsRole?: string | null }
type Slot = (typeof ATTACHMENT_SLOTS)[number]
type UploadedFile = { slot: Slot; filename: string; mimetype: string; buffer: Buffer }
type AttachmentRemoval = z.infer<typeof attachmentRemovalSchema>

function payloadRecord(value: unknown) {
  return value && typeof value === 'object' && !Array.isArray(value) ? { ...value as Record<string, unknown> } : {}
}

function imageCount(value: unknown) {
  return Array.isArray(value) ? value.length : 0
}

export function mergeProductionWorkspaceAttachments(
  payload: Record<string, unknown>,
  uploadedMeta: Partial<Record<Slot, Array<Record<string, unknown>>>>,
) {
  const existingCadImages = Array.isArray(payload.cadImages) ? payload.cadImages : []
  const existingSampleImages = Array.isArray(payload.sampleImages) ? payload.sampleImages : []
  const existingMoldImages = Array.isArray(payload.moldImages) ? payload.moldImages : []
  return {
    ...payload,
    ...(uploadedMeta.productImages?.length ? { productImages: [...existingAssignmentAttachments(payload, 'productImages'), ...uploadedMeta.productImages] } : {}),
    // A CAD rework is a new version. Once new CAD is uploaded, the current
    // workspace and the Feishu field must point only to that version.
    cadImages: uploadedMeta.cadImages?.length ? uploadedMeta.cadImages : existingCadImages,
    sampleImages: [...existingSampleImages, ...(uploadedMeta.sampleImages ?? [])],
    moldImages: [...existingMoldImages, ...(uploadedMeta.moldImages ?? [])],
    finalConfirmationImages: [...(Array.isArray(payload.finalConfirmationImages) ? payload.finalConfirmationImages : []), ...(uploadedMeta.finalConfirmationImages ?? [])],
    customerLogos: [...existingAssignmentAttachments(payload, 'customerLogos'), ...(uploadedMeta.customerLogos ?? [])],
    dxfFiles: [...existingAssignmentAttachments(payload, 'dxfFiles'), ...(uploadedMeta.dxfFiles ?? [])],
  }
}

function existingAssignmentAttachments(payload: Record<string, unknown>, slot: 'productImages' | 'customerLogos' | 'dxfFiles'): unknown[] {
  const local = payload[slot]
  const fields = payloadRecord(payload.fields)
  const remote = slot === 'productImages' ? fields.产品图片 ?? fields.产品图 : fields[slot === 'customerLogos' ? '客户logo' : '镭射DXF文件']
  return Array.isArray(local) && local.length ? local : Array.isArray(remote) ? remote : []
}

function attachmentReferenceToken(value: unknown): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const row = value as Record<string, unknown>
  for (const candidate of [row.asset_id, row.file_token, row.fileToken, row.attachmentToken, row.id]) {
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim()
  }
  return null
}

export function removeProductionWorkspaceAttachments(payload: Record<string, unknown>, removals: AttachmentRemoval[]) {
  const next = { ...payload }
  const fields = payloadRecord(payload.fields)
  const removedBySlot: Partial<Record<Slot, unknown[]>> = {}
  const grouped = new Map<Slot, Set<string>>()
  for (const { slot, fileToken } of removals) {
    const tokens = grouped.get(slot) ?? new Set<string>()
    tokens.add(fileToken)
    grouped.set(slot, tokens)
  }
  for (const [slot, tokens] of grouped) {
    const current = slot === 'productImages' || slot === 'customerLogos' || slot === 'dxfFiles'
      ? existingAssignmentAttachments(payload, slot)
      : slot === 'cadImages' && (!Array.isArray(payload.cadImages) || !payload.cadImages.length) && Array.isArray(fields.CAD图) ? fields.CAD图
      : Array.isArray(payload[slot]) ? payload[slot] as unknown[] : []
    const removed = current.filter((item) => { const token = attachmentReferenceToken(item); return token !== null && tokens.has(token) })
    if (removed.length !== tokens.size) throw Object.assign(new Error('production_order_attachment_missing'), { statusCode: 409 })
    const remaining = current.filter((item) => { const token = attachmentReferenceToken(item); return token === null || !tokens.has(token) })
    next[slot] = remaining
    removedBySlot[slot] = removed
    const fieldNames: Partial<Record<Slot, string[]>> = {
      productImages: ['产品图片', '产品图'], customerLogos: ['客户logo'], dxfFiles: ['镭射DXF文件'], cadImages: ['CAD图'],
    }
    for (const name of fieldNames[slot] ?? []) fields[name] = remaining
  }
  if (grouped.size) next.fields = fields
  return { payload: next, removedBySlot }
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
    let rawInput: unknown = request.body ?? {}
    const uploadedFiles: UploadedFile[] = []
    if (request.isMultipart()) {
      let totalBytes = 0
      try {
        for await (const part of request.parts()) {
          if (part.type === 'field' && part.fieldname === 'payload') {
            try { rawInput = JSON.parse(String(part.value ?? '{}')) } catch { return reply.code(400).send({ error: 'production_order_input_invalid' }) }
          } else if (part.type === 'file') {
            const slot = part.fieldname
            if (!ATTACHMENT_SLOTS.includes(slot as Slot)) return reply.code(400).send({ error: 'production_order_attachment_invalid' })
            if ((isSalesAttachment(slot) && !canSales) || (!isSalesAttachment(slot) && !canFollow)) return reply.code(403).send({ error: 'production_order_save_forbidden' })
            if (uploadedFiles.filter((file) => file.slot === slot).length >= MAX_ORDER_IMAGE_COUNT) {
              return reply.code(413).send({ error: 'too_many_production_order_attachments' })
            }
            const okType = slot === 'dxfFiles' ? true
              : slot === 'customerLogos' || slot === 'productImages' || slot === 'finalConfirmationImages' ? part.mimetype.startsWith('image/')
                : part.mimetype.startsWith('image/') || part.mimetype.startsWith('video/') || (slot === 'cadImages' && part.mimetype === 'application/pdf')
            if (!okType) return reply.code(415).send({ error: 'production_order_attachment_invalid' })
            let buffer: Buffer
            try {
              buffer = await part.toBuffer()
            } catch (error) {
              if (error && typeof error === 'object' && 'code' in error && error.code === 'FST_REQ_FILE_TOO_LARGE') {
                return reply.code(413).send({ error: 'production_order_attachment_too_large' })
              }
              throw error
            }
            totalBytes += buffer.byteLength
            if (totalBytes > MAX_ORDER_ATTACHMENT_TOTAL_BYTES) return reply.code(413).send({ error: 'production_order_attachment_total_too_large' })
            uploadedFiles.push({ slot: slot as Slot, filename: part.filename || 'attachment.bin', mimetype: part.mimetype, buffer })
          }
        }
      } catch {
        return reply.code(400).send({ error: 'production_order_input_invalid' })
      }
    }
    const parsed = payloadSchema.safeParse(rawInput)
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message.startsWith('production_order_') ? parsed.error.issues[0].message : 'production_order_input_invalid' })
    if (!Object.keys(parsed.data).length && uploadedFiles.length === 0) return reply.code(400).send({ error: 'production_order_fields_required' })
    if (!canSales && (parsed.data.sku !== undefined || parsed.data.productionRequirements !== undefined || hasAssignmentDetails(parsed.data))) {
      return reply.code(403).send({ error: 'production_order_save_forbidden' })
    }
    if (!canFollow && (parsed.data.followerSku !== undefined || parsed.data.followerRequirements !== undefined || uploadedFiles.some((file) => !isSalesAttachment(file.slot)))) {
      return reply.code(403).send({ error: 'production_order_save_forbidden' })
    }
    if (!canFollow && parsed.data.removeAttachments?.some((item) => !isSalesAttachment(item.slot))) {
      return reply.code(403).send({ error: 'production_order_save_forbidden' })
    }
    if (!canSales && uploadedFiles.some((file) => isSalesAttachment(file.slot))) {
      return reply.code(403).send({ error: 'production_order_save_forbidden' })
    }
    if (!canSales && parsed.data.removeAttachments?.some((item) => isSalesAttachment(item.slot))) {
      return reply.code(403).send({ error: 'production_order_save_forbidden' })
    }
    try {
      await saveProductionWorkspaceRecord(pool, config, request.params.orderId, session, roles, {
        canSales,
        canFollow,
        ...parsed.data,
        uploadedFiles,
      })
      return { ok: true }
    } catch (error) {
      return reply.code(statusCode(error)).send({ error: error instanceof Error ? error.message : 'production_order_save_failed' })
    }
  })
}

async function saveProductionWorkspaceRecord(
  pool: Pool,
  config: AppConfig,
  orderId: string,
  session: Actor,
  roles: Set<string>,
  input: AssignmentDetailsInput & {
    canSales: boolean
    canFollow: boolean
    sku?: string
    productionRequirements?: string
    followerSku?: string
    followerRequirements?: string
    removeAttachments?: AttachmentRemoval[]
    uploadedFiles: UploadedFile[]
  },
) {
  const client = await pool.connect()
  const writtenPaths: string[] = []
  try {
    await client.query('BEGIN')
    const locked = await client.query<{
      id: string
      feishu_record_id: string | null
      create_method: string
      cad_result: string | null
      void_status: string | null
      remake_result: string | null
      handler_union_id: string | null
      salesperson_union_id: string | null
      workflow_status: string | null
      payload: unknown
      sku: string | null
      created_at: string | Date
    }>(
      `SELECT po.id, po.feishu_record_id, po.create_method, po.cad_result, po.void_status, po.remake_result, po.handler_union_id, po.salesperson_union_id, po.workflow_status, po.payload, po.sku, po.created_at
         FROM production_orders po
        WHERE po.id = $1 AND po.deleted_at IS NULL AND po.create_method <> 'excel'
          AND (NOT $2::boolean OR po.payload->>'origin' = 'test')
        FOR UPDATE OF po`,
      [orderId, config.PRODUCTION_WORKSPACE_TEST_ONLY],
    )
    const row = locked.rows[0]
    if (!row) throw Object.assign(new Error('production_order_not_found'), { statusCode: 404 })
    if (!productionSeesAll(roles)) {
      const payload = payloadRecord(row.payload)
      const handlerId = row.handler_union_id || (typeof payload.handlerId === 'string' ? payload.handlerId : '')
      const isSales = hasProductionOwnerRole(roles) && row.salesperson_union_id === session.unionId
      const isFollower = roles.has('order_follower') && handlerId === session.unionId && productionAssignmentSubmitted(row.workflow_status)
      if (!isSales && !isFollower) throw Object.assign(new Error('production_order_not_found'), { statusCode: 404 })
    }
    if (row.void_status === '作废' || row.remake_result === '确认退货') {
      throw Object.assign(new Error('production_order_action_forbidden'), { statusCode: 409 })
    }
    const payload = payloadRecord(row.payload)
    const isSalesOwner = hasProductionOwnerRole(roles) && row.salesperson_union_id === session.unionId
    const handlerId = row.handler_union_id || (typeof payload.handlerId === 'string' ? payload.handlerId : '')
    const isAssignedFollower = roles.has('order_follower') && handlerId === session.unionId && productionAssignmentSubmitted(row.workflow_status)
    const workflowStatus = row.create_method !== 'sample_to_bulk' && row.workflow_status === '待确认供应商' && productionNeedsCadConfirmation(payload) && !row.cad_result?.trim()
      ? '待提交CAD'
      : row.workflow_status
    const fieldPermissions = productionDetailFieldPermissions({
      salesPolicy: input.canSales,
      followerPolicy: input.canFollow,
      isSuperAdmin: roles.has('super_admin'),
      isSalesOwner,
      isAssignedFollower,
      workflowStatus,
    })
    const hasSalesFields = input.sku !== undefined || input.productionRequirements !== undefined || hasAssignmentDetails(input)
    const hasFollowerFields = input.followerSku !== undefined || input.followerRequirements !== undefined
    assertProductionFieldsEditable(fieldPermissions, hasSalesFields, hasFollowerFields)
    assertProductionAttachmentsEditable({
      salesPolicy: input.canSales,
      followerPolicy: input.canFollow,
      isSuperAdmin: roles.has('super_admin'),
      isSalesOwner,
      isAssignedFollower,
      workflowStatus,
    }, [...input.uploadedFiles.map((file) => file.slot), ...(input.removeAttachments ?? []).map((item) => item.slot)])
    const removalCounts = new Map<Slot, number>()
    for (const removal of input.removeAttachments ?? []) removalCounts.set(removal.slot, (removalCounts.get(removal.slot) ?? 0) + 1)
    for (const slot of ATTACHMENT_SLOTS) {
      const incoming = input.uploadedFiles.filter((file) => file.slot === slot).length
      const existing = slot === 'productImages' || slot === 'customerLogos' || slot === 'dxfFiles' ? existingAssignmentAttachments(payload, slot).length : imageCount(payload[slot])
      const total = slot === 'cadImages' && incoming > 0 ? incoming : Math.max(0, existing - (removalCounts.get(slot) ?? 0)) + incoming
      if (total > MAX_ORDER_IMAGE_COUNT) {
        throw Object.assign(new Error('too_many_production_order_attachments'), { statusCode: 413 })
      }
    }
    const businessPatch = input.canSales ? await buildAssignmentDetailsPatch(input, payload, new Date(row.created_at), client) : { payload: {}, fields: {} }
    const uploadedMeta: Record<Slot, Array<Record<string, unknown>>> = { cadImages: [], sampleImages: [], moldImages: [], productImages: [], customerLogos: [], dxfFiles: [], finalConfirmationImages: [] }
    for (const file of input.uploadedFiles) {
      const assetId = crypto.randomUUID()
      const safeName = file.filename.replace(/[^\w.-]+/g, '_') || 'attachment.bin'
      const storagePath = path.posix.join('production-order-assets', orderId, `${assetId}-${safeName}`)
      const absolutePath = path.resolve(config.BUSINESS_DATA_DIR, storagePath)
      await fs.mkdir(path.dirname(absolutePath), { recursive: true })
      await fs.writeFile(absolutePath, file.buffer)
      writtenPaths.push(absolutePath)
      await client.query(
        `INSERT INTO file_assets (id, storage_path, original_name, content_type, byte_size, sha256, access_scope)
         VALUES ($1, $2, $3, $4, $5, $6, 'production_order')`,
        [assetId, storagePath, file.filename, file.mimetype, file.buffer.byteLength, crypto.createHash('sha256').update(file.buffer).digest('hex')],
      )
      uploadedMeta[file.slot].push({ asset_id: assetId, name: file.filename, content_type: file.mimetype })
    }
    const patch = productionSavePatchFields(input)
    const removed = removeProductionWorkspaceAttachments({ ...payload, ...patch.payload, ...businessPatch.payload }, input.removeAttachments ?? [])
    const nextPayload = mergeProductionWorkspaceAttachments(removed.payload, uploadedMeta)
    const feishuFields = { ...patch.fields, ...businessPatch.fields }
    if (uploadedMeta.cadImages.length || removed.removedBySlot.cadImages?.length) feishuFields.CAD图 = nextPayload.cadImages
    if (uploadedMeta.sampleImages.length) feishuFields.样品实物图 = nextPayload.sampleImages
    if (uploadedMeta.productImages.length || removed.removedBySlot.productImages?.length) feishuFields.产品图片 = nextPayload.productImages
    if (uploadedMeta.customerLogos.length || removed.removedBySlot.customerLogos?.length) feishuFields.客户logo = nextPayload.customerLogos
    if (uploadedMeta.dxfFiles.length || removed.removedBySlot.dxfFiles?.length) feishuFields.镭射DXF文件 = nextPayload.dxfFiles
    const assignments = ['payload = $2', 'sync_status = CASE WHEN $3 THEN \'pending\' ELSE sync_status END', 'updated_at = now()']
    const values: unknown[] = [orderId, nextPayload, Boolean(row.feishu_record_id && Object.keys(feishuFields).length)]
    if (input.canSales && input.sku !== undefined) {
      values.push(input.sku)
      assignments.push(`sku = $${values.length}`)
    }
    await client.query(`UPDATE production_orders SET ${assignments.join(', ')} WHERE id = $1`, values)
    await client.query(
      `INSERT INTO audit_logs (actor_id, acting_as_role, action, entity_type, entity_id, before_value, after_value, source)
       VALUES ($1, $2, 'production_order.fields.save', 'production_order', $3, $4, $5, 'web')`,
      [session.userId, session.actingAsRole ?? null, orderId, { sku: row.sku }, { ...patch.payload, ...businessPatch.payload, ...Object.fromEntries(ATTACHMENT_SLOTS.filter((slot) => uploadedMeta[slot].length).map((slot) => [slot, uploadedMeta[slot]])), ...(input.removeAttachments?.length ? { removedAttachments: input.removeAttachments } : {}) }],
    )
    await enqueueProductionUpdate(client, orderId, row.feishu_record_id, feishuFields)
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    await Promise.all(writtenPaths.map((filePath) => fs.unlink(filePath).catch(() => undefined)))
    throw error
  } finally {
    client.release()
  }
}
