import { productionSameOwnerSupplierStepSql } from './production-field-editing.js'

export const PRODUCTION_VIEWS = ['all', 'todo', 'assign', 'cad_submit', 'cad', 'supplier', 'sample', 'follow', 'product_media', 'mold_media', 'mold_confirm', 'remake', 'pause_pending', 'paused', 'resume_pending', 'void_pending', 'done', 'inbound', 'closed', 'close_pending', 'returned', 'void'] as const
export type ProductionView = (typeof PRODUCTION_VIEWS)[number]

export const PRODUCTION_CATEGORIES = ['bulk', 'sample_order', 'bead', 'manual', 'system'] as const
export type ProductionCategory = (typeof PRODUCTION_CATEGORIES)[number]
export const PRODUCTION_COMPLETION_OUTCOMES = ['入库发货', '已转大货', '流程完成'] as const

export function normalizeProductionStatusFilterValues(values: string[]) {
  return [...new Set(values.flatMap((value) => value === '已完成' ? PRODUCTION_COMPLETION_OUTCOMES : value === '已作废' ? ['退货', '作废'] : [value]))]
}

export function productionHasShipment(state: { orderType?: string | null; shipped?: string | null; sampleResult?: string | null }) {
  return (state.orderType === '样品' || state.orderType === '大货') && state.sampleResult !== '确认做大货'
    && (state.shipped === '已发货' || state.sampleResult === '入库发货')
}

export const productionViewStatuses: Record<Exclude<ProductionView, 'all'>, readonly string[]> = {
  // The role-aware predicate for this view is added by the API route. This
  // union keeps the shared view helpers total for callers that only have a
  // workflow state and no current-user role context.
  todo: ['待指派跟单员', '待提交CAD', '待确认CAD', '待确认供应商', '待跟单填写SKU', '待提交模具影像', '待确认模具影像', '待提交样品图', '待确认样品', '待重新做判断', '待确认作废'],
  assign: ['待指派跟单员'],
  cad_submit: ['待提交CAD'],
  cad: ['待确认CAD'],
  supplier: ['待确认供应商'],
  sample: ['待确认样品'],
  follow: ['工费确认中', '待合同下单'],
  product_media: ['待提交样品图', '待寄回样品'], // Compatibility for stored orders before the return step was removed.
  mold_media: ['待提交模具影像'],
  mold_confirm: ['待确认模具影像'],
  remake: ['待重新做判断'],
  pause_pending: ['待确认暂停'],
  paused: ['已暂停'],
  resume_pending: ['待确认启用'],
  void_pending: ['待确认作废'],
  done: ['已完成'],
  inbound: ['已完成'],
  closed: ['已结单'],
  close_pending: [],
  returned: ['已作废'],
  void: ['已作废'],
}

export function normalizeProductionStatus(status: string) {
  return status.trim() === '待寄回样品' ? '待提交样品图' : status
}

export function productionStatusDisplayLabel(status: string, orderType?: string | null, laborStatus?: string | null) {
  if (status === '工费确认中' && laborStatus !== undefined) {
    if (laborStatus === '报价处理' || laborStatus === '退回报价') return '工费核算中'
    if (laborStatus === '老板审核') return '工费终审中'
    return '工费核算中'
  }
  const labels: Record<string, string> = {
    待指派跟单员: '业务指派跟单',
    待提交CAD: '跟单提交CAD图',
    待确认CAD: '业务确认CAD图',
    待确认供应商: '跟单确认供应商',
    待跟单填写SKU: '跟单填写SKU',
    工费确认中: '工费核算中',
    待合同下单: '待下发合同',
    待重新做判断: '跟单确认是否重做',
    待确认暂停: '跟单确认暂停',
    已暂停: '已暂停生产',
    待确认启用: '跟单确认启用',
    待确认作废: '跟单确认是否作废',
    结单待审核: '结单待审核',
    已结单: '已结单',
    入库发货: '已入库发货',
    流程完成: '已完成',
    退货: '已退货',
    作废: '已作废',
  }
  const product = orderType === '大货' ? '大货' : orderType === '样品' ? '样品' : '产品'
  if (normalizeProductionStatus(status) === '待提交样品图') return '跟单提交产品影像'
  if (status === '待提交模具影像') return '跟单提交版种影像'
  if (status === '待确认模具影像') return '业务确认版种影像'
  if (status === '待确认样品') return `业务确认${product}`
  return labels[status] ?? status
}

export function productionWorkspaceVisibleSql(alias = 'po', testOnly = false) {
  const conditions = [`${alias}.create_method <> 'excel'`]
  conditions.push(`${alias}.payload->>'productionFlow' IS DISTINCT FROM 'feishu'`)
  if (testOnly) conditions.push(`${alias}.payload->>'origin' = 'test'`)
  return conditions.join(' AND ')
}

export function productionVoidSql(alias = 'po') {
  return `(COALESCE(${alias}.workflow_status, '') IN ('待确认作废', '已作废') OR COALESCE(${alias}.void_status, '') = '作废' OR COALESCE(${alias}.remake_result, '') = '确认退货')`
}

export function productionVoidedSql(alias = 'po') {
  return `((COALESCE(${alias}.workflow_status, '') = '已作废' OR COALESCE(${alias}.void_status, '') = '作废') AND COALESCE(${alias}.remake_result, '') <> '确认退货')`
}

export function productionDoneSql(alias = 'po') {
  return `(COALESCE(${alias}.workflow_status, '') <> '已结单' AND (COALESCE(${alias}.workflow_status, '') = '已完成' OR (NOT ${productionVoidSql(alias)} AND (
  (${alias}.order_type = '串珠款' AND NULLIF(BTRIM(COALESCE(${alias}.payload->>'followerSku', ${alias}.payload #>> '{fields,SKU(跟单提供)}', '')), '') IS NOT NULL)
  OR
  ${productionInboundSql(alias)}
))))`
}

