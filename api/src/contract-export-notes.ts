import type { Pool } from 'pg'
import { laborRelatedQuoteId } from './labor-workspace-map.js'
import { payloadFields } from './new-quote-fields.js'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type ContractExportNoteSource = {
  id: string
  labor_id?: string | null
  fields: unknown
}

export type ContractExportSupplierNoteImage = {
  fileToken: string
  name?: string
}

export type ContractExportSupplierNote = {
  text: string
  images: ContractExportSupplierNoteImage[]
}

type SupplierNoteRow = {
  key: string
  body: string
  createdAt: Date | string
  attachments?: unknown
}

type AttachmentRow = { assetId?: string; asset_id?: string; name?: string; original_name?: string }

export function formatContractExportSupplierNotes(notes: Array<{ body: string; createdAt: Date | string }>) {
  return notes
    .slice()
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
    .map((note) => note.body.trim())
    .filter(Boolean)
    .join('\n')
}

export function withSilverInventoryRemark(productionRequirements: string | null | undefined, supplierNotes: string) {
  if (!productionRequirements?.includes('我们提供银胚')) return supplierNotes
  const remark = '不消耗银库存'
  if (supplierNotes.split(/\r?\n/).some((line) => line.trim() === remark)) return supplierNotes
  return [supplierNotes.trimEnd(), remark].filter(Boolean).join('\n')
}

export function parseContractExportSupplierNoteAttachments(value: unknown): ContractExportSupplierNoteImage[] {
  const list = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? parseJsonArray(value)
      : []
  return list.flatMap((item) => {
    if (!item || typeof item !== 'object') return []
    const row = item as AttachmentRow
    const fileToken = String(row.assetId ?? row.asset_id ?? '').trim()
    if (!fileToken) return []
    const name = typeof row.name === 'string'
      ? row.name
      : typeof row.original_name === 'string'
        ? row.original_name
        : undefined
    return [{ fileToken, ...(name ? { name } : {}) }]
  })
}

export function formatContractExportSupplierNoteImages(notes: Array<{
  createdAt: Date | string
  attachments?: unknown
}>) {
  const seen = new Set<string>()
  const images: ContractExportSupplierNoteImage[] = []
  for (const note of notes.slice().sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))) {
    for (const image of parseContractExportSupplierNoteAttachments(note.attachments)) {
      if (seen.has(image.fileToken)) continue
      seen.add(image.fileToken)
      images.push(image)
    }
  }
  return images
}

function parseJsonArray(value: string): unknown[] {
  try {
    const parsed = JSON.parse(value) as unknown
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function uniqueIds(values: Array<string | null | undefined>, allow: (value: string) => boolean) {
  const ids: string[] = []
  for (const value of values) {
    const trimmed = value?.trim()
    if (trimmed && allow(trimmed)) ids.push(trimmed)
  }
  return [...new Set(ids)]
}

function groupNotes(rows: SupplierNoteRow[]) {
  const grouped = new Map<string, SupplierNoteRow[]>()
  for (const row of rows) {
    const list = grouped.get(row.key) ?? []
    list.push(row)
    grouped.set(row.key, list)
  }
  return grouped
}

function bundleNotes(notes: SupplierNoteRow[]): ContractExportSupplierNote {
  return {
    text: formatContractExportSupplierNotes(notes),
    images: formatContractExportSupplierNoteImages(notes),
  }
}

const LABOR_NOTE_SQL = `SELECT c.labor_fee_confirmation_id::text AS key, c.body, c.created_at AS "createdAt",
       COALESCE(json_agg(json_build_object('assetId', a.id, 'name', a.original_name)
         ORDER BY a.created_at) FILTER (WHERE a.id IS NOT NULL), '[]'::json) AS attachments
  FROM labor_comments c
  LEFT JOIN labor_comment_attachments ca ON ca.comment_id = c.id
  LEFT JOIN file_assets a ON a.id = ca.asset_id AND a.deleted_at IS NULL
 WHERE c.labor_fee_confirmation_id = ANY($1::uuid[])
   AND c.comment_type = 'supplier_note'
   AND c.withdrawn_at IS NULL
 GROUP BY c.id`

const QUOTE_NOTE_SQL = `SELECT requested.key, c.body, c.created_at AS "createdAt",
       COALESCE(json_agg(json_build_object('assetId', a.id, 'name', a.original_name)
         ORDER BY a.created_at) FILTER (WHERE a.id IS NOT NULL), '[]'::json) AS attachments
  FROM quote_comments c
  JOIN quotes q ON q.id = c.quote_id AND q.deleted_at IS NULL
  JOIN unnest($1::text[]) AS requested(key) ON requested.key = q.feishu_record_id OR requested.key = q.id::text
  LEFT JOIN quote_comment_attachments ca ON ca.comment_id = c.id
  LEFT JOIN file_assets a ON a.id = ca.asset_id AND a.deleted_at IS NULL
 WHERE c.comment_type = 'supplier_note'
   AND c.withdrawn_at IS NULL
 GROUP BY c.id, requested.key`

export async function loadContractExportSupplierNotes(
  pool: Pick<Pool, 'query'>,
  rows: ContractExportNoteSource[],
) {
  const notesByRowId = new Map<string, ContractExportSupplierNote>()
  if (!rows.length) return notesByRowId
  const laborIds = uniqueIds(rows.map((row) => row.labor_id), (value) => UUID_PATTERN.test(value))
  const fallbackLaborIds = uniqueIds(rows.filter((row) => !laborRelatedQuoteId(payloadFields(row.fields))).map((row) => row.labor_id), (value) => UUID_PATTERN.test(value))
  const localQuoteByLaborId = new Map<string, string>()
  if (fallbackLaborIds.length) {
    const localQuotes = await pool.query<{ laborId: string; quoteId: string }>(
      `SELECT l.id::text AS "laborId", q.id::text AS "quoteId"
         FROM labor_fee_confirmations l
         JOIN quotes q ON q.id = l.quote_id AND q.deleted_at IS NULL
        WHERE l.id = ANY($1::uuid[]) AND l.deleted_at IS NULL`,
      [fallbackLaborIds],
    )
    for (const row of localQuotes.rows) localQuoteByLaborId.set(row.laborId, row.quoteId)
  }
  const relatedIdFor = (row: ContractExportNoteSource) => laborRelatedQuoteId(payloadFields(row.fields))
    || (row.labor_id ? localQuoteByLaborId.get(row.labor_id) : null)
  const quoteIds = uniqueIds(
    rows.map(relatedIdFor),
    () => true,
  )
  const [laborResult, quoteResult] = await Promise.all([
    laborIds.length
      ? pool.query<SupplierNoteRow>(LABOR_NOTE_SQL, [laborIds])
      : Promise.resolve({ rows: [] as SupplierNoteRow[] }),
    quoteIds.length
      ? pool.query<SupplierNoteRow>(QUOTE_NOTE_SQL, [quoteIds])
      : Promise.resolve({ rows: [] as SupplierNoteRow[] }),
  ])
  const laborNotes = groupNotes(laborResult.rows)
  const quoteNotes = groupNotes(quoteResult.rows)
  for (const row of rows) {
    const relatedId = relatedIdFor(row)
    notesByRowId.set(row.id, bundleNotes([
      ...(relatedId ? quoteNotes.get(relatedId) ?? [] : []),
      ...(row.labor_id ? laborNotes.get(row.labor_id) ?? [] : []),
    ]))
  }
  return notesByRowId
}
