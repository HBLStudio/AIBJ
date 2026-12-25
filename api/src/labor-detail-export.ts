import ExcelJS from 'exceljs'
import type { FastifyInstance } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import type { AppConfig } from '../../shared/config.js'
import { getSessionUser } from './feishu-auth.js'
import { hasPolicyAction } from './permission-policies.js'
import { laborListContractStatusSql, laborListStatusSql } from './contract-void-status.js'
import { getWorkspaceRoles, hasLaborWorkspaceAccess, applyLaborVisibility, contractProductionOrderJoin, type WorkspaceRole, type LaborQueryRow } from './labor-workspace-access.js'
import { attachmentRefs, loadExportImage } from './labor-reader-export.js'
import { loadLaborFeeDetailRows } from './labor-quote-details.js'
import { laborRelatedQuoteId, loadRelatedQuotes } from './labor-workspace-map.js'
import { payloadFields } from './new-quote-fields.js'
import { parseMaybeJson } from './new-quote-fields.js'
import { resolveLaborRowsByRequestIds } from './labor-workspace-access.js'
import { toLaborReaderExportSource } from './labor-reader-export.js'
import { buildLaborReaderExportRow } from './labor-reader-export-row.js'
import { mapWithConcurrency, LABOR_READER_EXPORT_IO_CONCURRENCY, type LaborReaderExportImage } from './labor-reader-export-workbook.js'
import { toExcelEmbeddableImage } from './excel-export-image.js'
import { detectLaborReaderImageExtension } from './labor-reader-export-workbook.js'

const MAX_RECORDS = 100
const requestSchema = z.object({ recordIds: z.array(z.string().min(1).max(200)).min(1).max(MAX_RECORDS) })
const xlsxType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

type ExportAttachment = ReturnType<typeof attachmentRefs>[number]
type ExportImage = LaborReaderExportImage

function imageRefs(fields: Record<string, unknown>, key: string, row: LaborQueryRow): ExportAttachment[] {
  return attachmentRefs(parseMaybeJson(fields[key]), row, key)
}

async function putImages(workbook: ExcelJS.Workbook, sheet: ExcelJS.Worksheet, attachments: ExportAttachment[], row: number, col: number, load: (ref: ExportAttachment) => Promise<ExportImage | null>) {
  const images: Array<{ buffer: Buffer; extension: NonNullable<ExcelJS.Image['extension']> }> = []
  for (const ref of attachments.slice(0, 4)) {
    const file = await load(ref)
    if (!file?.buffer?.length) continue
    const extension = detectLaborReaderImageExtension(file.contentType, ref.name ?? file.name, file.buffer)
    const embeddable = await toExcelEmbeddableImage(file.buffer, extension)
    if (!embeddable) continue
    images.push(embeddable)
  }
  if (!images.length) return
  const gridColumns = images.length === 1 ? 1 : 2
  const gridRows = Math.ceil(images.length / gridColumns)
  const cellWidth = 24 * 7 + 5
  const cellHeight = 54 * 4 / 3
  const tileWidth = cellWidth / gridColumns
  const tileHeight = cellHeight / gridRows
  const padding = 2
  images.forEach((image, index) => {
    const gridColumn = index % gridColumns
    const gridRow = Math.floor(index / gridColumns)
    const id = workbook.addImage({ buffer: Buffer.from(image.buffer) as unknown as NonNullable<ExcelJS.Image['buffer']>, extension: image.extension })
    sheet.addImage(id, {
      tl: { col: col - 1 + (gridColumn * tileWidth + padding) / cellWidth, row: row - 1 + (gridRow * tileHeight + padding) / cellHeight },
      ext: { width: Math.max(1, Math.round(tileWidth - padding * 2)), height: Math.max(1, Math.round(tileHeight - padding * 2)) },
      editAs: 'oneCell',
    })
  })
}

export async function buildLaborDetailExportWorkbook(rows: Array<{ values: unknown[]; images: ExportAttachment[][] }>, load: (ref: ExportAttachment) => Promise<ExportImage | null>) {
      const workbook = new ExcelJS.Workbook()
      const sheet = workbook.addWorksheet('工费明细')
      const headers = ['ID', 'SKU', '产品图', 'LOGO图', 'CAD图', '供应商名称', '生产要求', '数量', '倒模重量', '半成品重量', '倒模费', '执抛费', '倒模电镀费', '链条电镀费', '镶工费', '石头成本', '焊接费', '其他费', '珍珠费', '半成品工费', '利润', '采购成本', '最终确认价格', '最终版费']
      sheet.addRow(headers)
      sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } }
      sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF187A68' } }
      sheet.getRow(1).height = 24
      for (const [index, item] of rows.entries()) {
        const rowNumber = index + 2
        const row = sheet.addRow(item.values)
        row.height = 54
        for (let col = 1; col <= headers.length; col += 1) row.getCell(col).alignment = { vertical: 'middle', wrapText: true }
        for (let imageIndex = 0; imageIndex < 3; imageIndex += 1) {
          const refs = item.images[imageIndex] ?? []
          row.getCell(imageIndex + 3).value = null
          await putImages(workbook, sheet, refs, rowNumber, imageIndex + 3, load)
        }
      }
      sheet.views = [{ state: 'frozen', ySplit: 1 }]
      sheet.columns = headers.map((header) => ({ header, width: ['生产要求', '产品图', 'LOGO图', 'CAD图'].includes(header) ? 24 : ['SKU', 'ID', '供应商名称'].includes(header) ? 20 : 14 }))
      return Buffer.from(await workbook.xlsx.writeBuffer())
}

