import { contractFieldById, contractFieldValue, type ContractListRecord } from './contractTypes'
import { formatBeijingDateTime } from './dateTime'
import { displayWorkspaceSyncStatus } from './workspaceSyncStatus'

export type ContractCellPoint = { row: string; field: string }
export type ContractCellRange = { anchor: ContractCellPoint; focus: ContractCellPoint }

export function contractRangeBounds(range: ContractCellRange | null, rows: ContractListRecord[], fields: string[]) {
  if (!range) return null
  const a = rows.findIndex((record) => record.id === range.anchor.row)
  const b = rows.findIndex((record) => record.id === range.focus.row)
  const x = fields.indexOf(range.anchor.field)
  const y = fields.indexOf(range.focus.field)
  return [a, b, x, y].some((value) => value < 0) ? null : { top: Math.min(a, b), bottom: Math.max(a, b), left: Math.min(x, y), right: Math.max(x, y) }
}

const escape = (value: string) => value.replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]!))
const tsv = (value: string) => /[\t\r\n"]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value

export function contractRangeClipboard(range: ContractCellRange | null, rows: ContractListRecord[], fields: string[]) {
  const bounds = contractRangeBounds(range, rows, fields)
  if (!bounds) return { text: '', html: '' }
  const selectedFields = fields.slice(bounds.left, bounds.right + 1)
  const values = rows.slice(bounds.top, bounds.bottom + 1).map((record) => selectedFields.map((field) => {
    if (field === 'syncStatus') return displayWorkspaceSyncStatus(record.syncStatus)
    if (contractFieldById.get(field)?.type === 'time') return formatBeijingDateTime(contractFieldValue(field, record)) || ''
    return contractFieldValue(field, record)
  }))
  const text = values.map((row) => row.map(tsv).join('\t')).join('\n')
  const html = '<html><body><table>' + values.map((row) => '<tr>' + row.map((value, index) => {
    const numeric = contractFieldById.get(selectedFields[index])?.type === 'number' && /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value)
    const format = numeric ? '0.###############' : '\\@'
    return `<td ${numeric ? `x:num="${escape(value)}"` : 'x:str'} style="white-space:pre-wrap;mso-number-format:&quot;${format}&quot;">${escape(value).replace(/\r?\n/g, '<br style="mso-data-placement:same-cell">')}</td>`
  }).join('') + '</tr>').join('') + '</table></body></html>'
  return { text, html }
}
