import type { PoolClient } from 'pg'
import { insertDesignDevSupplierNote } from './design-dev-inbound.js'

/** Initial amounts follow the existing Excel entry mapping; they never approve the labor record. */
export async function initializeCreationLaborData(client: Pick<PoolClient, 'query'>, laborId: string | null, input: {
  creationRole: 'sales' | 'design_dev' | 'quoter'; supplierUnitPrice: string; confirmedLaborFee: string
  supplierNote: string; gramWeight: string; castingWeight: string; creatorUnionId: string
}) {
  if (!laborId) throw new Error('production_order_labor_missing')
  const rawPrice = input.creationRole === 'design_dev' ? input.supplierUnitPrice : input.confirmedLaborFee
  if (rawPrice !== '') await client.query('UPDATE labor_fee_confirmations SET final_price = $2 WHERE id = $1', [laborId, Number(rawPrice)])
  if (input.creationRole === 'design_dev') await insertDesignDevSupplierNote(client, laborId, {
    origin: 'design_dev', remark: input.supplierNote, handlerUnionId: input.creatorUnionId,
    gramWeight: input.gramWeight, castingWeight: null, unitPrice: null, material: null, style: null,
  })
}
