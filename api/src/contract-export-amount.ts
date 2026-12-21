import type { ContractExportRecord } from './contract-export-workbook.js'

export function supplierContractLineAmount(record: ContractExportRecord): number | '' {
  if (record.quantity === '') return ''
  const sampleFee = typeof record.sampleFee === 'number' ? record.sampleFee : 0
  return record.quantity * record.laborFee + sampleFee + record.versionFee
}
