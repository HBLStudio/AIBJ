import type { DocumentDirection, DocumentKind } from '../../shared/document-relationships.js'

const uuid = (expression: string) => `CASE WHEN ${expression} ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN (${expression})::uuid END`
const productionLink = `(pq.production_order_id = po.id OR (pq.production_order_id IS NULL AND pq.production_record_id = po.feishu_record_id))`
const skipsLabor = `(CASE WHEN po.payload->>'skipLaborConfirmation' = 'true' THEN true WHEN po.payload->>'skipLaborConfirmation' = 'false' THEN false ELSE COALESCE(po.payload->>'laborFlow' IN ('直接合同下单', '否'), false) END)`
const linkedQuote = `NULLIF(BTRIM(COALESCE(pq.payload #>> '{fields,关联报价ID,0,text}', pq.payload #>> '{fields,关联报价ID,0}', pq.payload #>> '{fields,关联报价ID}')), '')`

type Edge = {
  from: DocumentKind
  to: DocumentKind
  source: string
  target: string
  fromSql: string
  relation: string
  condition?: string
  sourceLookup?: string
}

const edges: Edge[] = [
  { from: 'quotation', to: 'quotation', source: uuid("audit.after_value->>'sourceQuoteId'"), sourceLookup: "audit.after_value->>'sourceQuoteId' = $1::uuid::text", target: 'audit.entity_id', fromSql: 'audit_logs audit', relation: "'quote_copy'", condition: "audit.action = 'quote.copy' AND audit.entity_type = 'quote'" },
  { from: 'quotation', to: 'quotation', source: 'draft.source_quote_id', target: 'draft.target_quote_id', fromSql: 'quote_sync_drafts draft', relation: "'quote_sync'", condition: 'draft.applied_at IS NOT NULL AND draft.source_quote_id IS NOT NULL' },
  { from: 'labor', to: 'quotation', source: 'draft.source_labor_id', target: 'draft.target_quote_id', fromSql: 'quote_sync_drafts draft', relation: "'labor_quote_sync'", condition: 'draft.applied_at IS NOT NULL AND draft.source_labor_id IS NOT NULL' },
  { from: 'quotation', to: 'production', source: 'po.quote_id', target: 'po.id', fromSql: 'production_orders po', relation: "'quote_order'", condition: 'po.source_production_order_id IS NULL AND po.source_production_quote_id IS NULL' },
  {
    from: 'production', to: 'production', source: 'po.source_production_order_id', target: 'po.id', fromSql: 'production_orders po',
    relation: `CASE WHEN po.create_method = 'sample_to_bulk' THEN 'production_bulk'
      WHEN po.create_method = 'price_increase' THEN 'production_increase'
      WHEN po.payload->>'resubmittedFrom' = po.source_production_order_id::text THEN 'production_resubmit'
      ELSE 'production_derived' END`,
  },
  {
    from: 'quotation', to: 'labor', source: 'q.id', target: 'l.id', relation: "'related_quote'",
    fromSql: `labor_fee_confirmations l JOIN production_quotes pq ON pq.id = l.production_quote_id
      JOIN quotes q ON (q.feishu_record_id = ${linkedQuote} OR (${linkedQuote} IS NULL AND q.id = l.quote_id))`,
    condition: 'l.deleted_at IS NULL AND pq.deleted_at IS NULL',
  },
  {
    from: 'production', to: 'labor', source: 'po.id', target: 'l.id', relation: "'production_labor'",
    fromSql: `production_orders po JOIN production_quotes pq ON ${productionLink}
      JOIN labor_fee_confirmations l ON l.production_quote_id = pq.id`, condition: `pq.deleted_at IS NULL AND NOT ${skipsLabor}`,
  },
  {
    from: 'labor', to: 'production', source: 'l.id', target: 'po.id', relation: "'labor_production_increase'",
    fromSql: 'production_orders po JOIN labor_fee_confirmations l ON l.production_quote_id = po.source_production_quote_id',
    condition: "po.create_method = 'price_increase' AND l.deleted_at IS NULL",
  },
  {
    from: 'labor', to: 'labor', source: 'original.id', target: 'derived.id', relation: "'labor_increase'",
    fromSql: `production_quotes pq JOIN labor_fee_confirmations derived ON derived.production_quote_id = pq.id
      JOIN labor_fee_confirmations original ON original.production_quote_id = pq.source_production_quote_id`,
    condition: 'pq.deleted_at IS NULL AND original.deleted_at IS NULL AND derived.deleted_at IS NULL',
  },
  {
    from: 'labor', to: 'labor', source: uuid("saved.after_value->>'syncSourceId'"), target: 'saved.labor_fee_confirmation_id',
    sourceLookup: "saved.after_value->>'syncSourceId' = $1::uuid::text",
    fromSql: 'labor_save_records saved', relation: "'labor_sync'",
    condition: "saved.action = 'labor.detail.save' AND saved.after_value ? 'syncSourceId'",
  },
  {
    from: 'labor', to: 'contract', source: 'l.id', target: 'c.id', relation: "'labor_contract'",
    fromSql: `supplier_contracts c JOIN labor_fee_confirmations l ON l.production_quote_id = c.production_quote_id
      JOIN production_quotes pq ON pq.id = c.production_quote_id
      LEFT JOIN production_orders po ON ${productionLink} AND po.deleted_at IS NULL`, condition: `NOT ${skipsLabor}`,
  },
  {
    from: 'production', to: 'contract', source: 'po.id', target: 'c.id', relation: "'production_contract'",
    fromSql: `production_orders po JOIN production_quotes pq ON ${productionLink}
      JOIN supplier_contracts c ON c.production_quote_id = pq.id`, condition: `pq.deleted_at IS NULL AND ${skipsLabor}`,
  },
]

export function documentEdgesSql(kind: DocumentKind, direction: DocumentDirection, id = '$1::uuid') {
  const upstream = direction === 'upstream'
  const selected = edges.filter((edge) => (upstream ? edge.to : edge.from) === kind)
  if (!selected.length) return 'SELECT NULL::text AS kind, NULL::uuid AS id, NULL::text AS relation WHERE FALSE'
  return selected.map((edge) => {
    const pivot = !upstream && edge.sourceLookup ? edge.sourceLookup.replace('$1::uuid', `(${id})`) : `${upstream ? edge.target : edge.source} = ${id}`
    const other = upstream ? edge.source : edge.target
    const otherKind = upstream ? edge.from : edge.to
    return `SELECT '${otherKind}' AS kind, ${other} AS id, ${edge.relation} AS relation FROM ${edge.fromSql}
      WHERE ${pivot}${edge.condition ? ` AND (${edge.condition})` : ''}${otherKind === kind ? ` AND ${other} <> ${id}` : ''}`
  }).join('\nUNION ALL\n')
}
