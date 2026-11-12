// Account assignments, not the currently selected work identity, determine
// whether a person may receive access to the supplier roster.
export function activeSalesAssignmentSql(userIdSql: string) {
  return `EXISTS (SELECT 1 FROM role_assignments ra JOIN roles r ON r.id = ra.role_id
    WHERE ra.user_id = ${userIdSql} AND ra.is_active = true AND r.code = 'sales')`
}

// Historic inbox items must follow the same account restriction as new grants.
export function supplierRosterNoticeVisibleSql(typeSql: string, recipientSql: string) {
  return `(${typeSql} NOT IN ('supplier.roster.duplicates', 'supplier.roster.purchaser_departed')
    OR NOT EXISTS (SELECT 1 FROM users roster_recipient WHERE roster_recipient.feishu_union_id = ${recipientSql}
      AND ${activeSalesAssignmentSql('roster_recipient.id')}))`
}
