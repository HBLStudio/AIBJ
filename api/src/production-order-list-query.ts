import { businessRecordIdExactSql, businessRecordIdPrefixSql, businessRecordIdSql } from './business-record-ids.js'
import { escapeLikePattern, looksLikeFeishuRecordIdTerm, looksLikeUuidTerm, normalizeWorkspaceSearchScope } from '../../shared/workspace-search.js'
import { fieldTypesFromExpressions, type ColumnFilterExpression } from './list-column-filters.js'
import { PRODUCTION_CAD_RESULTS, PRODUCTION_SAMPLE_RESULTS, PRODUCTION_ORDER_TYPES, PRODUCTION_WORKFLOW_STATUSES, productionDoneSql, productionVoidSql } from '../../shared/production-order-workflow.js'
import { PRODUCTION_COMPLETION_OUTCOMES, productionInboundSql, productionVoidedSql } from '../../shared/production-workspace-views.js'
import { SALE_CURRENCIES } from '../../shared/currencies.js'
import { productionExtraColumnExpressions } from './production-order-list-extra-fields.js'
import { productionSameOwnerSupplierStepSql } from '../../shared/production-field-editing.js'
import { productionPushedAtSql, productionPushTimeJoinsSql } from './production-pushed-at.js'

export function productionContractPreviouslyIssuedSql(orderAlias = 'po') {
  return `EXISTS (
    SELECT 1 FROM production_quotes issued_pq
    LEFT JOIN supplier_contracts c ON c.production_quote_id = issued_pq.id
    WHERE (issued_pq.production_order_id = ${orderAlias}.id
      OR (${orderAlias}.feishu_record_id IS NOT NULL AND issued_pq.production_record_id = ${orderAlias}.feishu_record_id))
      AND (issued_pq.contract_status IN ('已下发', '已变更') OR c.status IN ('已下发', '已变更')
        OR NULLIF(issued_pq.payload #>> '{fields,合同导出时间}', '') IS NOT NULL
        OR NULLIF(c.payload #>> '{fields,合同导出时间}', '') IS NOT NULL
        OR EXISTS (SELECT 1 FROM audit_logs a
          WHERE a.entity_type = 'supplier_contract' AND a.entity_id = c.id
            AND a.action = 'contract.export'
            AND a.before_value->>'status' IN ('未下发', '已变更')
            AND a.after_value->>'status' = '已下发'))
  )`
}

export function productionCurrentQuoteLateralSql(orderAlias = 'po') {
  return `LEFT JOIN LATERAL (
           SELECT COUNT(*) > 1 AS ambiguous,
                  CASE WHEN COUNT(*) = 1 THEN (array_agg(candidates.id))[1] END AS id,
                  CASE WHEN COUNT(*) = 1 THEN (array_agg(candidates.contract_status))[1] END AS contract_status,
                  CASE WHEN COUNT(*) = 1 THEN (array_agg(candidates.labor_status))[1] END AS labor_status,
                  CASE WHEN COUNT(*) = 1 THEN (array_agg(candidates.effective_quoter_union_id))[1] END AS effective_quoter_union_id,
                  CASE WHEN COUNT(*) = 1 THEN (array_agg(candidates.purchaser_union_id))[1] END AS purchaser_union_id,
                  ${productionContractPreviouslyIssuedSql(orderAlias)} AS contract_previously_issued
             FROM (
               SELECT pq.id, pq.contract_status, pq.labor_status, pq.effective_quoter_union_id, pq.purchaser_union_id
                 FROM production_quotes pq
                WHERE pq.deleted_at IS NULL AND pq.production_order_id = ${orderAlias}.id
               UNION ALL
               SELECT pq.id, pq.contract_status, pq.labor_status, pq.effective_quoter_union_id, pq.purchaser_union_id
                 FROM production_quotes pq
                WHERE pq.deleted_at IS NULL
                  AND pq.production_record_id = ${orderAlias}.feishu_record_id
                  AND ${orderAlias}.feishu_record_id IS NOT NULL
                  AND NOT EXISTS (
                    SELECT 1 FROM production_quotes direct_pq
                     WHERE direct_pq.production_order_id = ${orderAlias}.id AND direct_pq.deleted_at IS NULL
                  )
             ) candidates
         ) current_pq ON true`
}

// Draft edits keep the existing single-link guard even when the list prefers a direct link.
export const productionSupplierDraftLinkConflictSql = `CASE
  WHEN current_pq.id IS NOT NULL AND po.feishu_record_id IS NOT NULL THEN EXISTS (
    SELECT 1 FROM production_quotes legacy_pq
    WHERE legacy_pq.production_record_id = po.feishu_record_id
      AND legacy_pq.deleted_at IS NULL AND legacy_pq.id <> current_pq.id
  ) ELSE false END`

