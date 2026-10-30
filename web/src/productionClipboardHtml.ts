import { productionFieldById } from './productionWorkspaceTypes'
import { parseSelectionTsv } from './dataWorkspaceSelection'

export function productionClipboardCopyWarning(text: string) {
  const cells = parseSelectionTsv(text).flat()
  const warnings = []
  if (cells.some((value) => value.includes('\t'))) warnings.push('内容含格内 Tab，Excel/WPS 常规粘贴会将格内 Tab 转为空格，请核对接收结果。')
  if (cells.some((value) => value.startsWith('='))) warnings.push('内容含等号开头的文本；若接收端只保留纯文本，可能按公式解释，请按文本粘贴并核对。')
  return warnings.length ? '已保留原始文字；' + warnings.join('') : null
}

function escape(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character] ?? character))
}

export function productionClipboardHtmlCell(field: string, value: string) {
  const numeric = productionFieldById.get(field)?.type === 'number' && /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/i.test(value)
  const raw = numeric ? ' data-aibj-number="' + escape(value) + '" x:num="' + escape(value) + '"' : ' x:str'
  const format = numeric ? '0.###############' : '\\@'
  return '<td' + raw + ' data-aibj-type="' + (numeric ? 'number' : 'text') + '" style="white-space:pre-wrap;mso-number-format:&quot;' + format + '&quot;">' + escape(value).replace(/\t/g, '&#9;').replace(/\r?\n/g, '<br style="mso-data-placement:same-cell">') + '</td>'
}
