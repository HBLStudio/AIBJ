/** Only remove grouping explicitly described by the spreadsheet clipboard. */
export function productionClipboardDisplayNumber(value: string, sourceStyle: string, cellFormat = '', textCell = false) {
  if (textCell || /@|date|yy|dd|hh/i.test(cellFormat)) return undefined
  const separator = (kind: string) => {
    const match = new RegExp('mso-displayed-' + kind + '-separator\\s*:\\s*["\']([^"\']+)["\']', 'i').exec(sourceStyle)
    return match?.[1]?.replace(/\\([.,])/g, '$1')
  }
  const decimal = separator('decimal'); const grouping = separator('thousand')
  if (!decimal || !grouping || decimal === grouping || !['.', ','].includes(decimal) || !['.', ','].includes(grouping) || !value.includes(grouping)) return undefined
  const escape = (text: string) => text === '.' ? '\\.' : ','
  if (!new RegExp('^[-+]?\\d{1,3}(?:' + escape(grouping) + '\\d{3})+(?:' + escape(decimal) + '\\d+)?$').test(value)) return undefined
  return value.split(grouping).join('').replace(decimal, '.')
}
