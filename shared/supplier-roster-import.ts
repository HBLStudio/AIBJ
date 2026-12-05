export const MAX_SUPPLIER_IMPORT_ROWS = 200
export const SUPPLIER_IMPORT_CODE_HEADER = '供应商唯一编号' as const
export const SUPPLIER_IMPORT_HEADERS = ['供应商名称', '采购员'] as const
export const SUPPLIER_IMPORT_TEMPLATE_HEADERS = [SUPPLIER_IMPORT_CODE_HEADER, ...SUPPLIER_IMPORT_HEADERS] as const
export const SUPPLIER_CODE_PATTERN = /^SUP-\d{5,}$/
export type SupplierImportRow = { rowNumber: number; supplierName: string; purchaser: string; supplierCode?: string }
export type ResolvedSupplierImportRow = SupplierImportRow & { purchaserUnionId: string }
export type SupplierImportResult = { rowNumber: number; supplierName: string; status: 'created' | 'existing' | 'failed'; message: string }

export function resolveSupplierImportRows(rows: SupplierImportRow[], people: readonly { unionId: string; name: string }[]) {
  if (!rows.length || rows.length > MAX_SUPPLIER_IMPORT_ROWS) throw new Error('一次请导入 1—200 行供应商。')
  const names = new Set<string>()
  const rowNumbers = new Set<number>()
  const errors: string[] = []
  const resolved: ResolvedSupplierImportRow[] = []
  for (const row of rows) {
    const supplierName = row.supplierName.trim()
    const purchaser = row.purchaser.trim()
    const prefix = 'Excel 第 ' + row.rowNumber + ' 行：'
    if (!Number.isInteger(row.rowNumber) || row.rowNumber < 2 || rowNumbers.has(row.rowNumber)) errors.push(prefix + '行号无效或重复。')
    rowNumbers.add(row.rowNumber)
    const supplierCode = row.supplierCode?.trim() || undefined
    if (supplierCode && (supplierCode.length > 40 || !SUPPLIER_CODE_PATTERN.test(supplierCode))) errors.push(prefix + '供应商唯一编号格式应为 SUP- 加至少 5 位数字。')
    if (!supplierName || supplierName.length > 200) errors.push(prefix + '供应商名称必填，最多 200 字。')
    if (names.has(supplierName)) errors.push(prefix + '供应商名称在文件中重复。')
    names.add(supplierName)
    const byId = people.filter((person) => person.unionId === purchaser)
    const matches = byId.length ? byId : people.filter((person) => person.name.trim() === purchaser)
    if (!purchaser || !matches.length) errors.push(prefix + '采购员须填写在职采购员或超管的完整姓名（或 union_id）。')
    else if (matches.length !== 1) errors.push(prefix + '采购员重名，请填写对应 union_id。')
    else {
      const normalized = { ...row, supplierName, purchaser, purchaserUnionId: matches[0]!.unionId } as ResolvedSupplierImportRow
      if (supplierCode) normalized.supplierCode = supplierCode
      else delete normalized.supplierCode
      resolved.push(normalized)
    }
  }
  if (errors.length) throw new Error(errors.slice(0, 10).join('\n') + (errors.length > 10 ? '\n另有 ' + (errors.length - 10) + ' 项错误。' : ''))
  return resolved
}
