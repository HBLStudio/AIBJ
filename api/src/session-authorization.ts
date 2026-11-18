import type { Pool } from 'pg'

type Queryable = Pick<Pool, 'query'>

/** Keep the real qualification in the same statement that reads simulated permissions. */
export function currentSuperAdminSql(userId: string) {
  return `EXISTS (
    SELECT 1 FROM role_assignments simulation_ra
    JOIN roles simulation_r ON simulation_r.id = simulation_ra.role_id AND simulation_r.code = 'super_admin'
    JOIN users simulation_user ON simulation_user.id = simulation_ra.user_id AND simulation_user.is_active = true
    WHERE simulation_ra.user_id = ${userId} AND simulation_ra.is_active = true)`
}

export async function hasCurrentSuperAdminRole(pool: Queryable, userId: string | null) {
  if (!userId) return false
  const result = await pool.query(`SELECT 1 AS current_super_admin WHERE ${currentSuperAdminSql('$1')}`, [userId])
  return result.rows.length > 0
}
