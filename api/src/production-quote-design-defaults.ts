import type { Pool } from 'pg'

/** Inspect assigned identities, including when the designer is working as sales. */
export async function productionQuoteCreatorMode(pool: Pool, unionId: string) {
  const result = await pool.query<{ gray_enabled: boolean; is_design_developer: boolean }>(
    `SELECT gray_enabled, EXISTS (
       SELECT 1 FROM role_assignments ra JOIN roles r ON r.id = ra.role_id
        WHERE ra.user_id = u.id AND ra.is_active = true AND r.code = 'design_dev'
     ) AS is_design_developer
       FROM users u WHERE u.feishu_union_id = $1 AND u.is_active = true`,
    [unionId],
  )
  return {
    localFlow: result.rows[0]?.gray_enabled === true,
    designDeveloper: result.rows[0]?.gray_enabled === true && result.rows[0]?.is_design_developer === true,
  }
}

/** Starts persistent source synchronization; replay never reapplies stale input. */
export function productionQuoteDesignDefaults<T>(input: { sku: string; productionRequirements: string; cadImages: T[] }) {
  return {
    designSourceSync: true,
    followerSku: input.sku,
    followerRequirements: input.productionRequirements,
    finalConfirmationImages: input.cadImages.map(image => structuredClone(image)),
  }
}
