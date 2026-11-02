import { readSheet } from 'read-excel-file/browser'
import { MAX_EXCEL_IMPORT_BYTES, excelImportFileTooLargeMessage } from '../../shared/upload-limits'
import { MAX_SUPPLIER_IMPORT_ROWS, SUPPLIER_IMPORT_HEADERS, type SupplierImportRow } from '../../shared/supplier-roster-import'

export function supplierImportRows(cells: unknown[][]): SupplierImportRow[] {
  const headers = (cells[0] ?? []).map((value) => String(value ?? '').trim())
  if (headers.filter(Boolean).length !== 2 || SUPPLIER_IMPORT_HEADERS.some((name) => headers.filter((value) => value === name).length !== 1)) {
    throw new Error('首行必须且只能包含「供应商名称」「采购员」两列，请下载模板填写。')
  }
  const rows: SupplierImportRow[] = []
  cells.slice(1).forEach((cells, index) => {
    if (!cells.some((value) => value != null && String(value).trim())) return
    if (cells.some((value, col) => value != null && String(value).trim() && !headers[col])) throw new Error('Excel 第 ' + (index + 2) + ' 行有无表头数据。')
    const values = SUPPLIER_IMPORT_HEADERS.map((name) => cells[headers.indexOf(name)])
    if (values.some((value) => value != null && typeof value !== 'string')) throw new Error('Excel 第 ' + (index + 2) + ' 行：名称和采购员请填写文本。')
    rows.push({ rowNumber: index + 2, supplierName: String(values[0] ?? '').trim(), purchaser: String(values[1] ?? '').trim() })
  })
  if (!rows.length || rows.length > MAX_SUPPLIER_IMPORT_ROWS) throw new Error('一次请填写 1—200 行供应商，空白行自动跳过。')
  return rows
}

export async function parseSupplierImportFile(file: File) {
  if (!/\.xlsx$/i.test(file.name)) throw new Error('仅支持 .xlsx 文件，请使用下载的 Excel 模板。')
  if (file.size > MAX_EXCEL_IMPORT_BYTES) throw new Error(excelImportFileTooLargeMessage())
  let cells: unknown[][]
  try { cells = await readSheet(await file.arrayBuffer()) } catch { throw new Error('Excel 无法读取，请确认文件未损坏或加密。') }
  return supplierImportRows(cells)
}
