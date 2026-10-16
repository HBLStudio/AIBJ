import { K_GOLD_PLAIN_CHAIN_TABLE } from '../../shared/reference-config.js'
import { isGoldMaterial } from '../../shared/quote-calculation.js'
import {
  isPlainChainStyle,
  normalizeKGoldPlainChainSku,
  snapshotKGoldPlainChainMatch,
  type KGoldPlainChainSnapshot,
} from '../../shared/k-gold-plain-chain.js'
import { createLogger } from '../../shared/logger.js'

const log = createLogger('k-gold-plain-chain-match')

type Queryable = {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }>
}

export function isKGoldPlainChainCatalogProduct(product: { material?: string; style?: string }) {
  return isPlainChainStyle(product.style) && isGoldMaterial(String(product.material ?? ''))
}

export function productMayUseKGoldPlainChainCatalog(product: { material?: string; style?: string; sku?: string }) {
  return isKGoldPlainChainCatalogProduct(product) && Boolean(normalizeKGoldPlainChainSku(product.sku))
}

export async function lookupKGoldPlainChainMatches(
  client: Queryable,
  products: Array<{ material?: string; style?: string; sku?: string }>,
): Promise<Map<string, KGoldPlainChainSnapshot>> {
  const skus = [...new Set(
    products
      .filter((product) => productMayUseKGoldPlainChainCatalog(product))
      .map((product) => normalizeKGoldPlainChainSku(product.sku))
      .filter(Boolean),
  )]
  if (!skus.length) return new Map()
  try {
    const result = await client.query(
      `SELECT business_id, payload
         FROM reference_records
        WHERE category = $1
          AND deleted_at IS NULL
          AND lower(btrim(payload #>> '{fields,SKU}')) = ANY($2::text[])
        ORDER BY business_id`,
      [K_GOLD_PLAIN_CHAIN_TABLE, skus],
    )
    const matches = new Map<string, KGoldPlainChainSnapshot>()
    for (const row of result.rows) {
      const snapshot = snapshotKGoldPlainChainMatch(row)
      if (!snapshot) continue
      const key = normalizeKGoldPlainChainSku(snapshot.sku)
      if (!key || matches.has(key)) continue
      matches.set(key, snapshot)
    }
    return matches
  } catch (error) {
    log.warn('lookup failed, falling through to AI recognition', {
      error: error instanceof Error ? error.message : String(error),
    })
    return new Map()
  }
}

export async function lookupKGoldPlainChainByBusinessId(
  client: Queryable,
  businessId: string,
): Promise<KGoldPlainChainSnapshot | null> {
  const id = businessId.trim()
  if (!id) return null
  const result = await client.query(
    `SELECT business_id, payload
       FROM reference_records
      WHERE category = $1
        AND business_id = $2
        AND deleted_at IS NULL
      LIMIT 1`,
    [K_GOLD_PLAIN_CHAIN_TABLE, id],
  )
  const row = result.rows[0]
  return row ? snapshotKGoldPlainChainMatch(row) : null
}
