import { DEFAULT_SALE_CURRENCY } from '../../shared/currencies'
import { allGridColumns, gridCellValue, type GridRow } from './productionOrderGridModel'
import { quoteGridColumns, type QuoteGridRow } from './quoteGridModel'

export type GridExitSummary = { rowCount: number; attachmentCount: number }

export function quoteGridExitSummary(rows: QuoteGridRow[]): GridExitSummary {
  const pending = rows.filter((row) => row.images.length || row.cadImages?.length || quoteGridColumns.some(({ key }) => row[key]?.trim()))
  return { rowCount: pending.length, attachmentCount: pending.reduce((count, row) => count + row.images.length + (row.cadImages?.length ?? 0), 0) }
}

export function productionGridExitSummary(rows: GridRow[]): GridExitSummary {
  const pending = rows.filter((row) => !row.ok && (row.attachments?.length || allGridColumns.some(({ key }) =>
    key === 'saleCurrency' ? Boolean(row.saleCurrency && row.saleCurrency !== DEFAULT_SALE_CURRENCY) : Boolean(gridCellValue(row, key).trim()))))
  return { rowCount: pending.length, attachmentCount: pending.reduce((count, row) => count + (row.attachments?.length ?? 0), 0) }
}
