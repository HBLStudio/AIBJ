const skuCollator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })

export function compareContractExportSkus(left: string, right: string): number {
  const leftSku = left.trim()
  const rightSku = right.trim()
  if (!leftSku || !rightSku) return Number(!leftSku) - Number(!rightSku)
  return skuCollator.compare(leftSku, rightSku)
}
