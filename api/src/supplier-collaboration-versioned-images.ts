import crypto from 'node:crypto'
import sharp from 'sharp'
import type { Pool, PoolClient } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { loadExportImage } from './contract-export-media.js'
import type { ContractExportImageRef } from './contract-export-workbook.js'
import { laborImageAttachmentRefs } from './labor-image-download-context.js'
import type { LaborQueryRow } from './labor-workspace-access.js'
import { decodeLaborListExportBmp } from './labor-list-export-bmp.js'
import { payloadFields } from './new-quote-fields.js'
import type { CollaborationAttachment, CollaborationEventPayload, CollaborationImageColumns, CollaborationImageStatus } from './supplier-collaboration-snapshot.js'

type ImageColumn = keyof CollaborationImageColumns
type Scope = CollaborationEventPayload['数据范围']
export type CollaborationImageApproval = { attachmentId: string; sourceDigest: string }
const maxBytes = 20_971_520
const digest = (value: Buffer | string) => crypto.createHash('sha256').update(value).digest('hex')
const attachmentKey = (ref: ContractExportImageRef, category: CollaborationAttachment['分类']) => digest(`${category}\0${ref.assetId || ref.fileToken}`)

function ownValue(record: Record<string, unknown>, keys: string[]) {
  return record[keys.find(key => Object.hasOwn(record, key)) ?? '']
}

function slot(payload: Record<string, unknown>, key: string, legacyKeys: string[]) {
  return Object.hasOwn(payload, key) ? payload[key] : ownValue(payloadFields(payload), legacyKeys)
}

type CollaborationImageContract = Pick<LaborQueryRow, 'fields' | 'production_source_origin' | 'legacy_labor_id'
  | 'feishu_record_id' | 'source_base_token' | 'source_table_id'>

export function collaborationImageSources(payload: unknown, contract: CollaborationImageContract) {
  const production = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload as Record<string, unknown> : {}
  const fields = payloadFields(contract.fields)
  if (contract.production_source_origin !== 'local_production_order' || contract.legacy_labor_id) {
    return {
      产品图: { value: fields.产品图, refs: laborImageAttachmentRefs(fields.产品图, contract, '产品图') },
      最终确认图片: { value: fields.CAD图, refs: laborImageAttachmentRefs(fields.CAD图, contract, 'CAD图') },
    }
  }
  const finalFromCad = production.designSourceSync === true || production.finalConfirmationFromCad === true
  const product = slot(production, 'productImages', ['产品图片', '产品图'])
  const final = finalFromCad
    ? slot(production, 'cadImages', ['CAD图'])
    : slot(production, 'finalConfirmationImages', ['finalConfirmationImages', '最终确认图片'])
  const productRefs = laborImageAttachmentRefs(fields.产品图, contract, '产品图')
  return {
    产品图: { value: product, refs: laborImageAttachmentRefs(product).map(ref => productRefs.find(candidate =>
      candidate.fileToken === ref.fileToken && candidate.assetId === ref.assetId && Boolean(candidate.extra)) ?? ref) },
    最终确认图片: { value: final, refs: laborImageAttachmentRefs(final) },
  }
}

function imageRefs(input: CollaborationImageReviewInput) {
  const sources = collaborationImageSources(input.production, input.contract)
  return [
    ...sources.产品图.refs.map(ref => ({ ref, category: '产品' as const })),
    ...sources.最终确认图片.refs.map(ref => ({ ref, category: '最终确认' as const })),
  ]
}

type CollaborationImageReviewInput = {
  production: unknown
  contract: CollaborationImageContract
  otherRefs: { category: CollaborationAttachment['分类']; ref: ContractExportImageRef }[]
}

function reviewRefs(input: CollaborationImageReviewInput) {
  const seen = new Set<string>()
  const candidates: { attachmentId: string; ref: ContractExportImageRef; category: CollaborationAttachment['分类'] }[] = []
  for (const { ref, category } of [...imageRefs(input), ...input.otherRefs]) {
    const attachmentId = attachmentKey(ref, category)
    if (seen.has(attachmentId) || seen.size >= 30) continue
    seen.add(attachmentId)
    candidates.push({ attachmentId, ref, category })
  }
  return candidates
}

export async function listCollaborationImageApprovals(pool: Pool, config: AppConfig, input: CollaborationImageReviewInput) {
  const candidates = []
  for (const { attachmentId, ref, category } of reviewRefs(input)) {
    const loaded = await loadExportImage(pool, config, ref)
    candidates.push({ attachmentId, category, sourceAttachmentId: ref.assetId || ref.fileToken,
      sourceDigest: loaded?.buffer.length ? digest(loaded.buffer) : null })
  }
  return candidates
}

export async function previewCollaborationReviewImage(pool: Pool, config: AppConfig, input: CollaborationImageReviewInput,
  attachmentId: string, sourceDigest: string) {
  const match = reviewRefs(input).find(item => item.attachmentId === attachmentId)
  if (!match) return null
  const loaded = await loadExportImage(pool, config, match.ref)
  if (!loaded || digest(loaded.buffer) !== sourceDigest) return null
  try {
    return await prepareCollaborationImage(loaded.buffer)
  } catch {
    return null
  }
}