export const productionLaborReviewSubmittedSql = `EXISTS (
  SELECT 1 FROM labor_fee_confirmations l
   JOIN audit_logs a ON a.entity_type = 'labor_fee_confirmation' AND a.entity_id = l.id
                    AND a.action = 'labor.submit_review'
  WHERE l.production_quote_id = current_pq.id AND l.deleted_at IS NULL
)`

/**
 * Predicate for the production records that the current workspace identity can
 * act on. Ownership is applied separately by applyProductionVisibility; this
 * only maps workflow steps to the roles that can perform them.
 */
export function productionTodoSql(canSales: boolean, canFollow: boolean, alias = 'po', me?: string) {
  const branches: string[] = []
  const notPaused = `COALESCE(${alias}.pause_status, '') NOT IN ('待确认暂停', '已暂停', '待确认启用')`
  if (canSales) branches.push(`(${notPaused} AND ${productionStatusSql(alias)} IN ('待指派跟单员', '待确认CAD', '待确认模具影像', '待确认样品')${me ? ` AND ${alias}.salesperson_union_id = ${me}` : ''})`)
  if (canFollow) branches.push(`(((${notPaused} AND ${productionStatusSql(alias)} IN ('待提交CAD', '待确认供应商', '待提交模具影像', '待提交样品图', '待重新做判断')) OR ${productionStatusSql(alias)} = '待确认作废' OR (COALESCE(${alias}.pause_status, '') IN ('待确认暂停', '待确认启用') AND COALESCE(${alias}.workflow_status, '') NOT IN ('已结单', '已完成', '已作废', '待确认作废')))${me ? ` AND COALESCE(${alias}.handler_union_id, NULLIF(${alias}.payload->>'handlerId', '')) = ${me}` : ''})`)
  return branches.length ? `(${branches.join(' OR ')})` : 'FALSE'
}

const productionQuoteJoinSql = 'LEFT JOIN quotes q ON q.id = po.quote_id'
const productionFollowerJoinSql = `LEFT JOIN users follower ON follower.feishu_union_id = COALESCE(po.handler_union_id, NULLIF(po.payload->>'handlerId', ''))`
const productionSalesJoinSql = 'LEFT JOIN users sales ON sales.feishu_union_id = po.salesperson_union_id'
const productionQuoterJoinSql = `LEFT JOIN users quoter ON quoter.feishu_union_id = CASE WHEN current_pq.id IS NULL THEN NULLIF(BTRIM(po.payload->>'quoterUnionId'), '') ELSE current_pq.effective_quoter_union_id END`
const productionPurchaserJoinSql = `LEFT JOIN users purchaser ON purchaser.feishu_union_id = CASE WHEN current_pq.id IS NULL THEN NULLIF(BTRIM(po.payload->>'purchaserUnionId'), '') ELSE current_pq.purchaser_union_id END`

function productionSqlReferences(sql: string, alias: string) {
  return new RegExp(`\\b${alias}\\.`).test(sql)
}

/** Include a joined relation only when the supplied SQL reads it. Quoter and purchaser joins depend on the current-quote lateral. */
export function productionListFromSqlFor(predicate: string) {
  const needsQuoter = productionSqlReferences(predicate, 'quoter')
  const needsPurchaser = productionSqlReferences(predicate, 'purchaser')
  const needsPushTime = predicate.includes('production_push_')
  const parts = ['production_orders po']
  if (productionSqlReferences(predicate, 'q')) parts.push(productionQuoteJoinSql)
  if (predicate.includes('current_pq') || needsQuoter || needsPurchaser) parts.push(productionCurrentQuoteLateralSql('po'))
  if (needsPushTime) parts.push(productionPushTimeJoinsSql)
  if (productionSqlReferences(predicate, 'follower')) parts.push(productionFollowerJoinSql)
  if (productionSqlReferences(predicate, 'sales')) parts.push(productionSalesJoinSql)
  if (needsQuoter) parts.push(productionQuoterJoinSql)
  if (needsPurchaser) parts.push(productionPurchaserJoinSql)
  return parts.join('\n         ')
}

export const productionListFromSql = productionListFromSqlFor('q. current_pq follower. sales. quoter. purchaser. production_push_')
export const productionListJoinsSql = productionListFromSql.slice('production_orders po'.length)

