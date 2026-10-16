import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import type { AppConfig } from '../../shared/config.js'
import { REFERENCE_TABLE_NAMES } from '../../shared/reference-config.js'
import { getSessionUser } from './feishu-auth.js'
import { hasPolicyAction } from './permission-policies.js'

const tableNames = new Set(REFERENCE_TABLE_NAMES)
const maxColumns = 100
const maxLabelLength = 100

export type ReferenceTableView = {
  columnOrder: string[]
  hiddenColumns: string[]
}

function uniqueLabels(value: unknown) {
  if (!Array.isArray(value) || value.length > maxColumns) return null
  const labels = value.map((item) => typeof item === 'string' ? item.trim() : '')
  if (labels.some((item) => !item || item.length > maxLabelLength)) return null
  return [...new Set(labels)]
}

export function parseReferenceTableView(value: unknown): ReferenceTableView | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const body = value as Record<string, unknown>
  const columnOrder = uniqueLabels(body.columnOrder)
  const hiddenColumns = uniqueLabels(body.hiddenColumns)
  if (!columnOrder || !hiddenColumns || hiddenColumns.some((column) => !columnOrder.includes(column))) return null
  return { columnOrder, hiddenColumns }
}

export function mergeReferenceTableColumns(defaultColumns: string[], view: ReferenceTableView | null | undefined) {
  const columnOrder = [...(view?.columnOrder ?? []), ...defaultColumns.filter((column) => !view?.columnOrder.includes(column))]
  const hiddenColumns = (view?.hiddenColumns ?? []).filter((column) => columnOrder.includes(column))
  return { columnOrder, hiddenColumns }
}

export async function loadReferenceTableView(pool: Pool, category: string): Promise<ReferenceTableView | null> {
  const result = await pool.query<{ column_order: string[]; hidden_columns: string[] }>(
    'SELECT column_order, hidden_columns FROM reference_table_views WHERE category = $1',
    [category],
  )
  const row = result.rows[0]
  return row ? { columnOrder: row.column_order, hiddenColumns: row.hidden_columns } : null
}

export async function registerReferenceTableViewRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.get('/api/reference-table-views/:category', async (request, reply) => {
    const user = await getSessionUser(request, config, pool)
    if (!user) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const category = (request.params as { category: string }).category
    if (!tableNames.has(category)) return reply.code(404).send({ error: 'reference_table_not_found' })
    if (user.actingAsRole || !await hasPolicyAction(pool, user, 'operations', 'workspace.access')) {
      return reply.code(403).send({ error: 'super_admin_required' })
    }
    const view = await loadReferenceTableView(pool, category)
    if (!view) return reply.code(404).send({ error: 'reference_table_view_not_found' })
    return view
  })

  app.put('/api/reference-table-views/:category', async (request, reply) => {
    const user = await getSessionUser(request, config, pool)
    if (!user) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const category = (request.params as { category: string }).category
    if (!tableNames.has(category)) return reply.code(404).send({ error: 'reference_table_not_found' })
    if (user.actingAsRole || !await hasPolicyAction(pool, user, 'operations', 'workspace.access')) {
      return reply.code(403).send({ error: 'super_admin_required' })
    }
    const view = parseReferenceTableView(request.body)
    if (!view) return reply.code(400).send({ error: 'invalid_reference_table_view' })
    await pool.query(
      `INSERT INTO reference_table_views (category, column_order, hidden_columns, updated_by)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (category) DO UPDATE
         SET column_order = EXCLUDED.column_order,
             hidden_columns = EXCLUDED.hidden_columns,
             updated_by = EXCLUDED.updated_by`,
      [category, view.columnOrder, view.hiddenColumns, user.userId],
    )
    return view
  })
}
