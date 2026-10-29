import { MATERIAL_OPTIONS, STORED_STEEL_MATERIAL_PATTERN } from '../../shared/quote-product-options.js'

/** Keep list filtering consistent with normalizeStoredMaterial, without changing stored payloads. */
export function storedMaterialSql(expression: string) {
  const options = MATERIAL_OPTIONS.map(value => "'" + value + "'").join(', ')
  const raw = 'BTRIM(COALESCE(' + expression + ", ''))"
  const stripped = 'regexp_replace(' + raw + ", '(银|金)$', '')"
  const compact = 'regexp_replace(' + raw + ", '[[:space:]]+', '', 'g')"
  return '(CASE WHEN ' + raw + ' IN (' + options + ') THEN ' + raw
    + ' WHEN ' + stripped + ' IN (' + options + ') THEN ' + stripped
    + ' WHEN ' + compact + " ~* '" + STORED_STEEL_MATERIAL_PATTERN + "' THEN '不锈钢'"
    + ' ELSE ' + raw + ' END)'
}