/** Single-pass production workspace view counts. Avoids repeating visible/payload predicates per facet. */
export function productionViewCountsSql(input: { todoSql: string; summaryWhere: string }) {
  const from = productionListFromSqlFor(`${input.summaryWhere}\n${input.todoSql}`)
  return `SELECT facet.view, facet.count
    FROM (
      SELECT COUNT(*) FILTER (WHERE po.is_todo)::text AS "todo",
             COUNT(*) FILTER (WHERE NOT po.is_voided AND NOT po.is_pause_state AND po.effective_step = '待指派跟单员')::text AS "assign",
             COUNT(*) FILTER (WHERE NOT po.is_voided AND NOT po.is_pause_state AND po.effective_step = '待提交CAD')::text AS "cad_submit",
             COUNT(*) FILTER (WHERE NOT po.is_voided AND NOT po.is_pause_state AND po.effective_step = '待确认CAD')::text AS "cad",
             COUNT(*) FILTER (WHERE NOT po.is_voided AND NOT po.is_pause_state AND po.effective_step = '待确认供应商')::text AS "supplier",
             COUNT(*) FILTER (WHERE NOT po.is_voided AND NOT po.is_pause_state AND po.workflow_status = '待确认样品')::text AS "sample",
             COUNT(*) FILTER (WHERE NOT po.is_voided AND NOT po.is_pause_state AND po.workflow_status IN ('工费确认中', '待合同下单'))::text AS "follow",
             COUNT(*) FILTER (WHERE NOT po.is_voided AND NOT po.is_pause_state AND po.workflow_status IN ('待提交样品图', '待寄回样品'))::text AS "product_media",
             COUNT(*) FILTER (WHERE NOT po.is_voided AND NOT po.is_pause_state AND po.workflow_status = '待提交模具影像')::text AS "mold_media",
             COUNT(*) FILTER (WHERE NOT po.is_voided AND NOT po.is_pause_state AND po.workflow_status = '待确认模具影像')::text AS "mold_confirm",
             COUNT(*) FILTER (WHERE NOT po.is_voided AND NOT po.is_pause_state AND po.workflow_status = '待重新做判断')::text AS "remake",
             COUNT(*) FILTER (WHERE NOT po.is_voided AND po.pause_status = '待确认暂停' AND COALESCE(po.workflow_status, '') NOT IN ('已结单', '已完成', '待确认作废'))::text AS "pause_pending",
             COUNT(*) FILTER (WHERE NOT po.is_voided AND po.pause_status = '已暂停' AND COALESCE(po.workflow_status, '') NOT IN ('已结单', '已完成', '待确认作废'))::text AS "paused",
             COUNT(*) FILTER (WHERE NOT po.is_voided AND po.pause_status = '待确认启用' AND COALESCE(po.workflow_status, '') NOT IN ('已结单', '已完成', '待确认作废'))::text AS "resume_pending",
             COUNT(*) FILTER (WHERE NOT po.is_voided AND po.workflow_status = '待确认作废')::text AS "void_pending",
             COUNT(*) FILTER (WHERE NOT po.is_void AND po.remake_result IS DISTINCT FROM '确认退货' AND po.is_done)::text AS "done",
             COUNT(*) FILTER (WHERE NOT po.is_void AND po.is_inbound)::text AS "inbound",
             COUNT(*) FILTER (WHERE NOT po.is_voided AND po.workflow_status = '已结单')::text AS "closed",
             COUNT(*) FILTER (WHERE NOT po.is_voided AND po.close_status = '待审核' AND po.workflow_status IS DISTINCT FROM '已结单')::text AS "close_pending",
             COUNT(*) FILTER (WHERE COALESCE(po.remake_result, '') = '确认退货')::text AS "returned",
             COUNT(*) FILTER (WHERE po.is_voided)::text AS "void"
        FROM (
          SELECT po.workflow_status,
                 po.close_status,
                 po.pause_status,
                 (COALESCE(po.pause_status, '') IN ('待确认暂停', '已暂停', '待确认启用')) AS is_pause_state,
                 po.remake_result,
                 (CASE WHEN ${productionSameOwnerSupplierStepSql('po')} THEN '待确认供应商' ELSE COALESCE(po.workflow_status, '') END) AS effective_step,
                 (${productionVoidSql('po')}) AS is_void,
                 (${productionVoidedSql('po')}) AS is_voided,
                 (${productionDoneSql('po')}) AS is_done,
                 (${productionInboundSql('po')}) AS is_inbound,
                 (${input.todoSql}) AS is_todo
            FROM ${from}
           WHERE ${input.summaryWhere}
        ) po
    ) counts
    CROSS JOIN LATERAL (VALUES ('todo', counts."todo"), ('assign', counts."assign"), ('cad_submit', counts."cad_submit"), ('cad', counts."cad"), ('supplier', counts."supplier"), ('sample', counts."sample"), ('follow', counts."follow"), ('product_media', counts."product_media"), ('mold_media', counts."mold_media"), ('mold_confirm', counts."mold_confirm"), ('remake', counts."remake"), ('pause_pending', counts."pause_pending"), ('paused', counts."paused"), ('resume_pending', counts."resume_pending"), ('void_pending', counts."void_pending"), ('done', counts."done"), ('inbound', counts."inbound"), ('closed', counts."closed"), ('close_pending', counts."close_pending"), ('returned', counts."returned"), ('void', counts."void")) facet(view, count)`
}

