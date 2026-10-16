import { REFERENCE_COMPONENTS } from '../../shared/reference-config.js'
import type { QuoteDetailRow } from './quote-detail-rows.js'
import { currentReferenceImageUrl, type StoneShapeCatalogEntry } from './stone-shape-catalog.js'

export type ReferenceImageRecord = {
  businessId: string
  payload: unknown
}

export function applyReferenceImagesToDetailRows(
  rows: QuoteDetailRow[],
  records: Map<string, ReferenceImageRecord>,
  catalogs: Map<string, StoneShapeCatalogEntry>,
): QuoteDetailRow[] {
  return rows.map((row) => {
    if (row.sourceType !== 'reference' || !row.referenceBusinessId) return row
    const category = row.referenceCategory ?? REFERENCE_COMPONENTS[row.groupKey]?.category
    if (!category) return row
    const record = records.get(`${category}:${row.referenceBusinessId}`)
    if (!record) return row
    const imageUrl = currentReferenceImageUrl(category, record.businessId, record.payload, catalogs)
    if (imageUrl === row.imageUrl) return row
    if (imageUrl) return { ...row, imageUrl }
    if (!row.imageUrl) return row
    const next = { ...row }
    delete next.imageUrl
    return next
  })
}
