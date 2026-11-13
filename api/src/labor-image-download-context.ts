import type { AppConfig } from '../../shared/config.js'
import { listBitableFields, type BitableField } from './feishu-base.js'
import { LABOR_IMAGE_FIELDS, parseMaybeJson, payloadFields } from './new-quote-fields.js'
import { notificationImageExtra } from './notification-image-context.js'
import { normalizeQuoteImageMetadata, text } from './quote-store-formatters.js'

type LaborImageSourceRow = {
  feishu_record_id: string | null
  source_base_token?: string | null
  source_table_id?: string | null
}
export type LaborImageDownloadRef = {
  fileToken: string
  assetId?: string
  name?: string
  extra?: string
  source?: { recordId: string; baseToken?: string | null; tableId?: string | null; fieldName: string }
}

const FIELD_CACHE_TTL_MS = 5 * 60_000
const MAX_FIELD_CACHES = 32
const fieldCaches = new Map<string, { expiresAt: number; fields: BitableField[] }>()
const pendingFields = new Map<string, Promise<BitableField[]>>()

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Use the same bounded normalization and attachment identity as the visible images. */
export function laborImageAttachmentRefs(value: unknown, row?: LaborImageSourceRow, fieldName?: string): LaborImageDownloadRef[] {
  return normalizeQuoteImageMetadata(parseMaybeJson(value)).flatMap((attachment) => {
    const assetId = text(attachment.asset_id).trim()
    const fileToken = text(attachment.file_token ?? attachment.attachmentToken ?? attachment.id).trim() || assetId
    if (!(assetId || fileToken) || (assetId || fileToken).length > 500 || fileToken.length > 500) return []
    const recordId = row?.feishu_record_id?.trim()
    return [{
      fileToken,
      ...(assetId ? { assetId } : {}),
      ...(typeof attachment.name === 'string' ? { name: attachment.name } : {}),
      ...(notificationImageExtra(attachment) ? { extra: notificationImageExtra(attachment) } : {}),
      ...(recordId && recordId.length <= 200 && fieldName && (LABOR_IMAGE_FIELDS as readonly string[]).includes(fieldName)
        ? { source: { recordId, baseToken: row?.source_base_token, tableId: row?.source_table_id, fieldName } }
        : {}),
    }]
  })
}

export function findLaborImageDownloadRef(row: LaborImageSourceRow & { fields: unknown }, token: string): LaborImageDownloadRef | undefined {
  if (!token || token.length > 500) return undefined
  const fields = payloadFields(row.fields)
  for (const fieldName of LABOR_IMAGE_FIELDS) {
    const ref = laborImageAttachmentRefs(fields[fieldName], row, fieldName)
      .find(attachment => (attachment.assetId || attachment.fileToken) === token)
    if (ref) return ref
  }
  return undefined
}

function containsAttachment(attachments: unknown, token: string): boolean {
  if (!object(attachments)) return false
  return Object.values(attachments).some(records => object(records)
    && Object.values(records).some(tokens => Array.isArray(tokens) && tokens.includes(token)))
}

async function sourceFields(config: AppConfig, key: string, baseToken: string, tableId: string): Promise<BitableField[]> {
  const cached = fieldCaches.get(key)
  if (cached && cached.expiresAt > Date.now()) return cached.fields
  const pending = pendingFields.get(key)
  if (pending) return pending
  const loading = listBitableFields(config, baseToken, tableId).then(fields => {
    if (fieldCaches.size >= MAX_FIELD_CACHES) fieldCaches.delete(fieldCaches.keys().next().value!)
    fieldCaches.set(key, { fields, expiresAt: Date.now() + FIELD_CACHE_TTL_MS })
    return fields
  }).finally(() => pendingFields.delete(key))
  pendingFields.set(key, loading)
  return loading
}

/** Complete only an incomplete permission for this authorized record and its actual image field. */
export async function resolveLaborImageDownloadExtra(config: AppConfig, ref: LaborImageDownloadRef): Promise<string | undefined> {
  const extra = ref.extra
  if (!extra || extra.length > 16_000 || !ref.source) return extra
  let parsed: unknown
  try { parsed = JSON.parse(extra) } catch { return extra }
  if (!object(parsed) || !object(parsed.bitablePerm)) return extra
  const permission = parsed.bitablePerm
  if (containsAttachment(permission.attachments, ref.fileToken)) return extra
  const baseToken = ref.source.baseToken ?? config.FEISHU_LABOR_CONTRACT_BASE_TOKEN
  const tableId = ref.source.tableId ?? config.FEISHU_NEW_QUOTE_TABLE_ID
  if (!baseToken || !tableId || permission.tableId !== tableId) return extra
  const key = JSON.stringify([config.FEISHU_APP_ID, baseToken, tableId])
  const fields = await sourceFields(config, key, baseToken, tableId)
  const matches = fields.filter(field => field.field_name === ref.source!.fieldName && field.field_id)
  if (matches.length !== 1) {
    fieldCaches.delete(key)
    throw new Error('labor_image_source_field_unavailable')
  }
  return JSON.stringify({
    ...parsed,
    bitablePerm: {
      ...permission,
      attachments: { [matches[0]!.field_id]: { [ref.source.recordId]: [ref.fileToken] } },
    },
  })
}

export function resetLaborImageFieldCachesForTests() {
  fieldCaches.clear()
  pendingFields.clear()
}