export function productionInboundSql(alias = 'po') {
  return `(COALESCE(${alias}.workflow_status, '') <> '已结单' AND COALESCE(${alias}.order_type, '') IN ('样品', '大货') AND ${alias}.sample_result IS DISTINCT FROM '确认做大货'
    AND (COALESCE(${alias}.shipped, '') = '已发货' OR COALESCE(${alias}.sample_result, '') = '入库发货'))`
}

export function productionOpenSql(alias = 'po') {
  return `(COALESCE(${alias}.workflow_status, '') <> '已结单' AND NOT ${productionVoidSql(alias)} AND NOT ${productionDoneSql(alias)})`
}

export function productionViewSql(view: ProductionView, alias = 'po', testOnly = false) {
  const visible = productionWorkspaceVisibleSql(alias, testOnly)
  if (view === 'returned') return `${visible} AND COALESCE(${alias}.remake_result, '') = '确认退货'`
  if (view === 'void') return `${visible} AND ${productionVoidedSql(alias)}`
  if (view === 'done' || view === 'inbound') {
    return `${visible} AND NOT ${productionVoidSql(alias)} AND ${view === 'done' ? productionDoneSql(alias) : productionInboundSql(alias)}`
  }
  const current = `${visible} AND NOT ${productionVoidedSql(alias)}`
  if (view === 'all') return current
  if (view === 'closed') return `${current} AND COALESCE(${alias}.workflow_status, '') = '已结单'`
  if (view === 'close_pending') return `${current} AND COALESCE(${alias}.close_status, '') = '待审核' AND COALESCE(${alias}.workflow_status, '') <> '已结单'`
  if (view === 'pause_pending') return `${current} AND COALESCE(${alias}.pause_status, '') = '待确认暂停' AND COALESCE(${alias}.workflow_status, '') NOT IN ('已结单', '待确认作废', '已完成')`
  if (view === 'paused') return `${current} AND COALESCE(${alias}.pause_status, '') = '已暂停' AND COALESCE(${alias}.workflow_status, '') NOT IN ('已结单', '待确认作废', '已完成')`
  if (view === 'resume_pending') return `${current} AND COALESCE(${alias}.pause_status, '') = '待确认启用' AND COALESCE(${alias}.workflow_status, '') NOT IN ('已结单', '待确认作废', '已完成')`
  const statuses = productionViewStatuses[view]
  const predicate = statuses.length === 1 ? `= '${statuses[0]}'` : `IN (${statuses.map((status) => `'${status}'`).join(', ')})`
  const status = ['assign', 'cad_submit', 'cad', 'supplier'].includes(view)
    ? `(CASE WHEN ${productionSameOwnerSupplierStepSql(alias)} THEN '待确认供应商' ELSE COALESCE(${alias}.workflow_status, '') END)`
    : `COALESCE(${alias}.workflow_status, '')`
  if (view === 'void_pending') return `${current} AND ${status} ${predicate}`
  return `${current} AND COALESCE(${alias}.pause_status, '') NOT IN ('待确认暂停', '已暂停', '待确认启用') AND ${status} ${predicate}`
}

export function isProductionCategory(value: string): value is ProductionCategory {
  return (PRODUCTION_CATEGORIES as readonly string[]).includes(value)
}

/** Category filters used by the production workspace; Excel-created rows are already hidden from this workspace. */
export function productionCategorySql(category: ProductionCategory, alias = 'po') {
  if (category === 'bead') {
    return `(COALESCE(${alias}.order_type, CASE
      WHEN ${alias}.payload->'orderType' @> '"串珠款"'::jsonb OR ${alias}.payload->'orderType' @> '["串珠款"]'::jsonb THEN '串珠款'
      WHEN ${alias}.payload->'orderType' @> '"大货"'::jsonb OR ${alias}.payload->'orderType' @> '["大货"]'::jsonb THEN '大货'
      WHEN ${alias}.payload->'orderType' @> '"样品"'::jsonb OR ${alias}.payload->'orderType' @> '["样品"]'::jsonb THEN '样品'
    END, '') = '串珠款')`
  }
  if (category === 'bulk') {
    return `(COALESCE(${alias}.order_type, CASE
      WHEN ${alias}.payload->'orderType' @> '"大货"'::jsonb OR ${alias}.payload->'orderType' @> '["大货"]'::jsonb THEN '大货'
      WHEN ${alias}.payload->'orderType' @> '"样品"'::jsonb OR ${alias}.payload->'orderType' @> '["样品"]'::jsonb THEN '样品'
    END, '') = '大货')`
  }
  if (category === 'sample_order') {
    return `(COALESCE(${alias}.order_type, CASE
      WHEN ${alias}.payload->'orderType' @> '"大货"'::jsonb OR ${alias}.payload->'orderType' @> '["大货"]'::jsonb THEN '大货'
      WHEN ${alias}.payload->'orderType' @> '"样品"'::jsonb OR ${alias}.payload->'orderType' @> '["样品"]'::jsonb THEN '样品'
    END, '') = '样品')`
  }
  if (category === 'manual') return `${alias}.create_method = 'manual'`
  return `${alias}.create_method IN ('quote_system', 'price_increase', 'sample_to_bulk')`
}

export function productionCadPendingSql(alias = 'po') {
  return productionViewSql('cad', alias)
}

export function productionSamplePendingSql(alias = 'po') {
  return productionViewSql('sample', alias)
}
