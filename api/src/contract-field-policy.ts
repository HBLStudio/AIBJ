import crypto from 'node:crypto'
import type { LaborQueryRow } from './labor-workspace-access.js'

// Contract has no separate editable product record. Approved requirements and
// confirmed amounts are maintained through the exact linked labor transaction.
// Product data, people, attachments and calculation inputs retain their original
// quotation/labor/production maintenance paths; do not save a contract-only copy.
export const CONTRACT_MAINTAINABLE_FIELDS = ['生产要求', '最终价格', '最终版费', '样品费'] as const

export function contractFieldSaveToken(row: Pick<LaborQueryRow, 'fields' | 'final_price' | 'final_plate_fee' | 'sample_fee' | 'labor_status' | 'contract_status' | 'labor_id' | 'production_quote_id' | 'supplier_code'>) {
  return crypto.createHash('sha256').update(JSON.stringify([
    row.production_quote_id, row.labor_id, row.fields, row.final_price, row.final_plate_fee, row.sample_fee ?? null,
    row.labor_status, row.contract_status, row.supplier_code ?? null,
  ])).digest('hex')
}
