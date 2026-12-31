import ExcelJS from 'exceljs'
import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import {
  MAX_WORKSPACE_CUSTOM_EXPORT_RECORDS,
  normalizeWorkspaceCustomExportFields,
  WORKSPACE_CUSTOM_EXPORT_FIELDS,
  WORKSPACE_CUSTOM_EXPORT_PATH,
  type WorkspaceCustomExportKind,
} from '../../shared/workspace-custom-export.js'
import { displayLaborStatus, displayQuoteStatus, displayRelatedOrderStatus } from '../../shared/workspace-status-labels.js'
import { businessRecordIdJoin } from './business-record-ids.js'
import { applyContractVisibility } from './contract-access.js'
import { contractWorkspaceStatusSql } from './contract-void-status.js'
import { getSessionUser } from './feishu-auth.js'
import { resolveLaborListPeople } from './labor-list-people.js'
import {
  contractFromSql,
  laborColumnFilterExpressions,
  laborFromSql,
  laborListMaterialSql,
  laborListRequirementsSql,
  laborListStyleSql,
  laborOrderTypeSql,
  laborPurchaseCostSql,
  ownerConfirmedAtSql,
} from './labor-list-query.js'
import {
  applyLaborVisibility,
  CONTRACT_WORKSPACE_VISIBLE_SQL,
  contractBusinessIdJoinSql,
  contractSelect,
  getContractWorkspaceRoles,
  getWorkspaceRoles,
  hasContractWorkspaceAccess,
  hasLaborWorkspaceAccess,
  laborBusinessIdJoinSql,
  laborSelect,
  relatedQuoteBusinessJoinSql,
  type LaborQueryRow,
} from './labor-workspace-access.js'
import { laborImageRecordId, mapContractList, mapLaborList } from './labor-workspace-map.js'
import { laborImages, payloadFields } from './new-quote-fields.js'
import { getQuoteScope, quoteScopeCondition } from './quote-access.js'
import { quoteCanExport } from './quote-export.js'
import { quoteReviewSubmittedAtSql } from './quote-list-order.js'
import { personUnionIdSql } from './quote-store-records.js'
import { quoteRowFromDb } from './quote-store.js'
import { quoteOrderStatusSql } from './related-order-status.js'
import { testRecordListSql, testRecordScopeError } from './test-record-scope.js'

const bodySchema = z.object({
  workspace: z.enum(['quotation', 'labor', 'contract']),
  scope: z.enum(['', 'regular', 'test']).default('regular'),
  recordIds: z.array(z.string().trim().min(1).max(200)).min(1).max(MAX_WORKSPACE_CUSTOM_EXPORT_RECORDS),
  fields: z.array(z.string().trim().min(1).max(100)).min(1).max(40),
}).strict()

type ExportSession = NonNullable<Awaited<ReturnType<typeof getSessionUser>>>
type Cell = string | number | null
type ExportValues = Record<string, unknown>

class WorkspaceCustomExportError extends Error {
  constructor(readonly code: string, readonly status: number) { super(code) }
}

const sheetNames = { quotation: '报价', labor: '工费', contract: '合同' } as const
const clock = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
})
const dateColumns = new Set(['submittedAt', 'reviewSubmittedAt', 'approvedAt', 'createdAt', 'updatedAt', 'ownerConfirmedAt', 'exportedAt', 'voidedAt'])
const textColumns = new Set(['sku', 'recordId', 'legacySystemId', 'legacyLaborId', 'relatedQuoteId'])
const multilineColumns = new Set(['description', 'productionRequirements', 'supplierNotes', 'image', 'cadImages'])

function cell(value: unknown, field: string): Cell {
  if (value == null || value === '') return null
  if (dateColumns.has(field) && (value instanceof Date || typeof value === 'string' || typeof value === 'number')) {
    const date = value instanceof Date ? value : new Date(typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value)
    return Number.isFinite(date.getTime()) ? clock.format(date) : typeof value === 'string' ? value : null
  }
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value !== 'string') return null
  if (field === 'quantity' || field === 'purchaseCost') {
    const numeric = value.trim().replaceAll(',', '')
    if (/^-?\d+(\.\d+)?$/.test(numeric) && Number.isFinite(Number(numeric))) return Number(numeric)
  }
  return value.slice(0, 32767)
}

