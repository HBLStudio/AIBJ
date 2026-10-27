import { newGridRow, type GridRow } from './productionOrderGridModel'
import type { ProductionCreationRole } from '../../shared/production-creation-role'

const STORAGE_KEY = 'aibj.production-grid-drafts.v1'
const DRAFT_TTL_MS = 24 * 60 * 60 * 1000
type StoredDraft = { owner: string; role: ProductionCreationRole; savedAt: number; rows: Array<Partial<GridRow> & { hadAttachments?: boolean }> }
type StoredDraftMap = Record<string, StoredDraft>

function key(owner: string, role: ProductionCreationRole) { return `${owner}:${role}` }
function readMap(): StoredDraftMap {
  try {
    if (typeof sessionStorage === 'undefined') return {}
    const parsed = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? '{}') as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as StoredDraftMap : {}
  } catch { return {} }
}
function writeMap(map: StoredDraftMap) {
  try { if (typeof sessionStorage !== 'undefined') sessionStorage.setItem(STORAGE_KEY, JSON.stringify(map)) } catch { /* Browser storage is optional. */ }
}
function hasContent(row: GridRow) {
  return Object.entries(row).some(([field, value]) => {
    if (['rowId', 'idempotencyKey', 'attachments', 'result', 'ok'].includes(field)) return false
    return Array.isArray(value) ? value.length > 0 : String(value ?? '').trim() !== ''
  }) || Boolean(row.attachments?.length)
}
function serializableRow(row: GridRow): Partial<GridRow> & { hadAttachments?: boolean } {
  const { attachments, ...fields } = row
  delete fields.result
  delete fields.ok
  return { ...fields, attachments: [], hadAttachments: Boolean(attachments?.length) }
}

export function saveProductionGridDraft(owner: string | null | undefined, role: ProductionCreationRole, rows: GridRow[]) {
  if (!owner) return
  const map = readMap()
  const pending = rows.filter((row) => !row.ok && hasContent(row))
  if (!pending.length) delete map[key(owner, role)]
  else map[key(owner, role)] = { owner, role, savedAt: Date.now(), rows: pending.map(serializableRow) }
  writeMap(map)
}

export function loadProductionGridDraft(owner: string | null | undefined, role: ProductionCreationRole): { rows: GridRow[]; hadAttachments: boolean } | null {
  if (!owner) return null
  const map = readMap()
  const stored = map[key(owner, role)]
  if (!stored || stored.owner !== owner || stored.role !== role || !Number.isFinite(stored.savedAt) || Date.now() - stored.savedAt > DRAFT_TTL_MS || !Array.isArray(stored.rows)) {
    if (stored) { delete map[key(owner, role)]; writeMap(map) }
    return null
  }
  const rows = stored.rows.map((raw) => {
    const row = newGridRow()
    for (const field of Object.keys(row) as Array<keyof GridRow>) {
      if (field === 'attachments' || field === 'result' || field === 'ok') continue
      const value = raw[field]
      if (value !== undefined) (row[field] as unknown) = value as never
    }
    row.attachments = []
    return row
  })
  return rows.length ? { rows, hadAttachments: stored.rows.some((row) => row.hadAttachments === true) } : null
}

export function clearProductionGridDraft(owner: string | null | undefined, role: ProductionCreationRole) {
  if (!owner) return
  const map = readMap()
  delete map[key(owner, role)]
  writeMap(map)
}

export const productionDraftStorageTtlMs = DRAFT_TTL_MS
