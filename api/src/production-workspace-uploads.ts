import crypto from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { FastifyRequest } from 'fastify'
import type { ProductionAttachmentSlot } from './production-order-detail.js'
import { PRODUCTION_IMAGE_MAX_BYTES } from '../../shared/production-image-limits.js'

export const PRODUCTION_ATTACHMENT_SLOTS = ['cadImages', 'sampleImages', 'moldImages', 'productImages', 'customerLogos', 'dxfFiles', 'finalConfirmationImages'] as const
const MAX_ATTACHMENT_BYTES = PRODUCTION_IMAGE_MAX_BYTES
const MAX_ATTACHMENT_COUNT = 10
export const isProductionWorkflowMedia = (slot: string) => slot === 'sampleImages' || slot === 'moldImages'
const isSalesOnlyAttachment = (slot: string) => ['customerLogos', 'dxfFiles'].includes(slot)
const isSharedProductImage = (slot: string) => slot === 'productImages'

export type ProductionWorkspaceUpload = {
  slot: ProductionAttachmentSlot
  filename: string
  mimetype: string
  filepath: string
}

function uploadError(message: string, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode })
}

export async function readProductionWorkspaceUploads(request: FastifyRequest, canSales: boolean, canFollow: boolean) {
  let rawInput: unknown = {}
  const uploadedFiles: ProductionWorkspaceUpload[] = []
  let limitedBytes = 0
  request.tmpUploads ??= []
  for await (const file of request.parts({ limits: { fileSize: Infinity, files: Infinity, parts: Infinity } })) {
    if (file.type === 'field') {
      if (file.fieldname === 'payload') {
        if (file.valueTruncated) throw uploadError('production_order_input_invalid')
        try { rawInput = JSON.parse(String(file.value ?? '{}')) } catch { throw uploadError('production_order_input_invalid') }
      }
      continue
    }
    const slot = file.fieldname
    if (!PRODUCTION_ATTACHMENT_SLOTS.includes(slot as ProductionAttachmentSlot)) throw uploadError('production_order_attachment_invalid')
    const slotAllowed = isSharedProductImage(slot)
      ? (canSales || canFollow)
      : isSalesOnlyAttachment(slot)
        ? canSales
        : canFollow
    if (!slotAllowed) throw uploadError('production_order_save_forbidden', 403)
    const okType = slot === 'dxfFiles' ? true
      : ['customerLogos', 'productImages', 'finalConfirmationImages'].includes(slot) ? file.mimetype.startsWith('image/')
        : file.mimetype.startsWith('image/') || file.mimetype.startsWith('video/') || (slot === 'cadImages' && file.mimetype === 'application/pdf')
    if (!okType) throw uploadError('production_order_attachment_invalid', 415)
    const limited = !isProductionWorkflowMedia(slot)
    if (limited) {
      if (uploadedFiles.filter((item) => item.slot === slot).length >= MAX_ATTACHMENT_COUNT) throw uploadError('too_many_production_order_attachments', 413)
    }
    const filepath = path.join(os.tmpdir(), `aibj-production-upload-${crypto.randomUUID()}`)
    const handle = await fs.open(filepath, 'wx')
    request.tmpUploads.push(filepath)
    let byteLength = 0
    try {
      for await (const chunk of file.file) {
        byteLength += chunk.length
        if (limited) {
          if (byteLength > MAX_ATTACHMENT_BYTES) throw uploadError('production_order_attachment_too_large', 413)
          limitedBytes += chunk.length
          if (limitedBytes > MAX_ATTACHMENT_BYTES) throw uploadError('production_order_attachment_total_too_large', 413)
        }
        await handle.writeFile(chunk)
      }
    } finally {
      await handle.close()
    }
    uploadedFiles.push({ slot: slot as ProductionAttachmentSlot, filename: file.filename || 'attachment.bin', mimetype: file.mimetype, filepath })
  }
  return { rawInput, uploadedFiles }
}

export async function cleanProductionWorkspaceUploads(request: FastifyRequest) {
  const filenames = request.tmpUploads ?? []
  request.tmpUploads = null
  await Promise.all(filenames.map(async (filename) => {
    try { await fs.unlink(filename) } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') request.log.warn({ err: error }, 'Production upload temporary file cleanup failed')
    }
  }))
}

export async function persistProductionWorkspaceUpload(file: ProductionWorkspaceUpload, target: string) {
  const hash = crypto.createHash('sha256')
  let byteLength = 0
  await pipeline(
    createReadStream(file.filepath),
    new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        byteLength += chunk.length
        hash.update(chunk)
        callback(null, chunk)
      },
    }),
    createWriteStream(target, { flags: 'wx' }),
  )
  return { byteLength, sha256: hash.digest('hex') }
}
