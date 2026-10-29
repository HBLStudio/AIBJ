import { parseSelectionTsv } from './dataWorkspaceSelection'
import type { ProductionCellRange } from './productionCellSelection'
import { productionCellEditor, productionCellInputValue, productionCellPatch, type ProductionTableAccess } from './productionTableEditing'
import type { ProductionFillTarget } from './productionTableFill'
import { productionFieldById, type ProductionListRecord } from './productionWorkspaceTypes'

export type ProductionPasteIssue = { sourceRow: number; sourceColumn: number; targetRow: number; recordLabel: string; fieldLabel: string; reason: string }

export function isProductionGridPaste(text: string, html: string, multilineEditor: boolean) {
  if (/<table[\s>]/i.test(html)) return true
  return multilineEditor ? text.includes('\t') : /[\t\r\n]/.test(text)
}

export function planProductionCellPaste(range: ProductionCellRange | null, records: ProductionListRecord[], fields: string[], text: string, access: ProductionTableAccess, readValue = productionCellInputValue, hasConflict?: (target: ProductionFillTarget) => boolean) {
  if (!range) return null
  const rowA = records.findIndex((record) => record.id === range.anchor.row)
  const rowB = records.findIndex((record) => record.id === range.focus.row)
  const colA = fields.indexOf(range.anchor.field)
  const colB = fields.indexOf(range.focus.field)
  if (Math.min(rowA, rowB, colA, colB) < 0) return null
  const grid = text === '' ? [['']] : parseSelectionTsv(text)
  if (grid.length > 200) throw new Error('一次最多粘贴 200 行。')
  if (grid.reduce((count, line) => count + line.length, 0) > 10000) throw new Error('一次最多粘贴 10000 个单元格。')
  if (!grid.length) return null
  const rowStart = Math.min(rowA, rowB)
  const colStart = Math.min(colA, colB)
  const targets: ProductionFillTarget[] = []
  const issues: ProductionPasteIssue[] = []
  let skipped = 0
  let unchanged = 0
  for (const [rowOffset, values] of grid.entries()) {
    for (const [colOffset, raw] of values.entries()) {
      const record = records[rowStart + rowOffset]
      const field = fields[colStart + colOffset]
      const editor = record && field ? productionCellEditor(field, record, access) : null
      const issue = (reason: string) => { skipped++; issues.push({ sourceRow: rowOffset + 1, sourceColumn: colOffset + 1, targetRow: rowStart + rowOffset + 1, recordLabel: record?.businessId || record?.sku || record?.id || '当前页外', fieldLabel: field ? productionFieldById.get(field)?.label ?? field : '可见列外', reason }) }
      if (!record || !field || !editor) { issue(!record ? '超出当前页，不跨页写入' : !field ? '超出当前可见列' : '当前角色或流程状态下只读'); continue }
      const label = productionFieldById.get(field)?.label ?? field
      let value = raw
      if (editor.kind === 'select' && !editor.options?.includes(value) && editor.optionLabels) {
        const matches = editor.options?.filter((option) => editor.optionLabels?.[option] === value) ?? []
        if (matches.length === 1) value = matches[0]!
      }
      try { productionCellPatch(editor, value) } catch (reason) {
        throw new Error('粘贴第 ' + (rowOffset + 1) + ' 行「' + label + '」：' + (reason instanceof Error ? reason.message : '内容无效。'))
      }
      const target = { record, field, label, editor, value }
      if (hasConflict?.(target)) { issue('同一业务字段的其他列已有未保存修改'); continue }
      if (readValue(field, record).trim() === value.trim()) { unchanged++; continue }
      targets.push(target)
    }
  }
  const rowEnd = Math.min(records.length - 1, rowStart + grid.length - 1)
  const colEnd = Math.min(fields.length - 1, colStart + Math.max(...grid.map((line) => line.length)) - 1)
  return { targets, skipped, unchanged, issues, range: { anchor: { row: records[rowStart]!.id, field: fields[colStart]! }, focus: { row: records[rowEnd]!.id, field: fields[colEnd]! } } }
}
