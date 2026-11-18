import { parseProductionClipboardData, validateProductionClipboardSize, type ProductionClipboardData } from './productionClipboardData'
import type { ProductionCellRange } from './productionCellSelection'
import { productionCellEditor, productionCellInputValue, productionCellPatch, type ProductionTableAccess } from './productionTableEditing'
import type { ProductionFillTarget } from './productionTableFill'
import { productionFieldById, type ProductionListRecord } from './productionWorkspaceTypes'
import { productionTableAttachmentSlots, productionTableReadOnlyReason, productionTableUploadSlot } from './productionTableFieldPolicy'
import type { ProductionImagePasteTarget } from './productionAttachmentPaste'

export type ProductionPasteIssue = { sourceRow: number; sourceColumn: number; targetRow: number; recordLabel: string; fieldLabel: string; reason: string }
export type ProductionPasteNormalization = ProductionPasteIssue & { before: string; after: string }

export function isProductionGridPaste(text: string, html: string, multilineEditor: boolean) {
  if (/<table[\s>]/i.test(html)) return true
  return multilineEditor ? text.includes('\t') : /[\t\r\n]/.test(text)
}

export function planProductionCellPaste(range: ProductionCellRange | null, records: ProductionListRecord[], fields: string[], source: string | string[][] | ProductionClipboardData, access: ProductionTableAccess, readValue = productionCellInputValue, hasConflict?: (target: ProductionFillTarget) => boolean | string) {
  if (!range) return null
  const rowA = records.findIndex((record) => record.id === range.anchor.row)
  const rowB = records.findIndex((record) => record.id === range.focus.row)
  const colA = fields.indexOf(range.anchor.field)
  const colB = fields.indexOf(range.focus.field)
  if (Math.min(rowA, rowB, colA, colB) < 0) return null
  const data: ProductionClipboardData = typeof source === 'string' ? parseProductionClipboardData(source) : Array.isArray(source) ? { cells: source } : source
  let grid = data.cells
  let numbers = data.numbers
  const scalar = grid.length === 1 && grid[0]!.length === 1
  const unsupported = new Map(data.unsupported?.map((cell) => [cell.row + ':' + cell.column, cell.reason]))
  if (grid.length === 1 && grid[0]!.length === 1) {
    const value = grid[0]![0]!
    const numeric = numbers?.[0]?.[0]
    grid = Array.from({ length: Math.abs(rowB - rowA) + 1 }, () => Array.from({ length: Math.abs(colB - colA) + 1 }, () => value))
    numbers = grid.map((row) => row.map(() => numeric))
  }
  validateProductionClipboardSize(grid)
  if (!grid.length) return null
  const rowStart = Math.min(rowA, rowB)
  const colStart = Math.min(colA, colB)
  const targets: ProductionFillTarget[] = []
  const imageTargets: ProductionImagePasteTarget[] = []
  const images = new Map(data.images?.map((image) => [image.row + ':' + image.column, image.files]))
  const multiTarget = rowA !== rowB || colA !== colB
  const issues: ProductionPasteIssue[] = []
  const normalizations: ProductionPasteNormalization[] = []
  const businessFields = new Set<string>()
  let skipped = 0
  let unchanged = 0
  for (const [rowOffset, values] of grid.entries()) {
    for (const [colOffset, raw] of values.entries()) {
      const record = records[rowStart + rowOffset]
      const field = fields[colStart + colOffset]
      const editor = record && field ? productionCellEditor(field, record, access) : null
      const issue = (reason: string) => { skipped++; issues.push({ sourceRow: rowOffset + 1, sourceColumn: colOffset + 1, targetRow: rowStart + rowOffset + 1, recordLabel: record?.businessId || record?.sku || record?.id || '当前页外', fieldLabel: field ? productionFieldById.get(field)?.label ?? field : '可见列外', reason }) }
      const unsupportedReason = unsupported.get(scalar ? '0:0' : rowOffset + ':' + colOffset)
      const imageFiles = images.get(scalar ? '0:0' : rowOffset + ':' + colOffset)
      const hasTextValue = raw.trim().length > 0
      const attachmentField = Boolean(field && field in productionTableAttachmentSlots)
      if (imageFiles?.length) {
        if (scalar && (rowOffset || colOffset)) { issue('单张图片不自动铺满选区，已保留此格原内容'); continue }
        const slot = record && field ? productionTableUploadSlot(field, record, access) : null
        if (!hasTextValue || attachmentField) {
          if (!record || !field || !slot) {
            const label = field ? productionFieldById.get(field)?.label ?? field : '当前字段'
            issue(!record ? '超出当前页，不跨页写入' : !field ? '超出当前可见列' : attachmentField
              ? productionTableReadOnlyReason(field, record)
              : `当前字段「${label}」不支持图片粘贴；请将图片粘贴到附件字段，或复制文字。`)
            continue
          }
          if (!['productImages', 'customerLogos', 'cadImages', 'finalConfirmationImages', 'dxfFiles'].includes(slot)) { issue('当前列不支持图片粘贴'); continue }
          imageTargets.push({ record, field, label: productionFieldById.get(field)?.label ?? field, slot, files: imageFiles, mode: scalar && !multiTarget ? data.imageMode ?? 'replace' : 'replace' })
          continue
        }
      }
      if (unsupportedReason && (!hasTextValue || attachmentField)) { issue(unsupportedReason); continue }
      if (record && field && field in productionTableAttachmentSlots) {
        issue(productionTableUploadSlot(field, record, access)
          ? '本次剪贴板没有可读取的图片或附件；请复制图片内容后重新粘贴，或点击添加上传。原内容已保留。'
          : productionTableReadOnlyReason(field, record))
        continue
      }
      if (!record || !field || !editor) { issue(!record ? '超出当前页，不跨页写入' : !field ? '超出当前可见列' : '当前角色或流程状态下只读'); continue }
      const label = productionFieldById.get(field)?.label ?? field
      let value = editor.kind === 'number' ? numbers?.[rowOffset]?.[colOffset] ?? raw : raw
      if (editor.kind === 'number' && Number.isInteger(Number(value)) && !Number.isSafeInteger(Number(value))) throw new Error('粘贴第 ' + (rowOffset + 1) + ' 行「' + label + '」：数字超出安全整数精度，编号请放在文本列。')
      const normalized = value.trim()
      if (value !== raw || normalized !== value) normalizations.push({ sourceRow: rowOffset + 1, sourceColumn: colOffset + 1, targetRow: rowStart + rowOffset + 1, recordLabel: record.businessId || record.sku || record.id, fieldLabel: label, before: raw, after: normalized, reason: value !== raw ? data.numberSources?.[scalar ? 0 : rowOffset]?.[scalar ? 0 : colOffset] === 'display' ? '按剪贴板明确的分隔符转换显示数值；源未提供未舍入原值' : '数字列使用剪贴板原值，去除显示格式' : '按现有保存规则去除首尾空白' })
      value = normalized
      if (editor.kind === 'select' && !editor.options?.includes(value) && editor.optionLabels) {
        const matches = editor.options?.filter((option) => editor.optionLabels?.[option] === value) ?? []
        if (matches.length === 1) value = matches[0]!
      }
      try { productionCellPatch(editor, value) } catch (reason) {
        throw new Error('粘贴第 ' + (rowOffset + 1) + ' 行「' + label + '」：' + (reason instanceof Error ? reason.message : '内容无效。') + '（源第 ' + (colOffset + 1) + ' 列，目标第 ' + (rowStart + rowOffset + 1) + ' 行）')
      }
      const target = { record, field, label, editor, value }
      const conflict = hasConflict?.(target)
      if (conflict) { issue(typeof conflict === 'string' ? conflict : '同一业务字段的其他列已有未保存修改'); continue }
      const businessKey = record.id + ':' + editor.endpoint + ':' + editor.key
      if (businessFields.has(businessKey)) { issue('同一业务字段在本次粘贴中重复出现，仅处理前一列'); continue }
      businessFields.add(businessKey)
      if (readValue(field, record).trim() === value.trim()) { unchanged++; continue }
      targets.push(target)
    }
  }
  const rowEnd = Math.min(records.length - 1, rowStart + grid.length - 1)
  const colEnd = Math.min(fields.length - 1, colStart + Math.max(...grid.map((line) => line.length)) - 1)
  return { targets, imageTargets, skipped, unchanged, issues, normalizations, range: { anchor: { row: records[rowStart]!.id, field: fields[colStart]! }, focus: { row: records[rowEnd]!.id, field: fields[colEnd]! } } }
}