export const productionRowHeightJoinSql = `LEFT JOIN system_settings production_row_height ON production_row_height.key = 'production_row_height:' || po.id::text`
export const productionRowHeightValueSql = `production_row_height.value->'rowHeight'`

export const productionRelatedQuoteStatusSql = 'current_pq.contract_status'
export const productionRelatedQuoteAmbiguousSql = 'COALESCE(current_pq.ambiguous, false)'

export const productionBusinessSkuSql = `CASE WHEN po.payload->>'designSourceSync' = 'true' AND po.payload ? 'sku' THEN COALESCE(po.payload->>'sku', '') ELSE COALESCE(NULLIF(BTRIM(po.sku), ''), NULLIF(BTRIM(po.payload->>'sku'), ''), NULLIF(BTRIM(q.payload #>> '{fields,SKU}'), ''), '') END`
export const productionFollowerSkuSql = `CASE WHEN po.payload->>'designSourceSync' = 'true' AND po.payload ? 'followerSku' THEN COALESCE(po.payload->>'followerSku', '') ELSE COALESCE(NULLIF(BTRIM(po.payload->>'followerSku'), ''), NULLIF(BTRIM(po.payload #>> '{fields,SKU(跟单提供)}'), ''), NULLIF(BTRIM(po.payload #>> '{fields,SKU（跟单提供）}'), ''), NULLIF(BTRIM(po.payload #>> '{fields,SKU(跟单填写)}'), ''), NULLIF(BTRIM(po.payload #>> '{fields,SKU（跟单填写）}'), ''), '') END`
export const productionFollowerSkuPresentSql = `NULLIF(BTRIM(${productionFollowerSkuSql}, E' \\t\\r\\n'), '') IS NOT NULL`
export const productionListSkuSql = `COALESCE(NULLIF(BTRIM(${productionFollowerSkuSql}), ''), NULLIF(BTRIM(${productionBusinessSkuSql}), ''), '')`
export const productionListSkuSourceSql = `CASE WHEN NULLIF(BTRIM(${productionFollowerSkuSql}), '') IS NOT NULL THEN 'production_follower' WHEN NULLIF(BTRIM(po.sku), '') IS NOT NULL THEN 'production_order' WHEN NULLIF(BTRIM(po.payload->>'sku'), '') IS NOT NULL THEN 'production_payload' WHEN NULLIF(BTRIM(q.payload #>> '{fields,SKU}'), '') IS NOT NULL THEN 'related_quote' ELSE 'none' END`

export const productionSyncStatusSql = `CASE WHEN po.payload->>'productionFlow' = 'local' OR po.payload->>'origin' = 'test' THEN 'local_only' ELSE po.sync_status END`

export const productionListMabangOrderSql = `COALESCE(NULLIF(BTRIM(po.payload->>'mabangOrder'), ''), NULLIF(BTRIM(po.payload #>> '{fields,马帮订单}'), ''), '')`

export const productionBusinessRequirementsSql = `CASE WHEN po.payload->>'designSourceSync' = 'true' AND po.payload ? 'productionRequirements' THEN COALESCE(po.payload->>'productionRequirements', '') ELSE COALESCE(NULLIF(BTRIM(po.payload->>'productionRequirements'), ''), NULLIF(BTRIM(po.payload #>> '{fields,生产要求(业务填写)}'), ''), NULLIF(BTRIM(po.payload #>> '{fields,生产要求（业务填写）}'), ''), NULLIF(BTRIM(q.payload #>> '{fields,产品描述}'), ''), '') END`
export const productionFollowerRequirementsSql = `CASE WHEN po.payload->>'designSourceSync' = 'true' AND po.payload ? 'followerRequirements' THEN COALESCE(po.payload->>'followerRequirements', '') ELSE COALESCE(NULLIF(BTRIM(po.payload->>'followerRequirements'), ''), NULLIF(BTRIM(po.payload #>> '{fields,生产要求（跟单填写）}'), ''), NULLIF(BTRIM(po.payload #>> '{fields,生产要求(跟单填写)}'), ''), '') END`
// Keep the generic expression for existing exports and consumers.
export const productionListRequirementsSql = productionBusinessRequirementsSql

