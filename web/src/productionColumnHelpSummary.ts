import { productionStatusDisplayLabel } from '../../shared/production-workspace-views'
import { productionColumnHelp } from './productionColumnHelp'
import { productionAssignmentEditableFields, productionColumnOwnership } from './productionColumnOwnership'

export type ProductionHelpStage = { label?: string; states: string[] }
export type ProductionHelpSummary = {
  meaning: string
  owner: ReturnType<typeof productionColumnOwnership>
  editors: string[]
  permission?: string
  conditions: string[]
  stages: ProductionHelpStage[]
}

const shortMeanings: Record<string, string> = {
  sku: '第一行为业务 SKU，第二行为跟单 SKU；暂不可见时以星号遮挡。',
  followerSku: '跟单员维护的产品编码。',
  needsMold: '大货是否需要提交并确认版种影像。',
  needsProductImages: '是否需要跟单提交产品影像。',
  sampleImages: '跟单提交的样品或大货照片（必填）、视频（可选）。',
  moldImages: '跟单提交、供业务确认的版种照片（必填）、视频（可选）。',
  finalConfirmationImages: '供业务最终确认的产品图片；确认供应商前必填。',
  updatedAt: '生产单最近一次更新的时间（北京时间）。',
}
const allStages = ['全部状态（含结束）']
const stageLabels = (values: string[]) => values.map((status) => productionStatusDisplayLabel(status))
const dualOwnerFields = new Set(['image', 'mabangOrder', 'orderType', 'orderQuantity', 'style', 'material', 'salePrice', 'saleCurrency', 'customerVersionFee', 'gramWeight', 'castingWeight', 'remark'])
const followerInProgressFields = new Set(['followerSku', 'followerRequirements', 'cadImages'])

/** Only the three facts needed in the header card; editability stays in the existing field policy. */
export function productionColumnHelpSummary(field: string, workspaceEditor = false): ProductionHelpSummary | null {
  const help = productionColumnHelp[field]
  if (!help) return null
  const owner = productionColumnOwnership(field)
  const meaning = shortMeanings[field] ?? help.meaning
  if (owner === 'readonly') return {
    meaning, owner, editors: ['双方均不可编辑'], conditions: [],
    stages: [{ states: ['所有状态均只读'] }],
  }
  const sales = owner === 'sales'
  const dualOwner = dualOwnerFields.has(field)
  const summary: ProductionHelpSummary = {
    meaning, owner,
    editors: workspaceEditor ? ['可编辑'] : dualOwner ? ['本单业务负责人', '本单跟单员', '超级管理员'] : [sales ? '本单业务负责人' : '本单跟单员', '超级管理员'],
    permission: workspaceEditor ? '已配置生产数据编辑范围' : dualOwner ? '需业务或跟单资料编辑权限及对应办理权限' : sales ? '需业务资料编辑权限' : '需跟单资料编辑权限',
    conditions: [],
    stages: [],
  }
  if (['followerSku', 'followerRequirements', 'finalConfirmationImages'].includes(field)) summary.conditions.push('设计开发同步单只读')
  if (['mabangOrder', 'finalConfirmationImages'].includes(field)) {
    summary.stages = [{ states: allStages }]
    return summary
  }
  const assignment = productionAssignmentEditableFields.has(field) || field === 'handler'
  const supplier = ['supplier', 'quoter', 'laborFlow'].includes(field)
  const broadInProgress = dualOwner || followerInProgressFields.has(field) || field === 'supplier'
  const normalStates = dualOwner ? [...stageLabels(['待指派跟单员']), '进行中（除结束）'] : field === 'supplier' ? ['进行中（除结束）'] : supplier ? ['待确认供应商'] : followerInProgressFields.has(field) ? ['进行中（除结束）'] : ['待指派跟单员']
  summary.stages = [{ states: workspaceEditor ? allStages : broadInProgress ? normalStates : stageLabels(normalStates) }]
  if (assignment && !workspaceEditor && !dualOwner) summary.permission = '需业务资料编辑及指派权限'
  if (supplier) {
    if (!workspaceEditor) summary.permission = '需跟单资料编辑及确认供应商权限'
    summary.conditions = ['无关联合同', '关联工费无冲突']
  }
  if (field === 'needsMold') summary.conditions.push('仅大货')
  return summary
}
