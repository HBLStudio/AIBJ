import type { ExportGuide } from './types'
import { quotationGuide, laborReaderGuide, laborDetailGuide } from './quotationLaborGuides'
import { supplierContractGuides, purchaseGuides } from './contractGuides'
import { inventoryGuide, archiveGuide } from './inventoryArchiveGuides'

export const exportGuides: ExportGuide[] = [quotationGuide, inventoryGuide, laborReaderGuide, laborDetailGuide, ...supplierContractGuides, ...purchaseGuides, archiveGuide]

export const exportGuideCategories = [...new Set(exportGuides.map((guide) => guide.category))]

export function filterExportGuides(query: string, category = '全部') {
  const terms = query.normalize('NFKC').toLocaleLowerCase().trim().split(/\s+/).filter(Boolean)
  return exportGuides.filter((guide) => {
    if (category !== '全部' && guide.category !== category) return false
    const content = JSON.stringify(guide).normalize('NFKC').toLocaleLowerCase()
    return terms.every((term) => content.includes(term))
  })
}
