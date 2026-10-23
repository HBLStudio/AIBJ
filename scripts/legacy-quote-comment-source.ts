import { readFile } from 'node:fs/promises'
import { Client } from 'pg'
import { firstMeaningful, formatChinaDate, formatEstimatedWeight, formatVersionFee } from '../api/src/quote-export-row.js'
import { resolveLegacyReviewDatabaseUrl } from './legacy-quote-source.js'

const DEFAULT_METRICS_PATH = 'C:/Users/28400/Documents/报价优化/work/runtime/quote-list-metrics-cache.json'

export type LegacyCommentSource = {
  recordId: string
  versionId: string
  reviewData: Record<string, unknown>
  quoterName: string
  approvedAt: Date | string | null
  frozenMetrics: Record<string, unknown> | null
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('legacy_comment_source_invalid')
  return value as Record<string, unknown>
}

export function buildLegacyQuoteComment(source: LegacyCommentSource) {
  const data = source.reviewData
  const metrics = source.frozenMetrics
  if (metrics && metrics.frozenAtApproval !== true) throw new Error('legacy_metrics_not_frozen:' + source.recordId)
  const weight = metrics && firstMeaningful(metrics.totalWeight)
    ? formatEstimatedWeight(metrics.totalWeight, '')
    : formatEstimatedWeight(data.倒模重量, data.半成品重量)
  return [
    '银价：' + (firstMeaningful(metrics?.silverPrice, data.银价) || '-'),
    '预估银重：' + (weight || '-'),
    '采购成本：' + (firstMeaningful(metrics?.procurementCost, data.采购成本, data.含税总成本) || '-'),
    '版费：' + formatVersionFee(firstMeaningful(metrics?.versionFee, data.版费)),
    '报价人：' + (source.quoterName || '-'),
    '报价日期：' + (formatChinaDate(source.approvedAt) || '-'),
    '报价员备注：' + (firstMeaningful(data.报价员备注) || '-'),
  ].join(String.fromCharCode(10))
}

export async function loadLegacyCommentSources(recordIds: string[]): Promise<Map<string, LegacyCommentSource>> {
  const ids = [...new Set(recordIds)]
  if (!ids.length) return new Map()
  const cachePath = process.env.LEGACY_QUOTE_METRICS_CACHE_PATH?.trim() || DEFAULT_METRICS_PATH
  const cache = object(JSON.parse(await readFile(cachePath, 'utf8')))
  if (!Array.isArray(cache.entries)) throw new Error('legacy_metrics_cache_invalid')
  const metrics = new Map<string, Record<string, unknown>>()
  for (const entry of cache.entries) {
    if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== 'string') throw new Error('legacy_metrics_entry_invalid')
    const value = object(entry[1])
    if (value.frozenAtApproval === true) metrics.set(entry[0], value)
  }
  const db = new Client({ connectionString: await resolveLegacyReviewDatabaseUrl(), statement_timeout: 30_000 })
  await db.connect()
  try {
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    const result = new Map<string, LegacyCommentSource>()
    for (let offset = 0; offset < ids.length; offset += 500) {
      const chunk = ids.slice(offset, offset + 500)
      const versions = await db.query<{ record_id: string; version_id: string; review_data: unknown }>(
        'SELECT DISTINCT ON (record_id) record_id, version_id, review_data FROM quote_review_versions WHERE record_id = ANY($1::text[]) ORDER BY record_id, imported_from_bitable ASC, version_id DESC', [chunk],
      )
      const records = await db.query<{ record_id: string; quoter_name: string; quoted_at: Date | null }>(
        "SELECT record_id, quoter_name, quoted_at FROM quote_read_model_records WHERE table_key = 'parse' AND record_id = ANY($1::text[])", [chunk],
      )
      const byId = new Map(records.rows.map((row) => [row.record_id, row]))
      for (const version of versions.rows) {
        const record = byId.get(version.record_id)
        if (!record) throw new Error('legacy_record_missing:' + version.record_id)
        result.set(version.record_id, { recordId: version.record_id, versionId: version.version_id,
          reviewData: object(version.review_data), quoterName: record.quoter_name,
          approvedAt: record.quoted_at, frozenMetrics: metrics.get(version.record_id) ?? null })
      }
    }
    for (const id of ids) if (!result.has(id)) throw new Error('legacy_review_missing:' + id)
    await db.query('ROLLBACK')
    return result
  } finally {
    await db.end()
  }
}