export const productionSalePriceSql = `NULLIF(BTRIM(po.payload->>'salePrice'), '')`
export const productionSaleCurrencySql = `COALESCE(NULLIF(BTRIM(po.payload->>'saleCurrency'), ''), CASE WHEN NULLIF(BTRIM(po.payload->>'salePrice'), '') IS NOT NULL THEN 'CNY' END)`
export const productionSaleExchangeRateSql = `NULLIF(BTRIM(po.payload->>'saleExchangeRate'), '')`
export const productionSaleExchangeRateMonthSql = `NULLIF(BTRIM(po.payload->>'saleExchangeRateMonth'), '')`
export const productionSalePriceRmbSql = `COALESCE(NULLIF(BTRIM(po.payload->>'salePriceRmb'), ''), ${productionSalePriceSql})`
const productionNumericSql = (valueSql: string) => `CASE WHEN ${valueSql} ~ '^-?[0-9]+(\\.[0-9]+)?$' THEN ${valueSql}::numeric END`
export const productionSalePriceNumberSql = productionNumericSql(productionSalePriceSql)
export const productionSaleExchangeRateNumberSql = productionNumericSql(productionSaleExchangeRateSql)
export const productionSalePriceRmbNumberSql = productionNumericSql(productionSalePriceRmbSql)

export const productionListOrderTypeSql = `COALESCE(po.order_type,
    CASE
      WHEN po.payload->'orderType' @> '"串珠款"'::jsonb OR po.payload->'orderType' @> '["串珠款"]'::jsonb THEN '串珠款'
      WHEN po.payload->'orderType' @> '"大货"'::jsonb OR po.payload->'orderType' @> '["大货"]'::jsonb THEN '大货'
      WHEN po.payload->'orderType' @> '"样品"'::jsonb OR po.payload->'orderType' @> '["样品"]'::jsonb THEN '样品'
    END, '')`

export function productionStatusSql(alias = 'po') {
  return `CASE
    WHEN ${productionSameOwnerSupplierStepSql(alias)} THEN '待确认供应商'
    WHEN BTRIM(${alias}.workflow_status) = '待寄回样品' THEN '待提交样品图'
    WHEN ${alias}.payload->>'needsCadConfirmation' = 'false'
      AND NULLIF(BTRIM(${alias}.workflow_status), '') IN ('待提交CAD', '待确认CAD') THEN '待确认供应商'
    WHEN ${alias}.create_method <> 'sample_to_bulk'
      AND NULLIF(BTRIM(${alias}.workflow_status), '') = '待确认供应商'
      AND COALESCE(${alias}.payload->>'workflowEntry', '') <> 'labor'
      AND COALESCE(${alias}.payload->>'needsCadConfirmation', 'true') <> 'false'
      AND NULLIF(BTRIM(${alias}.cad_result), '') IS NULL THEN '待提交CAD'
    ELSE COALESCE(NULLIF(BTRIM(${alias}.workflow_status), ''), CASE WHEN ${alias}.handler_union_id IS NULL THEN '待指派跟单员' ELSE '待提交CAD' END)
  END`
}

// The list's terminal status filter uses business outcomes instead of the
// storage workflow values, so inbound shipments and returns stay distinct.
export function productionStatusFilterSql(alias = 'po') {
  return `CASE
    WHEN COALESCE(${alias}.workflow_status, '') = '已结单' THEN '已结单'
    WHEN COALESCE(${alias}.close_status, '') = '待审核' THEN '结单待审核'
    WHEN COALESCE(${alias}.remake_result, '') = '确认退货' THEN '退货'
    WHEN NOT ${productionVoidSql(alias)} AND ${productionInboundSql(alias)} THEN '入库发货'
    WHEN NOT ${productionVoidSql(alias)} AND ${productionDoneSql(alias)} THEN
      CASE WHEN ${alias}.order_type = '样品' AND ${alias}.sample_result = '确认做大货' THEN '已转大货' ELSE '流程完成' END
    WHEN ${productionVoidedSql(alias)} THEN '作废'
    WHEN COALESCE(${alias}.workflow_status, '') = '待确认作废' THEN '待确认作废'
    WHEN COALESCE(${alias}.pause_status, '') IN ('待确认暂停', '已暂停', '待确认启用') THEN ${alias}.pause_status
    ELSE ${productionStatusSql(alias)}
  END`
}

