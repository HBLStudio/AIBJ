import { isProductionPreSupplierDirectVoid } from './productionRowAction'
import { productionNextStatus } from '../../shared/production-actions'
import { isProductionAction, productionStatusDisplayLabel } from '../../shared/production-order-workflow'
import type { ProductionDetail } from './productionWorkspaceTypes'
import { productionPayloadBoolean } from '../../shared/production-payload-values'

export function productionActionOutcome(detail: ProductionDetail, action: string, result = '') {
  if (action === 'request_pause') return '本单进入待确认暂停，原流程推进已锁定；系统通知跟单、报价、采购及老板，由跟单上传供应商确认截图后正式暂停。'
  if (action === 'confirm_pause') return '上传供应商确认截图后，本单正式进入已暂停生产，系统自动通知业务、报价、采购及老板。'
  if (action === 'request_resume') return '本单进入待确认启用；系统通知跟单、报价、采购及老板，由跟单上传供应商确认截图后恢复原生产环节。'
  if (action === 'confirm_resume') return '上传供应商确认截图后，本单恢复至暂停前的原生产环节，系统自动通知业务、报价、采购及老板。'
  if (action === 'void') return isProductionPreSupplierDirectVoid(detail) ? '尚未确认供应商，本单直接作废，原单将在「已作废」视图保留。' : '本单进入待确认作废，系统通知跟单、报价、采购及老板，由跟单上传供应商确认截图后正式作废。已产生的工费和合同记录保留。'
  if (action === 'confirm_void') return '上传供应商确认截图后，本单正式转入「已作废」，系统自动通知业务、报价、采购及老板。已产生的工费和合同记录保留。'
  if (action === 'return_to_step') return '退回业务重新指派跟单员；本单原CAD图及本轮提交、确认信息清空。工费和合同记录保留。'
  if (action === 'withdraw_submission') return '本单回到跟单确认供应商，由本单跟单员重新办理；原工费审核记录保留。'
  if (action === 'confirm_order') return '指派后由所选跟单员接手：需要确认CAD图时先提交CAD图，否则进入确认供应商。'
  if (action === 'confirm_supplier') return '需要工费审核：进入工费确认，由所选报价员处理；无需审核：进入合同下单，由采购员接手。'
  if (action === 'confirm_sample' && result === '确认做大货') return '当前样品单完成，另建大货单进入跟单确认供应商，由本单跟单员接手。'
  if (action === 'confirm_remake' && result === '确认退货') return '本单转入「已退货」并终止流程，已产生的工费和合同记录保留。'
  if (['confirm_cad', 'confirm_sample', 'confirm_remake'].includes(action) && !result) return '选择处理结果后显示具体流转目标与接手角色。'
  const needsProductImages = detail.needsProductImages !== false && productionPayloadBoolean(detail.payload, 'needsProductImages') !== false
  if (action === 'submit_sample_photos' && !needsProductImages) {
    return '无需提交产品影像，将直接入库。确认提交后直接入库发货，流程结束，无需再经业务确认。'
  }
  if (!needsProductImages && (action === 'confirm_mold' || action === 'confirm_remake' && (result === '可以重新提供样品' || result === '恢复返工'))) {
    return '本单进入「跟单直接入库」，由本单跟单员接手，无需上传产品影像。'
  }
  const next = isProductionAction(action) ? productionNextStatus(action, result, detail.orderType, undefined, true, needsProductImages) : null
  if (!next) return '校验最新环节和权限后提交。'
  const role = ['待提交CAD', '待确认供应商', '待重新做判断', '待提交样品图', '待提交模具影像'].includes(next) ? '本单跟单员' : ['待确认CAD', '待确认样品', '待确认模具影像'].includes(next) ? '本单业务员' : null
  const remake = action === 'confirm_sample' && result === '重新做'
    ? needsProductImages ? '本轮产品影像清空，跟单确认可以重做后须重新提交产品照片，视频可选。' : '本单无需提交产品影像，跟单确认可以重做后由跟单员直接确认入库发货。'
    : ''
  const returnedMedia = action === 'confirm_sample' && result === '退回重交影像'
    ? '本轮产品影像清空，由跟单员重新上传正确照片（视频可选），原提交保留在历史记录中。'
    : ''
  return `本单进入「${productionStatusDisplayLabel(next, detail.orderType)}」${role ? '，由' + role + '接手' : '，流程结束'}。${next === '已作废' ? '已产生的工费和合同记录保留。' : ''}${remake}${returnedMedia}`
}