function materialStyle(material: string | null, style: string | null) {
  return [material?.trim(), style?.trim()].filter(Boolean).join('·')
}

function syncStatus(status: string | null | undefined) {
  return ({ synced: '已同步', pending: '待同步', failed: '同步失败' } as Record<string, string>)[status ?? ''] ?? '状态待核对'
}

function priceSummary(entries: Array<[string, number | null | undefined]>) {
  return entries.flatMap(([label, price]) => price == null ? [] : [label + ' ' + price]).join('、')
}

function quoteValues(row: ReturnType<typeof quoteRowFromDb>): ExportValues {
  const metal = 'metalPrice' in row ? row.metalPrice : null
  const fees = 'designFees' in row ? row.designFees : null
  return {
    ...row,
    image: row.images.map((image) => image.name).join('\n'),
    cadImages: row.cadImages.map((image) => image.name).join('\n'),
    materialStyle: materialStyle(row.material, row.style),
    status: displayQuoteStatus(row.status),
    orderStatus: row.orderStatus ? displayRelatedOrderStatus(row.orderStatus) : null,
    metalPrice: priceSummary([['银价', metal?.silverPrice], ['足金金价', metal?.goldPrice]]),
    designFees: priceSummary([['版费', fees?.plateFee], ['画图费', fees?.drawingFee]]),
  }
}

function listImageName(row: LaborQueryRow) {
  const fields = payloadFields(row.fields)
  const id = laborImageRecordId(row)
  return laborImages(id, fields.产品图, '产品图')[0]?.name ?? laborImages(id, fields.包装图, '包装图')[0]?.name
}

function businessPersonName(person: { name: string; unionId?: string | null } | null) {
  return person && person.name !== person.unionId ? person.name : null
}

function listValues(row: LaborQueryRow, mapped: ReturnType<typeof mapLaborList>): ExportValues {
  return {
    ...mapped,
    image: listImageName(row),
    materialStyle: materialStyle(mapped.material, mapped.style),
    supplier: mapped.supplierName,
    salesperson: businessPersonName(mapped.salesperson),
    quoter: businessPersonName(mapped.quoter),
    purchaser: businessPersonName(mapped.purchaser),
    relatedQuoteId: mapped.relatedQuoteBusinessId,
    recordId: mapped.businessId,
    laborStatus: displayLaborStatus(mapped.laborStatus),
    syncStatus: syncStatus(mapped.syncStatus),
  }
}

function recordsInSelectionOrder<T extends { id: string; feishu_record_id?: string | null; business_id?: string | null }>(ids: string[], rows: T[], allowAliases = false) {
  const byId = new Map(rows.map(row => [row.id, row]))
  const byAlias = new Map<string, T>()
  if (allowAliases) for (const row of rows) {
    if (row.feishu_record_id) byAlias.set(row.feishu_record_id, row)
    if (row.business_id) byAlias.set(row.business_id, row)
  }
  const selected = new Map<string, T>()
  for (const id of ids) {
    const row = byId.get(id) ?? byAlias.get(id)
    if (!row) throw new WorkspaceCustomExportError('workspace_custom_export_record_forbidden', 403)
    selected.set(row.id, row)
  }
  return [...selected.values()]
}

function createWorkbook(workspace: WorkspaceCustomExportKind, fields: string[], rows: ExportValues[]) {
  const workbook = new ExcelJS.Workbook()
  workbook.creator = '尚达 PCM'
  const sheet = workbook.addWorksheet(sheetNames[workspace])
  sheet.views = [{ state: 'frozen', ySplit: 1 }]
  const labels = WORKSPACE_CUSTOM_EXPORT_FIELDS[workspace]
  const headers = fields.map((field) => labels.find((item) => item.id === field)?.label ?? '')
  const header = sheet.addRow(headers)
  header.font = { bold: true }
  header.alignment = { vertical: 'middle' }
  fields.forEach((field, index) => {
    const column = sheet.getColumn(index + 1)
    column.width = multilineColumns.has(field) ? 32 : dateColumns.has(field) ? 22 : Math.min(28, Math.max(13, (headers[index] ?? '').length * 2 + 4))
    if (textColumns.has(field)) column.numFmt = '@'
    if (multilineColumns.has(field)) column.alignment = { wrapText: true, vertical: 'top' }
  })
  rows.forEach((row) => sheet.addRow(fields.map(field => cell(row[field], field))))
  return workbook
}