export async function registerLaborDetailExportRoute(app: FastifyInstance, config: AppConfig, pool: Pool | null) {
  app.post('/api/labor-fee-confirmations/detail-export', async (request, reply) => {
    const session = await getSessionUser(request, config, pool)
    if (!session) return reply.code(401).send({ error: 'unauthenticated' })
    if (!pool) return reply.code(503).send({ error: 'database_not_configured' })
    const roles = await getWorkspaceRoles(pool, session)
    if (!hasLaborWorkspaceAccess(roles) || !roles.has('quoter') || !await hasPolicyAction(pool, session, 'labor', 'labor.detail_export')) {
      return reply.code(403).send({ error: 'labor_detail_export_forbidden' })
    }
    const parsed = requestSchema.safeParse(request.body)
    if (!parsed.success) return reply.code(400).send({ error: 'labor_detail_export_invalid', requestId: request.id })
    const ids = [...new Set(parsed.data.recordIds.map((id) => id.trim()).filter(Boolean))]
    const conditions = ['pq.deleted_at IS NULL', 'l.deleted_at IS NULL', '(l.id::text = ANY($1::text[]) OR pq.id::text = ANY($1::text[]) OR pq.feishu_record_id = ANY($1::text[]))']
    const values: Array<string | string[]> = [ids]
    applyLaborVisibility(conditions, values, roles as Set<WorkspaceRole>, session.unionId)
    try {
      const found = await pool.query<LaborQueryRow>(`SELECT l.id, pq.id AS production_quote_id, pq.feishu_record_id, l.legacy_labor_id,
        pq.source_base_token, pq.source_table_id,
        COALESCE(pq.production_record_id, pq.production_order_id::text) AS production_record_id, pq.payload->'fields' AS fields,
        NULLIF(pq.supplier_name, '') AS supplier_name, pq.labor_type, (${laborListStatusSql}) AS labor_status, (${laborListContractStatusSql}) AS contract_status,
        pq.effective_quoter_union_id AS quoter_union_id, quoter.name AS quoter_name, pq.purchaser_union_id,
        purchaser.name AS purchaser_name, l.final_amount, l.final_price, l.final_plate_fee, l.sync_status,
        l.updated_at::text, l.created_at::text
        FROM labor_fee_confirmations l JOIN production_quotes pq ON pq.id = l.production_quote_id
        LEFT JOIN users quoter ON quoter.feishu_union_id = pq.effective_quoter_union_id
        LEFT JOIN users purchaser ON purchaser.feishu_union_id = pq.purchaser_union_id
        ${contractProductionOrderJoin}
        WHERE ${conditions.join(' AND ')}`, values)
      const resolved = resolveLaborRowsByRequestIds(found.rows, ids)
      if (!resolved) return reply.code(403).send({ error: 'labor_detail_export_forbidden' })
      const relatedById = await loadRelatedQuotes(pool, resolved.map((row) => laborRelatedQuoteId(payloadFields(row.fields))))
      const sourceRows = await mapWithConcurrency(resolved, LABOR_READER_EXPORT_IO_CONCURRENCY, async (row, index) => {
        const fields = payloadFields(row.fields)
        const stored = await pool.query<{ rows: unknown }>('SELECT rows FROM labor_detail_sets WHERE labor_fee_confirmation_id = $1', [row.id])
        const calculation = (await loadLaborFeeDetailRows(pool, { relatedQuoteId: laborRelatedQuoteId(fields), laborFields: fields, storedRows: stored.rows[0]?.rows })).calculation
        const related = relatedById.get(laborRelatedQuoteId(fields) ?? '') ?? null
        const mapped = buildLaborReaderExportRow(toLaborReaderExportSource(row, index + 1, calculation, related))
        const calc = calculation
        const breakdown = calc?.breakdown as Record<string, number> | undefined
        const raw = { ...fields, ...calc?.inputs.fields }
        const number = (key: string) => {
          const n = Number(raw[key])
          return Number.isFinite(n) && raw[key] != null && raw[key] !== '' ? n : null
        }
        return {
          values: [row.legacy_labor_id || row.feishu_record_id || row.id, mapped.sku, null, null, null, mapped.supplier || null, mapped.productionRequirements, mapped.quantity,
            number('倒模重量'), number('半成品重量'), breakdown?.倒模费 ?? null, breakdown?.执抛费 ?? null,
            breakdown?.倒模电镀费 ?? null, breakdown?.链条电镀费 ?? null, breakdown?.镶工费 ?? null,
            breakdown?.石头成本 ?? null, breakdown?.焊接费 ?? null, breakdown?.其他费 ?? null, breakdown?.珍珠费 ?? null,
            breakdown?.半成品工费 ?? null, breakdown?.利润 ?? null, mapped.quoteCost, mapped.laborFee, mapped.supplierPlateFee],
          images: [imageRefs(fields, '产品图', row), imageRefs(fields, 'LOGO图', row), imageRefs(fields, 'CAD图', row)],
        }
      })
      const buffer = await buildLaborDetailExportWorkbook(sourceRows, (attachment) => loadExportImage(pool, config, attachment))
      const fileName = `工费审核明细_${new Date().toISOString().slice(0, 10).replace(/-/g, '')}.xlsx`
      return reply.type(xlsxType).header('content-disposition', `attachment; filename="labor-detail-export.xlsx"; filename*=UTF-8''${encodeURIComponent(fileName)}`).send(buffer)
    } catch (error) {
      request.log.error({ err: error }, 'Labor detail export failed')
      return reply.code(500).send({ error: 'labor_detail_export_failed', requestId: request.id })
    }
  })
}
