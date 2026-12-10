import type { LaborQueryRow } from './labor-workspace-access.js'
import { payloadFields } from './new-quote-fields.js'

type DirectDesignDevLaborSource = Pick<LaborQueryRow,
  'production_source_origin' | 'fields' | 'feishu_record_id' | 'legacy_labor_id' | 'production_record_id' | 'labor_type'>

export function isDirectDesignDevLaborSkuEditableEntry(row: DirectDesignDevLaborSource) {
  return row.production_source_origin === 'local_labor_entry'
    && payloadFields(row.fields).建单身份 === 'design_dev'
    && !row.feishu_record_id && !row.legacy_labor_id && !row.production_record_id
    && row.labor_type !== '涨价工费'
}

export function isDirectDesignDevLaborEntry(row: DirectDesignDevLaborSource) {
  return isDirectDesignDevLaborSkuEditableEntry(row) && row.labor_type === '原始工费'
}
