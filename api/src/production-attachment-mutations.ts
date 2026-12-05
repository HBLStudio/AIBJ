import crypto from 'node:crypto'
import { createReadStream } from 'node:fs'
import type { PoolClient } from 'pg'
import { z } from 'zod'
import { isProductionWorkflowMedia, type ProductionWorkspaceUpload } from './production-workspace-uploads.js'
import { removeProductionWorkspaceAttachments, type AttachmentRemoval } from './production-workspace-attachments.js'
import { listProductionImages, productionFinalConfirmationImageSource } from './production-order-fields.js'

export const PASTE_ATTACHMENT_SLOTS = ['productImages', 'customerLogos', 'cadImages', 'finalConfirmationImages'] as const
type PasteSlot = typeof PASTE_ATTACHMENT_SLOTS[number]
export type AttachmentModes = Partial<Record<PasteSlot, 'replace' | 'append'>>
export const attachmentMutationShape = {
  attachmentModes: z.partialRecord(z.enum(PASTE_ATTACHMENT_SLOTS), z.enum(['replace', 'append'])).optional(),
  expectedAttachments: z.partialRecord(z.enum(PASTE_ATTACHMENT_SLOTS), z.array(z.string().trim().min(1).max(500)).max(1000)).optional(),
  attachmentMutationId: z.uuid().transform(value => value.toLowerCase()).optional(),
}
export type AttachmentMutationInput = {
  attachmentModes?: AttachmentModes
  expectedAttachments?: Partial<Record<PasteSlot, string[]>>
  attachmentMutationId?: string
}
function failure(message: string, statusCode = 409) {
  return Object.assign(new Error(message), { statusCode })
}
function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}
const aliases: Record<PasteSlot, string[]> = {
  productImages: ['产品图片', '产品图'], customerLogos: ['客户logo'], cadImages: ['CAD图'], finalConfirmationImages: ['finalConfirmationImages', '最终确认图片'],
}

// These are the same stable tokens returned by the image list. Never use URLs
// or names as identities, and never silently discard an unidentifiable original.
function effectiveAttachments(payload: Record<string, unknown>, slot: PasteSlot) {
  const local = payload[slot]
  if (slot === 'finalConfirmationImages') return productionFinalConfirmationImageSource(payload)
  if (Array.isArray(local) && local.length) return local
  const fields = object(payload.fields)
  const remote = aliases[slot].map(key => fields[key]).find(value => Array.isArray(value) && value.length)
  return Array.isArray(remote) ? remote : Array.isArray(local) ? local : []
}

export function validateAttachmentMutation(input: AttachmentMutationInput, uploaded: ProductionWorkspaceUpload[], removals: AttachmentRemoval[]) {
  const explicit = input.attachmentModes !== undefined || input.expectedAttachments !== undefined || input.attachmentMutationId !== undefined
  if (!explicit) return
  const keys = Object.keys(input.attachmentModes ?? {})
  const expectedKeys = Object.keys(input.expectedAttachments ?? {})
  const touched = [...uploaded.map(file => file.slot), ...removals.map(item => item.slot)]
  const hasPasteMutation = keys.length > 0 || expectedKeys.length > 0
  const hasWorkflowMedia = uploaded.some(file => isProductionWorkflowMedia(file.slot))
  const invalidPasteMutation = hasPasteMutation && (
    !keys.length || keys.length !== expectedKeys.length
    || expectedKeys.some(key => !keys.includes(key))
    || touched.some(slot => PASTE_ATTACHMENT_SLOTS.includes(slot as PasteSlot) && !keys.includes(slot))
    || Object.values(input.expectedAttachments ?? {}).some(tokens => new Set(tokens).size !== tokens.length)
  )
  if (!input.attachmentMutationId
    || (!hasPasteMutation && !hasWorkflowMedia)
    || invalidPasteMutation) {
    throw failure('production_order_attachment_intent_invalid', 400)
  }
}

export function planAttachmentMutation(payload: Record<string, unknown>, input: AttachmentMutationInput, removals: AttachmentRemoval[]) {
  const base = { ...payload }
  const beforePayload = { ...payload }
  const fields = { ...object(payload.fields) }
  for (const slot of Object.keys(input.attachmentModes ?? {}) as PasteSlot[]) {
    const current = effectiveAttachments(payload, slot)
    const tokens = listProductionImages('', current, slot).map(file => file.fileToken)
    const expected = [...input.expectedAttachments![slot]!].sort()
    if (tokens.length !== current.length || JSON.stringify([...tokens].sort()) !== JSON.stringify(expected)) {
      throw failure('production_order_attachment_conflict')
    }
    base[slot] = current
    // Expose the effective original to history even when it came from a
    // historical field alias that the history viewer does not directly read.
    beforePayload[slot] = current
    for (const alias of aliases[slot]) fields[alias] = current
  }
  if (input.attachmentModes) base.fields = fields
  const removed = removeProductionWorkspaceAttachments(base, removals)
  for (const slot of Object.keys(input.attachmentModes ?? {}) as PasteSlot[]) {
    if (input.attachmentModes![slot] !== 'replace') continue
    removed.payload[slot] = []
    for (const alias of aliases[slot]) object(removed.payload.fields)[alias] = []
  }
  return { ...removed, beforePayload }
}

export function mirrorExplicitAttachmentFields(payload: Record<string, unknown>, modes?: AttachmentModes) {
  if (!modes) return
  const fields = { ...object(payload.fields) }
  for (const slot of Object.keys(modes) as PasteSlot[]) {
    for (const alias of aliases[slot]) fields[alias] = payload[slot]
  }
  payload.fields = fields
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonical(item)]))
  return value
}

export async function attachmentIntentFingerprint(payload: Record<string, unknown>, uploaded: ProductionWorkspaceUpload[]) {
  const files = []
  for (const file of uploaded) {
    const hash = crypto.createHash('sha256')
    for await (const chunk of createReadStream(file.filepath)) hash.update(chunk)
    files.push({ slot: file.slot, name: file.filename, type: file.mimetype, sha256: hash.digest('hex') })
  }
  // Preserve file order within each slot, but ignore multipart slot interleaving.
  files.sort((a, b) => a.slot.localeCompare(b.slot))
  return crypto.createHash('sha256').update(JSON.stringify(canonical({ payload, files }))).digest('hex')
}

export type AttachmentMutationReceipt = { unionId: string; fingerprint: string }
export async function attachmentMutationReplayed(
  client: PoolClient, id: string, orderId: string,
  actor: { userId: string | null; unionId: string; actingAsRole?: string | null }, receipt: AttachmentMutationReceipt,
) {
  const result = await client.query<{
    actor_id: string | null; acting_as_role: string | null; entity_type: string; entity_id: string; action: string; after_value: unknown
  }>('SELECT actor_id, acting_as_role, entity_type, entity_id, action, after_value FROM audit_logs WHERE id = $1::uuid', [id])
  const previous = result.rows[0]
  if (!previous) return false
  const metadata = object(object(previous.after_value)._attachmentMutation)
  if (previous.entity_type !== 'production_order' || previous.entity_id !== orderId || previous.action !== 'production_order.fields.save'
    || previous.actor_id !== actor.userId || previous.acting_as_role !== (actor.actingAsRole ?? null)
    || metadata.unionId !== actor.unionId || metadata.fingerprint !== receipt.fingerprint) {
    throw failure('production_order_attachment_mutation_conflict')
  }
  return true
}