export const productionStatusFilterOptions = [
  ...PRODUCTION_WORKFLOW_STATUSES.filter((status) => status !== '已完成' && status !== '已作废' && status !== '已结单'),
  '待确认暂停',
  '已暂停',
  '待确认启用',
  '结单待审核',
  '已结单',
  ...PRODUCTION_COMPLETION_OUTCOMES,
  '退货',
  '作废',
] as const

export const productionCreateMethodLabelSql = `CASE po.create_method WHEN 'manual' THEN '手动新建' ELSE '关联生成' END`

export const productionColumnFilterExpressions = {
  ...productionExtraColumnExpressions,
  mabangOrder: { expression: productionListMabangOrderSql, type: 'text' },
  sku: { expression: productionListSkuSql, type: 'text' },
  businessSku: { expression: productionBusinessSkuSql, type: 'text' },
  followerSku: { expression: productionFollowerSkuSql, type: 'text' },
  productionRequirements: { expression: productionBusinessRequirementsSql, type: 'text' },
  followerRequirements: { expression: productionFollowerRequirementsSql, type: 'text' },
  orderType: { expression: productionListOrderTypeSql, type: 'select', options: PRODUCTION_ORDER_TYPES },
  status: { expression: productionStatusFilterSql(), type: 'select', options: productionStatusFilterOptions },
  orderStatus: { expression: `CASE WHEN ${productionRelatedQuoteAmbiguousSql} THEN '关联工费记录不唯一' ELSE COALESCE(${productionRelatedQuoteStatusSql}, '') END`, type: 'select', options: ['未下发', '已下发', '已变更', '已撤回'] },
  salePrice: { expression: productionSalePriceNumberSql, type: 'number' },
  saleCurrency: { expression: productionSaleCurrencySql, type: 'select', options: [...SALE_CURRENCIES] },
  saleExchangeRate: { expression: productionSaleExchangeRateNumberSql, type: 'number' },
  salePriceRmb: { expression: productionSalePriceRmbNumberSql, type: 'number' },
  cadResult: { expression: `COALESCE(po.cad_result, '')`, type: 'select', options: PRODUCTION_CAD_RESULTS },
  sampleResult: { expression: `COALESCE(po.sample_result, '')`, type: 'select', options: PRODUCTION_SAMPLE_RESULTS },
  handler: { expression: `COALESCE(follower.name, '')`, type: 'select', optionRoles: ['order_follower', 'design_dev', 'super_admin'] },
  salesperson: { expression: `COALESCE(sales.name, '')`, type: 'select', optionRoles: ['sales', 'super_admin'] },
  quoter: { expression: `COALESCE(quoter.name, '')`, type: 'select', optionRoles: ['quoter', 'design_dev', 'super_admin'] },
  purchaser: { expression: `COALESCE(purchaser.name, '')`, type: 'select', optionRoles: ['purchaser', 'super_admin'] },
  supplier: { expression: `COALESCE(NULLIF(BTRIM(po.payload->>'supplier'), ''), '')`, type: 'select' },
  createMethod: { expression: productionCreateMethodLabelSql, type: 'select', options: ['手动新建', '关联生成'] },
  createdAt: { expression: 'po.created_at', type: 'date' },
  updatedAt: { expression: 'po.updated_at', type: 'date' },
  pushedAt: { expression: productionPushedAtSql, type: 'date' },
  recordId: { expression: `${businessRecordIdSql('production', 'po.id')}`, type: 'text' },
  image: {
    expression: `CASE WHEN jsonb_typeof(po.payload->'productImages') = 'array' AND jsonb_array_length(COALESCE(po.payload->'productImages', '[]'::jsonb)) > 0 THEN '1' ELSE '' END`,
    type: 'image',
  },
} as const satisfies Record<string, ColumnFilterExpression>

export const productionColumnFilterFieldTypes = fieldTypesFromExpressions(productionColumnFilterExpressions)

