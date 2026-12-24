import type { PoolClient } from 'pg'
import { isTestRecord, testRecordPurchaserUnionId } from '../../shared/test-records.js'
import { displayProductionOrderType, payloadFields } from './new-quote-fields.js'
import { applyDesignSampleLaborMatch, findLatestDesignSampleLabor, matchedSupplierName } from './design-sample-labor-match.js'

type Queryable = Pick<PoolClient, 'query'>

/** Run only after the new target's roster and isolation triggers have finished. */
export async function matchLocalLaborSample(client: Queryable, input: {
  productionQuoteId: string; sku: string | null; salespersonUnionId: string | null; orderType: unknown; material: string | null
}) {
  if (displayProductionOrderType(input.orderType) !== '大货' || !input.sku || !input.salespersonUnionId
    || /不锈钢/i.test((input.material ?? '').replace(/\s+/g, ''))) return null
  const load = () => client.query<{ payload: Record<string, unknown>; supplier_name: string | null; purchaser_union_id: string | null }>(
    'SELECT payload, supplier_name, purchaser_union_id FROM production_quotes WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [input.productionQuoteId],
  )
  const target = (await load()).rows[0]
  if (!target) throw new Error('local_labor_record_create_failed')
  const recordScope = isTestRecord(target) ? 'test' : 'regular'
  const match = await findLatestDesignSampleLabor(client, { ...input, purchaserUnionId: testRecordPurchaserUnionId(target), recordScope })
  if (!match) return null
  await client.query('SAVEPOINT local_labor_sample')
  const fields = applyDesignSampleLaborMatch(payloadFields(target.payload), match)
  const supplierName = matchedSupplierName(fields, target.supplier_name ?? '')
  const source = target.payload.source && typeof target.payload.source === 'object' ? target.payload.source : {}
  const payload = { ...target.payload, fields, source: {
    ...source, design_sample_match: {
      labor_id: match.sampleLaborId, production_quote_id: match.sampleProductionQuoteId, approved_at: match.approvedAt,
    },
  } }
  await client.query('UPDATE production_quotes SET payload = $2, supplier_name = $3 WHERE id = $1', [input.productionQuoteId, payload, supplierName])
  // A copied supplier can itself change the purchaser through the existing
  // roster trigger. Inspect the actual final row before using any sample price.
  const final = (await load()).rows[0]
  if (!final || isTestRecord(final) !== (recordScope === 'test')) {
    await client.query('ROLLBACK TO SAVEPOINT local_labor_sample')
    await client.query('RELEASE SAVEPOINT local_labor_sample')
    return null
  }
  await client.query('RELEASE SAVEPOINT local_labor_sample')
  return { match, payload: final.payload, fields: payloadFields(final.payload), supplierName: final.supplier_name ?? supplierName }
}
