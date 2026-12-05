import { z } from 'zod'
import { sanitizeDataWorkspaceDuplicateKeyFields } from '../../shared/data-workspace-duplicate.js'

export const DATA_WORKSPACE_VIEWS_MAX = 40
export const viewStateSchema = z.object({
  search: z.string().max(200).default(''),
  searchScope: z.string().max(80).default(''),
  columnFilters: z.array(z.object({
    field: z.string().min(1).max(80), values: z.array(z.string().max(200)).max(50),
    empty: z.enum(['empty', 'not_empty']).optional(), operator: z.string().max(40).optional(),
  })).max(40).default([]),
  sortField: z.string().max(80).default(''), sortDirection: z.enum(['asc', 'desc']).default('asc'),
  groupField: z.string().max(80).default(''), syncStatus: z.enum(['', 'pending', 'failed']).default(''),
  hiddenColumns: z.array(z.string().max(80)).max(200).default([]),
  columnOrder: z.array(z.string().max(80)).max(200).default([]),
  duplicateKeyFields: z.array(z.string().max(80)).max(12).default([]),
})
export const createViewSchema = z.object({
  id: z.string().uuid(), name: z.string().trim().min(1).max(40),
  kind: z.enum(['table', 'kanban']).default('table'), state: viewStateSchema.default(() => viewStateSchema.parse({})),
})
export const patchViewSchema = z.object({
  revision: z.number().int().positive(), name: z.string().trim().min(1).max(40).optional(),
  kind: z.enum(['table', 'kanban']).optional(), state: viewStateSchema.optional(), isDefault: z.literal(true).optional(),
}).refine((value) => value.name !== undefined || value.kind !== undefined || value.state !== undefined || value.isDefault !== undefined)
export type DataViewRow = { id: string; name: string; kind: 'table' | 'kanban'; state: unknown; sort_order: number; is_default: boolean; revision: number }
export function storedViewState(state: z.infer<typeof viewStateSchema>) {
  return { ...state, duplicateKeyFields: sanitizeDataWorkspaceDuplicateKeyFields(state.duplicateKeyFields) }
}
export function publicView(row: DataViewRow) {
  const state = viewStateSchema.safeParse(row.state)
  return { id: row.id, name: row.name, kind: row.kind, state: storedViewState(state.success ? state.data : viewStateSchema.parse({})), sortOrder: row.sort_order, isDefault: row.is_default, revision: row.revision }
}
