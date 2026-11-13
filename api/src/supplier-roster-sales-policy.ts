// Read current assignments rather than trusting a selected work identity.
export function activeSalesAssignmentSql(userIdSql: string) {
  return `EXISTS (SELECT 1 FROM role_assignments ra JOIN roles r ON r.id = ra.role_id
    WHERE ra.user_id = ${userIdSql} AND ra.is_active = true AND r.code = 'sales')`
}

// Real active administrators keep their existing grants even if they also sell.
// This exception does not confer table rights or override a sales role preview.
export function supplierRosterSalesBlockedSql(userIdSql: string) {
  return `(${activeSalesAssignmentSql(userIdSql)} AND NOT EXISTS (
    SELECT 1 FROM role_assignments admin_ra JOIN roles admin_r ON admin_r.id = admin_ra.role_id
    WHERE admin_ra.user_id = ${userIdSql} AND admin_ra.is_active = true AND admin_r.code = 'super_admin'))`
}

// Historic inbox items must follow the same account restriction as new grants.
export function supplierRosterNoticeVisibleSql(typeSql: string, recipientSql: string) {
  return `(${typeSql} NOT IN ('supplier.roster.duplicates', 'supplier.roster.purchaser_departed')
    OR NOT EXISTS (SELECT 1 FROM users roster_recipient WHERE roster_recipient.feishu_union_id = ${recipientSql}
      AND ${supplierRosterSalesBlockedSql('roster_recipient.id')}))`
}
