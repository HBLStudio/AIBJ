import { isDeepStrictEqual } from 'node:util'
import { REFERENCE_COMPONENTS } from './reference-config.js'

export type RecoveryRow = Record<string, unknown> & { groupKey: string }
export type RecoveryCalculation = { version: string | number; inputs: { inputs?: { rows?: RecoveryRow[] } } }
export type ReferenceRecovery = { index: number; referenceId: string; sourceVersion: string | number; lossVersion: string | number; before: RecoveryRow; after: RecoveryRow }

const text = (value: unknown) => typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const snapshotFields = (row: RecoveryRow) => object(object(row.referenceSnapshot).fields)
const values = (row: RecoveryRow) => Object.fromEntries(Object.entries(object(row.fieldValues)).filter(([key, value]) => key !== 'note' && value != null && value !== '').sort(([a], [b]) => a.localeCompare(b)))
const signature = (row: RecoveryRow) => JSON.stringify([row.groupKey, text(row.auxiliaryInfo), text(row.unitPrice), text(row.quantity), text(row.subtotal), values(row)])
const quantityOnly = (row: RecoveryRow) => /^\s*(?:\d+(?:\.\d+)?\s*(?:pcs|mm|cm|m|颗|个)?)?\s*$/i.test(text(row.auxiliaryInfo))

/** Plan only metadata restoration. Explicit custom rows need a proven loss transition. */
export function planQuoteReferenceRecovery(rows: RecoveryRow[], history: RecoveryCalculation[]): ReferenceRecovery[] {
  const plans: ReferenceRecovery[] = []
  for (const [index, row] of rows.entries()) {
    const config = REFERENCE_COMPONENTS[row.groupKey]
    if (!config || text(row.referenceBusinessId) || row.sourceType === 'reference') continue
    const ownSnapshotId = text(snapshotFields(row)[config.idField])
    if (!row.sourceType && ownSnapshotId) {
      plans.push({ index, referenceId: ownSnapshotId, sourceVersion: history.at(-1)?.version ?? 1, lossVersion: history.at(-1)?.version ?? 1, before: row,
        after: { ...row, sourceType: 'reference', referenceBusinessId: ownSnapshotId, referenceCategory: config.category } })
      continue
    }
    if (!quantityOnly(row)) continue
    const lost = history.flatMap(calculation => (calculation.inputs.inputs?.rows ?? [])
      .filter(candidate => candidate.groupKey === row.groupKey && !text(candidate.referenceBusinessId)
        && (Boolean(row.id) && row.id === candidate.id || signature(candidate) === signature(row)))
      .flatMap(candidate => {
        const referenceId = text(snapshotFields(candidate)[config.idField])
        return referenceId ? [{ calculation, row: candidate, referenceId }] : []
      }))
    const ids = new Set(lost.map(candidate => candidate.referenceId))
    if (ids.size !== 1) continue
    const evidence = lost.at(-1)!
    const source = history.filter(calculation => Number(calculation.version) <= Number(evidence.calculation.version))
      .flatMap(calculation => (calculation.inputs.inputs?.rows ?? []).filter(candidate => candidate.groupKey === row.groupKey
        && candidate.sourceType === 'reference' && candidate.referenceBusinessId === evidence.referenceId)
        .map(candidate => ({ row: candidate, version: calculation.version }))).at(-1)
    if (!source) continue
    // Never overwrite a different saved snapshot or labeled/custom description.
    if (row.referenceSnapshot && !isDeepStrictEqual(snapshotFields(row), snapshotFields(evidence.row))) continue
    plans.push({ index, referenceId: evidence.referenceId, sourceVersion: source.version, lossVersion: evidence.calculation.version, before: row,
      after: { ...row, sourceType: 'reference', referenceBusinessId: evidence.referenceId, referenceCategory: config.category,
        ...(row.referenceSnapshot ? {} : { referenceSnapshot: evidence.row.referenceSnapshot }) } })
  }
  return plans
}