export const productionSortExpressions: Record<string, string> = {
  ...Object.fromEntries(Object.entries(productionExtraColumnExpressions).map(([field, spec]) => [field, spec.expression])),
  mabangOrder: productionListMabangOrderSql,
  sku: productionListSkuSql,
  businessSku: productionBusinessSkuSql,
  followerSku: productionFollowerSkuSql,
  productionRequirements: productionBusinessRequirementsSql,
  followerRequirements: productionFollowerRequirementsSql,
  orderType: productionListOrderTypeSql,
  status: productionStatusFilterSql(),
  orderStatus: `CASE WHEN ${productionRelatedQuoteAmbiguousSql} THEN '关联工费记录不唯一' ELSE COALESCE(${productionRelatedQuoteStatusSql}, '') END`,
  salePrice: productionSalePriceNumberSql,
  saleCurrency: productionSaleCurrencySql,
  saleExchangeRate: productionSaleExchangeRateNumberSql,
  salePriceRmb: productionSalePriceRmbNumberSql,
  cadResult: 'po.cad_result',
  sampleResult: 'po.sample_result',
  handler: 'follower.name',
  salesperson: 'sales.name',
  quoter: 'quoter.name',
  purchaser: 'purchaser.name',
  supplier: productionColumnFilterExpressions.supplier.expression,
  createMethod: productionCreateMethodLabelSql,
  createdAt: 'po.created_at',
  updatedAt: 'po.updated_at',
  pushedAt: productionPushedAtSql,
  recordId: `${businessRecordIdSql('production', 'po.id')}`,
}

export type ProductionSearchOptions = {
  skuSql?: string
  businessSkuSql?: string
  followerSkuSql?: string
  supplierSql?: string | null
  quoterSql?: string
  purchaserSql?: string
  remarkSql?: string
  searchScope?: string
}

export function productionSearchCondition(
  term: string,
  addValue: (value: string) => string,
  skuSqlOrOptions: string | ProductionSearchOptions = productionListSkuSql,
) {
  const opts: ProductionSearchOptions = typeof skuSqlOrOptions === 'string'
    ? { skuSql: skuSqlOrOptions }
    : skuSqlOrOptions
  const scope = normalizeWorkspaceSearchScope('production', opts.searchScope)
  const escaped = escapeLikePattern(term)
  const like = addValue(`%${escaped}%`)
  const skuExprs = opts.businessSkuSql || opts.followerSkuSql
    ? [opts.businessSkuSql ?? productionBusinessSkuSql, ...(opts.followerSkuSql ? [opts.followerSkuSql] : [])]
    : [opts.skuSql ?? productionListSkuSql]
  const remarkSql = opts.remarkSql ?? productionExtraColumnExpressions.remark.expression
  const quoterSql = opts.quoterSql ?? `COALESCE(quoter.name, '')`
  const purchaserSql = opts.purchaserSql ?? `COALESCE(purchaser.name, '')`
  const supplierSql = opts.supplierSql ?? null

  if (scope === 'sku') {
    return `(${skuExprs.map((expr) => `${expr} ILIKE ${like} ESCAPE '\\'`).join(' OR ')})`
  }
  if (scope === 'id') {
    const idMatches = [`${productionListMabangOrderSql} ILIKE ${like} ESCAPE '\\'`]
    if (looksLikeUuidTerm(term)) idMatches.push(`po.id::text ILIKE ${like} ESCAPE '\\'`)
    if (looksLikeFeishuRecordIdTerm(term)) idMatches.push(`COALESCE(po.feishu_record_id, '') ILIKE ${like} ESCAPE '\\'`)
    const businessId = businessRecordIdPrefixSql('production', 'po.id', term, addValue, { allowAnyTerm: true })
    if (businessId) idMatches.push(businessId)
    return `(${idMatches.join(' OR ')})`
  }
  if (scope === 'requirements') {
    return `(${[
      `${productionBusinessRequirementsSql} ILIKE ${like} ESCAPE '\\'`,
      `${productionFollowerRequirementsSql} ILIKE ${like} ESCAPE '\\'`,
      `${productionExtraColumnExpressions.aiGeneratedSku.expression} ILIKE ${like} ESCAPE '\\'`,
      `${remarkSql} ILIKE ${like} ESCAPE '\\'`,
    ].join(' OR ')})`
  }
  if (scope === 'supplier') {
    return supplierSql ? `(COALESCE(${supplierSql}, '') ILIKE ${like} ESCAPE '\\')` : 'FALSE'
  }
  if (scope === 'person') {
    return `(${[
      `COALESCE(follower.name, '') ILIKE ${like} ESCAPE '\\'`,
      `COALESCE(sales.name, '') ILIKE ${like} ESCAPE '\\'`,
      `${quoterSql} ILIKE ${like} ESCAPE '\\'`,
      `${purchaserSql} ILIKE ${like} ESCAPE '\\'`,
    ].join(' OR ')})`
  }

  const matches = [
    ...skuExprs.map((expr) => `${expr} ILIKE ${like} ESCAPE '\\'`),
    `${productionListMabangOrderSql} ILIKE ${like} ESCAPE '\\'`,
    `${productionBusinessRequirementsSql} ILIKE ${like} ESCAPE '\\'`,
    `${productionFollowerRequirementsSql} ILIKE ${like} ESCAPE '\\'`,
    `${productionExtraColumnExpressions.aiGeneratedSku.expression} ILIKE ${like} ESCAPE '\\'`,
    `${remarkSql} ILIKE ${like} ESCAPE '\\'`,
    `COALESCE(follower.name, '') ILIKE ${like} ESCAPE '\\'`,
    `COALESCE(sales.name, '') ILIKE ${like} ESCAPE '\\'`,
    `${quoterSql} ILIKE ${like} ESCAPE '\\'`,
    `${purchaserSql} ILIKE ${like} ESCAPE '\\'`,
  ]
  if (supplierSql) matches.push(`COALESCE(${supplierSql}, '') ILIKE ${like} ESCAPE '\\'`)
  if (looksLikeUuidTerm(term)) matches.push(`po.id::text ILIKE ${like} ESCAPE '\\'`)
  if (looksLikeFeishuRecordIdTerm(term)) matches.push(`COALESCE(po.feishu_record_id, '') ILIKE ${like} ESCAPE '\\'`)
  const businessId = businessRecordIdPrefixSql('production', 'po.id', term, addValue)
  if (businessId) matches.push(businessId)
  return `(${matches.join(' OR ')})`
}