async function exportQuotation(pool: Pool, session: ExportSession, ids: string[], range: string) {
  const scope = await getQuoteScope(pool, session)
  if (!quoteCanExport(scope)) throw new WorkspaceCustomExportError('workspace_custom_export_forbidden', 403)
  const values: Array<string | string[]> = [ids]
  const conditions = [
    'q.deleted_at IS NULL', testRecordListSql('q', range, session.unionId),
    '(q.id::text = ANY($1::text[]) OR q.feishu_record_id = ANY($1::text[]) OR quote_business.business_id = ANY($1::text[]))',
  ]
  const roleCondition = quoteScopeCondition(scope, value => '$' + values.push(value), { includeTestAccess: false })
  if (roleCondition) conditions.push(roleCondition)
  const { rows } = await pool.query<Parameters<typeof quoteRowFromDb>[0]>(
    `SELECT q.id, q.feishu_record_id, q.status, q.payload, q.updated_at, q.created_at, q.final_amount,
            quote_business.business_id, ${quoteReviewSubmittedAtSql()} AS review_submitted_at,
            approved.approved_at, calculation.inputs AS calculation_inputs, calculation.result_amount AS calculation_result,
            salesperson_user.name AS salesperson_user_name, quoter_user.name AS quoter_user_name,
            ${quoteOrderStatusSql()} AS order_status
       FROM quotes q
       JOIN quote_list_positions quote_position ON quote_position.quote_id = q.id
       ${businessRecordIdJoin('quote_business', 'quotation', 'q.id')}
       LEFT JOIN users salesperson_user ON salesperson_user.feishu_union_id = ${personUnionIdSql('业务员')}
       LEFT JOIN users quoter_user ON quoter_user.feishu_union_id = ${personUnionIdSql('报价员')}
       LEFT JOIN LATERAL (
         SELECT a.created_at AS approved_at FROM audit_logs a
          WHERE a.entity_type = 'quote' AND a.entity_id = q.id AND a.action = 'quote.approve'
          ORDER BY a.created_at DESC, a.id DESC LIMIT 1
       ) approved ON true
       LEFT JOIN LATERAL (
         SELECT c.inputs, c.result_amount FROM quote_calculations c
          WHERE c.quote_id = q.id ORDER BY c.version DESC, c.created_at DESC, c.id DESC LIMIT 1
       ) calculation ON true
      WHERE ${conditions.join(' AND ')}`,
    values,
  )
  return recordsInSelectionOrder(ids, rows, true).map(row => quoteValues(quoteRowFromDb(row, true)))
}

async function exportLabor(pool: Pool, session: ExportSession, ids: string[], range: string) {
  const roles = await getWorkspaceRoles(pool, session)
  if (!hasLaborWorkspaceAccess(roles)) throw new WorkspaceCustomExportError('labor_workspace_forbidden', 403)
  const conditions = ['pq.deleted_at IS NULL', 'l.deleted_at IS NULL', testRecordListSql('pq', range), 'l.id::text = ANY($1::text[])']
  const values: Array<string | string[]> = [ids]
  applyLaborVisibility(conditions, values, roles, session.unionId)
  const { rows } = await pool.query<LaborQueryRow>(
    `SELECT ${laborSelect},
            ${laborOrderTypeSql} AS list_order_type,
            related_quote.payload #> '{fields,业务员}' AS list_salesperson,
            ${laborPurchaseCostSql} AS purchase_cost,
            ${laborListMaterialSql} AS list_material,
            ${laborListStyleSql} AS list_style,
            ${laborColumnFilterExpressions.supplierNotes.expression} AS list_supplier_notes,
            ${laborListRequirementsSql} AS list_production_requirements
       FROM ${laborFromSql}
       ${laborBusinessIdJoinSql}
       ${relatedQuoteBusinessJoinSql}
      WHERE ${conditions.join(' AND ')}`,
    values,
  )
  const selected = recordsInSelectionOrder(ids, rows)
  const mapped = selected.map(row => mapLaborList(row))
  await resolveLaborListPeople(pool, mapped, () => {})
  return selected.map((row, index) => listValues(row, mapped[index]!))
}

