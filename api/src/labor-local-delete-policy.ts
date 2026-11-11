import type { LaborQueryRow } from './labor-workspace-access.js'
import { payloadFields } from './new-quote-fields.js'

export function isDirectDesignDevLaborEntry(row: Pick<LaborQueryRow,
  'production_source_origin' | 'fields' | 'feishu_record_id' | 'legacy_labor_id' | 'production_record_id' | 'labor_type'>) {
  return row.production_source_origin === 'local_labor_entry'
    && payloadFields(row.fields).建单身份 === 'design_dev'
    && !row.feishu_record_id && !row.legacy_labor_id && !row.production_record_id
    && row.labor_type === '原始工费'
}
