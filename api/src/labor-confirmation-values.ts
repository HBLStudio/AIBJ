// A saved confirmation column, including an explicit clear, is authoritative.
// Older records without a saved marker retain their existing compatibility source.
export function laborConfirmationFallback(fields: Record<string, unknown>, field: '最终价格' | '最终版费') {
  if (Object.hasOwn(fields, field)) return null
  return fields[field === '最终价格' ? '工费' : '给供应商的版费']
}