async function exportContract(pool: Pool, session: ExportSession, ids: string[], range: string) {
  const roles = await getContractWorkspaceRoles(pool, session)
  if (!hasContractWorkspaceAccess(roles)) throw new WorkspaceCustomExportError('contract_workspace_forbidden', 403)
  const scopeError = testRecordScopeError(range, session.unionId, { allowPurchaser: roles.has('purchaser') })
  if (scopeError) throw new WorkspaceCustomExportError(scopeError.error, scopeError.statusCode)
  const conditions = ['pq.deleted_at IS NULL', 'c.deleted_at IS NULL', CONTRACT_WORKSPACE_VISIBLE_SQL, testRecordListSql('pq', range), 'c.id::text = ANY($1::text[])']
  const values: Array<string | string[]> = [ids]
  applyContractVisibility(conditions, values, roles, session.unionId)
  const { rows } = await pool.query<LaborQueryRow>(
    `SELECT ${contractSelect},
            (${contractWorkspaceStatusSql}) AS workspace_contract_status,
            ${laborOrderTypeSql} AS list_order_type,
            ${laborListMaterialSql} AS list_material,
            ${laborListStyleSql} AS list_style,
            ${laborListRequirementsSql} AS list_production_requirements,
            (${ownerConfirmedAtSql})::text AS owner_confirmed_at
       FROM ${contractFromSql}
       ${contractBusinessIdJoinSql}
       ${relatedQuoteBusinessJoinSql}
      WHERE ${conditions.join(' AND ')}`,
    values,
  )
  return recordsInSelectionOrder(ids, rows).map(row => {
    const mapped = mapContractList(row, row.workspace_contract_status)
    return {
      ...listValues(row, mapped),
      contractStatus: displayRelatedOrderStatus(mapped.contractStatus),
      finalPrice: mapped.finalPrice,
      ownerConfirmedAt: mapped.ownerConfirmedAt,
      exportedAt: mapped.exportedAt,
    }
  })
}

export async function registerWorkspaceCustomExportRoutes(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.post(WORKSPACE_CUSTOM_EXPORT_PATH, async (request, reply) => {
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    try {
      const session = await getSessionUser(request, config, pool)
      if (!session) return reply.code(401).send({ error: 'unauthenticated' })
      const parsed = bodySchema.safeParse(request.body)
      if (!parsed.success) return reply.code(400).send({ error: 'workspace_custom_export_invalid' })
      const { workspace, scope, recordIds: requestedIds, fields: requestedFields } = parsed.data
      const ids = [...new Set(requestedIds)]
      const fields = normalizeWorkspaceCustomExportFields(workspace, requestedFields)
      if (fields.length !== requestedFields.length) return reply.code(400).send({ error: 'workspace_custom_export_fields_invalid' })
      if (workspace !== 'contract') {
        const scopeError = testRecordScopeError(scope, session.unionId)
        if (scopeError) return reply.code(scopeError.statusCode).send({ error: scopeError.error })
      }
      const loadRows = { quotation: exportQuotation, labor: exportLabor, contract: exportContract }[workspace]
      const rows = await loadRows(pool, session, ids, scope)
      const workbook = createWorkbook(workspace, fields, rows)
      const buffer = Buffer.from(await workbook.xlsx.writeBuffer())
      const day = clock.format(new Date()).slice(0, 10).replaceAll('-', '')
      const fileName = sheetNames[workspace] + '自定义导出_' + day + '.xlsx'
      return reply.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
        .header('content-disposition', "attachment; filename=workspace-custom-export.xlsx; filename*=UTF-8''" + encodeURIComponent(fileName))
        .send(buffer)
    } catch (error) {
      if (error instanceof WorkspaceCustomExportError) return reply.code(error.status).send({ error: error.code, requestId: request.id })
      request.log.error({ err: error }, 'Workspace custom export failed')
      return reply.code(500).send({ error: 'workspace_custom_export_failed', requestId: request.id })
    }
  })
}
