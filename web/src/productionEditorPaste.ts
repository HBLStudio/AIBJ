export function productionEditorPaste(current: string, start: number | null, end: number | null, text: string, options: { multiline: boolean; numeric: boolean; maxLength: number }) {
  if (!options.multiline && /[\r\n]/.test(text)) throw new Error('单行字段不能插入多行文字；请退出编辑后选中单元格，按区域粘贴。原内容已保留。')
  const from = options.numeric ? 0 : start ?? current.length
  const to = options.numeric ? current.length : end ?? from
  const value = current.slice(0, from) + text + current.slice(to)
  if (options.maxLength > 0 && value.length > options.maxLength) throw new Error('插入后超过此字段的 ' + options.maxLength + ' 字符上限，原内容已保留。')
  if (options.numeric && value.trim() && (!Number.isFinite(Number(value)) || Number(value) < 0)) throw new Error('请输入不小于 0 的有效数字，原内容已保留。')
  if (options.numeric && Number.isInteger(Number(value)) && !Number.isSafeInteger(Number(value))) throw new Error('数字超出安全整数精度，编号请放在文本列。')
  return { value, caret: from + text.length }
}