export async function prepareCollaborationImage(bytes: Buffer) {
  if (!bytes.length || bytes.length > maxBytes) throw new Error('collaboration_image_invalid')
  if (bytes.subarray(0, 2).toString() === 'BM') {
    const bmp = decodeLaborListExportBmp(bytes)
    const content = await sharp(bmp.buffer, { raw: { width: bmp.width, height: bmp.height, channels: 4 } }).png().toBuffer()
    if (content.length > maxBytes) throw new Error('collaboration_image_invalid')
    return { content, type: 'image/png' as const, converted: true }
  }
  const image = sharp(bytes, { limitInputPixels: 40_000_000 })
  const metadata = await image.metadata()
  const format = metadata.format
  if (format !== 'jpeg' && format !== 'png' && format !== 'webp') throw new Error('collaboration_image_invalid')
  await image.stats()
  return { content: bytes, type: `image/${format}` as const, converted: false }
}

export async function versionCollaborationImages(client: PoolClient, config: AppConfig, input: {
  contractId: string
  supplierCode: string | null | undefined
  scope: Scope
  previous?: CollaborationImageColumns
  approvals?: CollaborationImageApproval[]
  actorId?: string
  forcePending?: boolean
} & CollaborationImageReviewInput, loadImage = loadExportImage) {
  if (input.forcePending) {
    return {
      attachments: [] as CollaborationAttachment[],
      imageColumns: { 产品图: '待补', 最终确认图片: '待补' } as CollaborationImageColumns,
      attachmentsComplete: false,
    }
  }
  const attachments: CollaborationAttachment[] = []
  const imageColumns: CollaborationImageColumns = { 产品图: '未填写', 最终确认图片: '未填写' }
  const approved = new Set(input.approvals?.map(item => `${item.attachmentId}:${item.sourceDigest}`))
  const applied = new Set<string>()
  const stamped = new Map<string, boolean>()
  let attachmentsComplete = true
  const stamp = async (ref: ContractExportImageRef, category: CollaborationAttachment['分类']) => {
    if (!input.supplierCode || attachments.length >= 30) return false
    const attachmentId = attachmentKey(ref, category)
    if (stamped.has(attachmentId)) return stamped.get(attachmentId)!
    stamped.set(attachmentId, false)
    const loaded = await loadImage(client as unknown as Pool, config, ref)
    if (!loaded) return false
    const sourceDigest = digest(loaded.buffer)
    const approvalKey = `${attachmentId}:${sourceDigest}`
    const existing = await client.query<{ manifest: CollaborationAttachment }>(
      `SELECT manifest FROM supplier_collaboration_attachment_versions
        WHERE contract_id=$1 AND supplier_code=$2 AND data_scope=$3 AND attachment_id=$4 AND source_digest=$5 AND revoked_at IS NULL
        ORDER BY approved_at DESC LIMIT 1`, [input.contractId, input.supplierCode, input.scope, attachmentId, sourceDigest],
    )
    const prior = existing.rows[0]?.manifest
    if (prior) {
      if (approved.has(approvalKey)) applied.add(approvalKey)
      attachments.push(prior)
      stamped.set(attachmentId, true)
      return true
    }
    if (!input.actorId || !approved.has(approvalKey)) return false
    let prepared: Awaited<ReturnType<typeof prepareCollaborationImage>>
    try { prepared = await prepareCollaborationImage(loaded.buffer) } catch {
      // 原件已读取但格式或像素校验未通过，保留为待补，不让采购改选图片策略。
      applied.add(approvalKey)
      return false
    }
    const extension = prepared.type === 'image/jpeg' ? 'jpg' : prepared.type.split('/')[1]
    const filename = `${category}-${attachmentId.slice(0, 12)}.${extension}`
    const manifest: CollaborationAttachment = {
      附件编号: attachmentId, 归属合同: input.contractId, 分类: category,
      文件名: filename, 实际类型: prepared.type, 字节数: prepared.content.length,
      内容摘要: digest(prepared.content), 资料版本: crypto.randomUUID(), 可见范围: '供应商可见',
    }
    await client.query(
      `INSERT INTO supplier_collaboration_attachment_versions
        (contract_id, supplier_code, attachment_id, version, source_digest, data_scope, manifest, content, approved_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [input.contractId, input.supplierCode, attachmentId, manifest.资料版本, sourceDigest, input.scope, JSON.stringify(manifest), prepared.content, input.actorId],
    )
    applied.add(approvalKey)
    attachments.push(manifest)
    stamped.set(attachmentId, true)
    return true
  }
  const sources = collaborationImageSources(input.production, input.contract)
  for (const column of Object.keys(sources) as ImageColumn[]) {
    const category = column === '产品图' ? '产品' : '最终确认'
    const { value: source, refs } = sources[column]
    if (!refs.length) {
      const previous = input.previous?.[column]
      if (Array.isArray(source) && source.length) imageColumns[column] = '待补'
      else if (Array.isArray(source) && (previous === '有值' || previous === '待补' || previous === '已清空')) imageColumns[column] = '已清空'
      continue
    }
    const seen = new Set<string>()
    let status: CollaborationImageStatus = '有值'
    for (const ref of refs) {
      const key = ref.assetId || ref.fileToken
      if (seen.has(key)) continue
      seen.add(key)
      if (!await stamp(ref, category)) status = '待补'
    }
    imageColumns[column] = status
  }
  for (const { ref, category } of input.otherRefs) if (!await stamp(ref, category)) attachmentsComplete = false
  if (applied.size !== approved.size) throw new Error('collaboration_attachment_approval_changed')
  return { attachments, imageColumns, attachmentsComplete: attachmentsComplete && !Object.values(imageColumns).includes('待补') }
}
