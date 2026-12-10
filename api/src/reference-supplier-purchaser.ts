import { SUPPLIER_ROSTER_PURCHASER_FIELD, SUPPLIER_ROSTER_TABLE } from '../../shared/reference-config.js'

export function isSupplierRosterPurchaserColumn(category: string, field: string | null | undefined) {
  return category === SUPPLIER_ROSTER_TABLE && field?.trim() === SUPPLIER_ROSTER_PURCHASER_FIELD
}

export function supplierRosterPurchaserUnionIdSql(payloadExpr = 'payload') {
  const field = `${payloadExpr}->'fields'->'${SUPPLIER_ROSTER_PURCHASER_FIELD}'`
  return `CASE jsonb_typeof(${field})
    WHEN 'string' THEN NULLIF(BTRIM(${field} #>> '{}'), '')
    WHEN 'array' THEN COALESCE(
      NULLIF(BTRIM(${field} #>> '{0,id}'), ''),
      CASE WHEN jsonb_typeof(${field}->0) = 'string' THEN NULLIF(BTRIM(${field} #>> '{0}'), '') ELSE NULL END
    )
    WHEN 'object' THEN NULLIF(BTRIM(${field}->>'id'), '')
    ELSE NULL
  END`
}

function supplierRosterPurchaserInlineNameSql(payloadExpr = 'payload') {
  const field = `${payloadExpr}->'fields'->'${SUPPLIER_ROSTER_PURCHASER_FIELD}'`
  return `CASE jsonb_typeof(${field})
    WHEN 'array' THEN NULLIF(BTRIM(${field} #>> '{0,name}'), '')
    WHEN 'object' THEN NULLIF(BTRIM(${field}->>'name'), '')
    ELSE NULL
  END`
}

export function supplierRosterPurchaserNameSql(payloadExpr = 'payload') {
  const unionIdSql = supplierRosterPurchaserUnionIdSql(payloadExpr)
  const inlineNameSql = supplierRosterPurchaserInlineNameSql(payloadExpr)
  return `COALESCE(
    NULLIF(BTRIM((SELECT u.name FROM users u WHERE u.feishu_union_id = ${unionIdSql} LIMIT 1)), ''),
    ${inlineNameSql},
    ${unionIdSql},
    ''
  )`
}

export function supplierRosterPurchaserNonEmptySql(payloadExpr = 'payload') {
  const unionIdSql = supplierRosterPurchaserUnionIdSql(payloadExpr)
  const inlineNameSql = supplierRosterPurchaserInlineNameSql(payloadExpr)
  return `(${unionIdSql} IS NOT NULL OR ${inlineNameSql} IS NOT NULL)`
}
