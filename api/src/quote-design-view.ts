import { personUnionIdSql } from './quote-store-records.js'

/** Membership follows the quotation's assigned salesperson, never its creator. */
export function quoteDesignSalespersonSql(quoteAlias = 'q') {
  return `EXISTS (
    SELECT 1 FROM users design_salesperson
    JOIN role_assignments design_assignment ON design_assignment.user_id = design_salesperson.id
    JOIN roles design_role ON design_role.id = design_assignment.role_id
    WHERE design_salesperson.feishu_union_id = ${personUnionIdSql('业务员', quoteAlias)}
      AND design_salesperson.is_active = true
      AND design_assignment.is_active = true
      AND design_role.code = 'design_dev'
  )`
}
