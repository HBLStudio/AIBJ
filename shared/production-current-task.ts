import { normalizeProductionStatus } from './production-workspace-views.js'
import type { ProductionAction } from './production-order-workflow.js'

export type ProductionCurrentTask = {
  waiting: boolean
  primaryAction: ProductionAction | null
  primaryLabel: string | null
  needsFiles: 'cad' | 'sample' | null
}

export function productionCurrentTask(input: {
  status: string | null | undefined
  orderType?: string | null
  needsProductImages?: boolean | null
  canSales: boolean
  canFollow: boolean
}): ProductionCurrentTask {
  const status = normalizeProductionStatus(input.status?.trim() || '')
  const product = input.orderType === '大货' ? '大货' : '样品'
  const wait = (): ProductionCurrentTask => ({ waiting: true, primaryAction: null, primaryLabel: null, needsFiles: null })
  const act = (primaryAction: ProductionAction, primaryLabel: string, needsFiles: 'cad' | 'sample' | null = null): ProductionCurrentTask => ({
    waiting: false, primaryAction, primaryLabel, needsFiles,
  })

  if (status === '待指派跟单员') {
    if (input.canSales) return act('confirm_order', '业务指派跟单')
    return wait()
  }
  if (status === '待提交CAD') {
    if (input.canFollow) return act('submit_cad', '跟单提交CAD图', 'cad')
    return wait()
  }
  if (status === '待确认CAD') {
    if (input.canSales) return act('confirm_cad', '业务确认CAD图')
    return wait()
  }
  if (status === '待确认供应商') {
    if (input.canFollow) return act('confirm_supplier', '跟单确认供应商')
    return wait()
  }
  if (status === '待提交模具影像') {
    if (input.canFollow) return act('submit_mold_photos', '跟单提交版种影像', 'sample')
    return wait()
  }
  if (status === '待确认模具影像') {
    if (input.canSales) return act('confirm_mold', '业务确认版种影像')
    return wait()
  }
  if (status === '待提交样品图') {
    if (input.canFollow) {
      if (input.needsProductImages === false) {
        return act('submit_sample_photos', '跟单直接入库')
      }
      return act('submit_sample_photos', '跟单提交产品影像', 'sample')
    }
    return wait()
  }
  if (status === '待确认样品') {
    if (input.canSales) return act('confirm_sample', `业务确认${product}`)
    return wait()
  }
  if (status === '待重新做判断') {
    if (input.canFollow) return act('confirm_remake', '跟单确认是否重做')
    return wait()
  }
  if (status === '待确认暂停') {
    if (input.canFollow) return act('confirm_pause', '确认暂停生产')
    return wait()
  }
  if (status === '待确认启用') {
    if (input.canFollow) return act('confirm_resume', '确认启用生产')
    return wait()
  }
  if (status === '已暂停') {
    if (input.canSales) return act('request_resume', '启用生产')
    return wait()
  }
  if (status === '待确认作废') {
    if (input.canFollow) return act('confirm_void', '跟单确认是否作废')
    return wait()
  }
  if (status === '结单待审核') return wait()
  if (status === '工费确认中' || status === '待合同下单' || status === '已完成' || status === '已结单' || status === '已作废') return wait()
  if (input.canSales) return act('confirm_order', '业务指派跟单')
  return wait()
}
