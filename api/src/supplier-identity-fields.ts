import { SUPPLIER_ROSTER_CODE_FIELD, SUPPLIER_ROSTER_TABLE } from '../../shared/reference-config.js'
import { scalarReferenceValue } from '../../shared/reference-data-fields.js'
import { ReferenceDataError } from './reference-data-error.js'

/** The code is allocated by the database, never supplied by a reference editor. */
export function assertSupplierCodeUnchanged(
  category: string,
  incoming: Record<string, unknown>,
  current?: Record<string, unknown>,
) {
  if (category !== SUPPLIER_ROSTER_TABLE || !Object.hasOwn(incoming, SUPPLIER_ROSTER_CODE_FIELD)) return
  const supplied = scalarReferenceValue(incoming[SUPPLIER_ROSTER_CODE_FIELD])
  const saved = scalarReferenceValue(current?.[SUPPLIER_ROSTER_CODE_FIELD])
  if (current ? supplied !== saved : Boolean(supplied)) {
    throw new ReferenceDataError('reference_supplier_code_immutable', 400)
  }
}
