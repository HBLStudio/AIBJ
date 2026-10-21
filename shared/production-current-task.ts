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
  canSales: boolean
  canFollow: boolean
}): ProductionCurrentTask {
  const status = input.status?.trim() || ''
  const product = input.orderType === '大货' ? '大货' : '样品'
  const wait = (): ProductionCurrentTask => ({ waiting: true, primaryAction: null, primaryLabel: null, needsFiles: null })
  const act = (primaryAction: ProductionAction, primaryLabel: string, needsFiles: 'cad' | 'sample' | null = null): ProductionCurrentTask => ({
    waiting: false, primaryAction, primaryLabel, needsFiles,
  })

  if (status === '待指派跟单员') {
    if (input.canSales) return act('confirm_order', '指派跟单员')
    return wait()
  }
  if (status === '待提交CAD') {
    if (input.canFollow) return act('submit_cad', '提交 CAD', 'cad')
    return wait()
  }
  if (status === '待确认CAD') {
    if (input.canSales) return act('confirm_cad', '确认 CAD')
    return wait()
  }
  if (status === '待确认供应商') {
    if (input.canFollow) return act('confirm_supplier', '确认供应商')
    return wait()
  }
  if (status === '待寄回样品') {
    if (input.canFollow) return act('mark_sample_returned', `${product}已寄回`)
    return wait()
  }
  if (status === '待提交样品图') {
    if (input.canFollow) return act('submit_sample_photos', `提交${product}影像`, 'sample')
    return wait()
  }
  if (status === '待确认样品') {
    if (input.canSales) return act('confirm_sample', `确认${product}`)
    return wait()
  }
  if (status === '待重新做判断') {
    if (input.canFollow) return act('confirm_remake', '重新做判断')
    return wait()
  }
  if (status === '待确认作废') {
    if (input.canFollow) return act('confirm_void', '确认作废')
    return wait()
  }
  if (status === '工费确认中' || status === '待合同下单' || status === '已完成' || status === '已作废') return wait()
  if (input.canSales) return act('confirm_order', '指派跟单员')
  return wait()
}