export function productionSearchRankSql(
  terms: readonly string[],
  addValue: (value: string) => string,
  opts: ProductionSearchOptions = {},
) {
  const primary = terms[0]
  if (!primary) return null
  const scope = normalizeWorkspaceSearchScope('production', opts.searchScope)
  if (scope === 'requirements') return null
  const exact = addValue(primary)
  const escaped = escapeLikePattern(primary)
  const prefix = addValue(`${escaped}%`)
  const contains = addValue(`%${escaped}%`)
  const skuExprs = opts.businessSkuSql || opts.followerSkuSql
    ? [opts.businessSkuSql ?? productionBusinessSkuSql, ...(opts.followerSkuSql ? [opts.followerSkuSql] : [])]
    : [opts.skuSql ?? productionListSkuSql]
  const supplierSql = opts.supplierSql ?? null
  const quoterSql = opts.quoterSql ?? `COALESCE(quoter.name, '')`
  const purchaserSql = opts.purchaserSql ?? `COALESCE(purchaser.name, '')`

  if (scope === 'supplier' && supplierSql) {
    return `CASE WHEN LOWER(COALESCE(${supplierSql}, '')) = ${exact} THEN 0 WHEN COALESCE(${supplierSql}, '') ILIKE ${prefix} ESCAPE '\\' THEN 1 ELSE 2 END`
  }
  const exactId = businessRecordIdExactSql('production', 'po.id', primary, addValue)
  const prefixId = businessRecordIdPrefixSql('production', 'po.id', primary, addValue, { allowAnyTerm: scope === 'id' })
  const exactClauses = [
    ...skuExprs.map((expr) => `LOWER(COALESCE(${expr}, '')) = ${exact}`),
    `LOWER(${productionListMabangOrderSql}) = ${exact}`,
    ...(exactId ? [exactId] : []),
  ]
  const prefixClauses = [
    ...skuExprs.map((expr) => `COALESCE(${expr}, '') ILIKE ${prefix} ESCAPE '\\'`),
    `${productionListMabangOrderSql} ILIKE ${prefix} ESCAPE '\\'`,
    ...(prefixId ? [prefixId] : []),
  ]
  const structuredClauses = [
    ...skuExprs.map((expr) => `COALESCE(${expr}, '') ILIKE ${contains} ESCAPE '\\'`),
    `${productionListMabangOrderSql} ILIKE ${contains} ESCAPE '\\'`,
    ...(supplierSql ? [`COALESCE(${supplierSql}, '') ILIKE ${contains} ESCAPE '\\'`] : []),
    `COALESCE(follower.name, '') ILIKE ${contains} ESCAPE '\\'`,
    `COALESCE(sales.name, '') ILIKE ${contains} ESCAPE '\\'`,
    `${quoterSql} ILIKE ${contains} ESCAPE '\\'`,
    `${purchaserSql} ILIKE ${contains} ESCAPE '\\'`,
  ]
  return `CASE WHEN ${exactClauses.join(' OR ')} THEN 0 WHEN ${prefixClauses.join(' OR ')} THEN 1 WHEN ${structuredClauses.join(' OR ')} THEN 2 ELSE 3 END`
}
