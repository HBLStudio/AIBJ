import type { ProductionWorkflowEventFacts } from '../../shared/production-workflow-events.js'
import { productionCurrentQuoteLateralSql } from './production-order-list-query.js'

/** Only the unique authoritative quote contributes downstream events. */
export function productionWorkflowEventsSql(orderAlias = 'po') {
  return `(WITH event_orders AS (
    SELECT ${orderAlias}.id, ${orderAlias}.feishu_record_id,
           CASE WHEN ${orderAlias}.create_method = 'sample_to_bulk' THEN 'bulk'::text END AS phase
    UNION ALL
    SELECT source.id, source.feishu_record_id, 'sample'::text
      FROM production_orders source
     WHERE ${orderAlias}.create_method = 'sample_to_bulk'
       AND source.id = ${orderAlias}.source_production_order_id AND source.deleted_at IS NULL
  ), event_quotes AS (
    SELECT event_order.*, current_pq.id AS quote_id
      FROM event_orders event_order
      ${productionCurrentQuoteLateralSql('event_order')}
  )
  SELECT COALESCE(json_agg(json_build_object(
    'action', event.action, 'phase', event.phase,
    'actorUnionId', u.feishu_union_id,
    'actorName', COALESCE(u.name, event.acting_as_role, '系统'),
    'actorAvatarUrl', u.avatar_url, 'createdAt', event.created_at,
    'cadResult', COALESCE(event.after_value->>'cad_result', event.after_value->>'cadResult'),
    'sampleResult', COALESCE(event.after_value->>'sample_result', event.after_value->>'sampleResult'),
    'remakeResult', COALESCE(event.after_value->>'remake_result', event.after_value->>'remakeResult'),
    'beforeStatus', event.before_value->>'status',
    'afterStatus', COALESCE(event.after_value->>'workflow_status', event.after_value->>'status')
  ) ORDER BY event.created_at ASC, event.event_id ASC), '[]'::json)
  FROM (
    SELECT a.id AS event_id, a.action, a.actor_id, a.acting_as_role, a.before_value, a.after_value, a.created_at, eo.phase
      FROM event_orders eo JOIN audit_logs a
        ON a.entity_type = 'production_order' AND a.entity_id = eo.id AND a.action LIKE 'production_order.%'
    UNION ALL
    SELECT a.id, a.action, a.actor_id, a.acting_as_role, a.before_value, a.after_value, a.created_at, eq.phase
      FROM event_quotes eq
      JOIN labor_fee_confirmations l ON l.production_quote_id = eq.quote_id
      JOIN audit_logs a ON a.entity_type = 'labor_fee_confirmation' AND a.entity_id = l.id AND a.action = 'labor.approve'
    UNION ALL
    SELECT a.id, a.action, a.actor_id, a.acting_as_role, a.before_value, a.after_value, a.created_at, eq.phase
      FROM event_quotes eq
      JOIN supplier_contracts c ON c.production_quote_id = eq.quote_id AND c.deleted_at IS NULL
      JOIN audit_logs a ON a.entity_type = 'supplier_contract' AND a.entity_id = c.id AND a.action = 'contract.export'
       AND a.before_value->>'status' IN ('未下发', '已变更') AND a.after_value->>'status' = '已下发'
  ) event LEFT JOIN users u ON u.id = event.actor_id)`
}

export function productionSourceSkipLaborSql(orderAlias = 'po') {
  return `(SELECT (CASE WHEN source.payload->>'skipLaborConfirmation' = 'true' THEN true WHEN source.payload->>'skipLaborConfirmation' = 'false' THEN false ELSE COALESCE(source.payload->>'laborFlow' IN ('直接合同下单', '否'), false) END)
    FROM production_orders source
    WHERE ${orderAlias}.create_method = 'sample_to_bulk'
      AND source.id = ${orderAlias}.source_production_order_id AND source.deleted_at IS NULL)`
}

export function productionSourceNeedsProductImagesSql(orderAlias = 'po') {
  return `(SELECT source.payload->>'needsProductImages' IS DISTINCT FROM 'false'
    FROM production_orders source
    WHERE ${orderAlias}.create_method = 'sample_to_bulk'
      AND source.id = ${orderAlias}.source_production_order_id AND source.deleted_at IS NULL)`
}

type WorkflowEvent = ProductionWorkflowEventFacts & {
  actorUnionId: string | null
  actorName: string | null
  actorAvatarUrl: string | null
  createdAt: string
}

/** Expose only timeline facts, never arbitrary audit payloads. */
export function productionWorkflowEvents(value: unknown): WorkflowEvent[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((raw: unknown) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return []
    const item = raw as Record<string, unknown>
    if (typeof item.action !== 'string' || typeof item.createdAt !== 'string' || !Number.isFinite(Date.parse(item.createdAt))) return []
    const stringOrNull = (key: string) => typeof item[key] === 'string' ? item[key] as string : null
    return [{
      action: item.action, createdAt: item.createdAt,
      ...(item.phase === 'sample' || item.phase === 'bulk' ? { phase: item.phase } : {}),
      actorUnionId: stringOrNull('actorUnionId'), actorName: stringOrNull('actorName'),
      actorAvatarUrl: stringOrNull('actorAvatarUrl'), cadResult: stringOrNull('cadResult'), sampleResult: stringOrNull('sampleResult'),
      remakeResult: stringOrNull('remakeResult'), beforeStatus: stringOrNull('beforeStatus'),
      afterStatus: stringOrNull('afterStatus'),
    }]
  })
}
