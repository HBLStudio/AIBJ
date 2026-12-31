import { PRODUCTION_IMAGE_MAX_BYTES } from '../../shared/production-image-limits'
import { isGoldMaterial } from '../../shared/quote-calculation'
import { isProductionImageAttachment } from '../../shared/production-media'
import { productionListActionAllowed } from './productionRowAction'
import { productionPayloadText, type ProductionDetail } from './productionWorkspaceTypes'
import { productionDetailWorkflowReturnTargets } from './productionWorkflowPreview'
import { productionFinalConfirmationImagesError } from './productionFinalConfirmationImages'
import { productionPayloadBoolean } from '../../shared/production-payload-values'

export type ProductionListActionInput = Record<string, unknown> & { action: string }

export function productionRemakeResultLabel(result: string) {
  if (result === '可以重新提供样品') return '退回返工'
  if (result === '确认退货') return '退货并终止'
  return result
}

export function productionFollowerValue(detail: ProductionDetail, field: 'followerSku' | 'followerRequirements') {
  if (detail.designSourceSync) return productionPayloadText(detail.payload, field)
  if (typeof detail[field] === 'string' && detail[field]?.trim()) return detail[field]!
  const direct = productionPayloadText(detail.payload, field)
  if (direct) return direct
  const fields = (detail.payload as Record<string, unknown> | null)?.fields
  return productionPayloadText(fields, field === 'followerSku' ? 'SKU(跟单提供)' : '生产要求（跟单填写）')
}

export function assertProductionListAction(detail: ProductionDetail, action: string, status: string) {
  if (detail.status !== status || !productionListActionAllowed(detail, action)) throw new Error('当前环节或权限已变化，请重新读取资料后办理。')
}

export function validateProductionListAction(detail: ProductionDetail, input: ProductionListActionInput, follower: { followerSku: string; followerRequirements: string }, files: File[], mobile: boolean) {
  const action = input.action
  if (action === 'reject_close') {
    if (!String(input.reason ?? '').trim()) return '请填写拒绝原因。'
    if (String(input.reason).length > 4000) return '审核意见最多 4,000 字。'
    return null
  }
  if (action === 'request_close' || action === 'approve_close') {
    if (String(input.reason ?? '').length > 4000) return '结单说明最多 4,000 字。'
    return null
  }
  if (action === 'request_pause') {
    if (!String(input.reason ?? '').trim()) return '请填写暂停生产原因。'
    if (String(input.reason).length > 4000) return '暂停原因最多 4,000 字。'
    return null
  }
  if (action === 'request_resume') {
    if (String(input.reason ?? '').length > 4000) return '启用说明最多 4,000 字。'
    return null
  }
  if (action === 'confirm_pause' || action === 'confirm_resume' || action === 'confirm_void') {
    if (!files.length) return '请上传供应商确认收到信息的聊天截图。'
    if (files.length > 10) return '每次最多上传 10 张截图。'
    if (files.some((file) => !file.type.startsWith('image/'))) return '供应商确认截图仅支持图片格式。'
    if (files.reduce((total, file) => total + file.size, 0) > PRODUCTION_IMAGE_MAX_BYTES) return '本次上传截图合计不能超过 1024MB。'
    if (String(input.reason ?? '').length > 4000) return '跟单备注最多 4,000 字。'
    return null
  }
  const requiresProductImages = detail.needsProductImages !== false && productionPayloadBoolean(detail.payload, 'needsProductImages') !== false
  const media = (action === 'submit_sample_photos' && requiresProductImages) || action === 'submit_mold_photos'
  if (action === 'void' && (detail.underlyingWorkflowStatus || detail.status) !== '待指派跟单员' && !String(input.reason ?? '').trim()) return '请填写作废原因。'
  if (action === 'return_to_step') {
    if (!String(input.returnToStatus ?? '').trim()) return '请选择退回节点。'
    if (!productionDetailWorkflowReturnTargets(detail).some((target) => target.status === input.returnToStatus)) return '所选退回节点已不适用于当前流程，请刷新后重试。'
    if (!String(input.reason ?? '').trim()) return '请填写退回原因。'
  }
  if (!media && files.length > 10) return '每次最多上传 10 个附件。'
  if (!media && files.reduce((total, file) => total + file.size, 0) > PRODUCTION_IMAGE_MAX_BYTES) return '本次附件合计不能超过 1024MB。'
  if (files.some((file) => !file.type.startsWith('image/') && !file.type.startsWith('video/') && !(action === 'submit_cad' && file.type === 'application/pdf'))) return '附件格式不支持，请选择照片、视频或 PDF 格式的CAD图。'
  if (action === 'confirm_order') {
    if (!['样品', '大货'].includes(String(input.orderType))) return '请选择订单类型。'
    if (!input.handlerId) return '请选择跟单员。'
    if (!Number.isFinite(input.orderQuantity) || Number(input.orderQuantity) < 0) return '数量必须是有效的非负数字。'
    if (typeof input.needsCadConfirmation !== 'boolean') return '请选择是否需要确认CAD图。'
    if (typeof input.needsProductImages !== 'boolean') return '请选择是否需要提供产品影像。'
    if (input.orderType === '大货' && typeof input.needsMold !== 'boolean') return '请选择是否需要确认版种。'
  }
  if (action === 'confirm_supplier') {
    if (!follower.followerSku.trim()) return '请填写跟单 SKU。'
    if (!follower.followerRequirements.trim()) return '请填写跟单生产要求。'
    if (follower.followerSku.length > 200 || follower.followerRequirements.length > 8000) return '跟单 SKU 最多 200 字，跟单生产要求最多 8000 字。'
    const imageError = productionFinalConfirmationImagesError(detail.finalConfirmationImages ?? [], files, detail.finalConfirmationFromCad || detail.designSourceSync)
    if (imageError) return imageError
    if (!input.supplier || !input.quoterUnionId) return '请选择供应商和报价员。'
    if (typeof input.needLaborConfirmation !== 'boolean') return '请选择是否需要工费审核。'
    if (!input.needLaborConfirmation && !String(input.supplier).includes('易发配件') && !isGoldMaterial(detail.material || productionPayloadText(detail.payload, 'material'))) return '仅易发配件或 K 金订单支持直接合同下单，请选择需要工费审核。'
  }
  if (action === 'submit_cad' && !(detail.cadImages?.length || files.length)) return '请上传CAD图。'
  if (media) {
    if (!mobile) return '请使用手机提交影像。'
    const attachments = [...(action === 'submit_mold_photos' ? detail.moldImages ?? [] : detail.sampleImages ?? []), ...files]
    if (!attachments.some(isProductionImageAttachment)) return '请添加照片。'
  }
  if (action === 'confirm_cad' && !['可生产', '重画'].includes(String(input.cadResult))) return '请选择CAD图确认结果。'
  if (action === 'confirm_sample') {
    const needsProductImages = detail.needsProductImages !== false && productionPayloadBoolean(detail.payload, 'needsProductImages') !== false
    const options = detail.orderType === '大货' ? needsProductImages ? ['入库发货', '退回重交影像'] : ['入库发货'] : ['入库发货', '确认做大货', '重新做']
    if (!options.includes(String(input.sampleResult))) return '请选择确认结果。'
    if (input.sampleResult === '确认做大货' && (!Number.isSafeInteger(input.orderQuantity) || Number(input.orderQuantity) <= 0)) return '请填写大于 0 的整数作为大货数量。'
    if (input.sampleResult === '确认做大货' && typeof input.needsMold !== 'boolean') return '请选择是否需要确认版种。'
    if (input.sampleResult === '确认做大货' && typeof input.needsProductImages !== 'boolean') return '请选择是否需要提供产品影像。'
  }
  if (action === 'confirm_remake' && !['可以重新提供样品', '确认退货'].includes(String(input.remakeResult))) return '请选择处理结果。'
  if (action === 'withdraw_submission' && !String(input.reason ?? '').trim()) return '请填写退回原因。'
  if ((input.cadResult === '重画' || input.remakeResult === '确认退货' || input.sampleResult === '退回重交影像') && !String(input.reason ?? '').trim()) return '请填写原因。'
  return null
}

export function productionListActionSummary(input: ProductionListActionInput, detail?: Pick<ProductionDetail, 'status' | 'designSalesperson'> & Partial<Pick<ProductionDetail, 'payload' | 'orderType' | 'needsProductImages'>>) {
  const skipProductImages = detail?.needsProductImages === false || productionPayloadBoolean(detail?.payload, 'needsProductImages') === false
  if (input.action === 'request_close') return `提交结单申请，等待生产结单审核人处理${input.reason ? '；说明：' + String(input.reason) : ''}。审核通过前生产流程保持当前环节。`
  if (input.action === 'approve_close') return '通过结单后，生产单立即结束并归入结单视图；关联工费和合同也归入各自结单视图。'
  if (input.action === 'reject_close') return `拒绝结单申请，生产单保持原流程。原因：${String(input.reason ?? '')}。`
  if (input.action === 'resubmit') return '保留原作废单及历史记录，沿用全部已保存业务资料和附件创建新生产单；工费审核、合同下单及后续流程须重新办理。'
  if (input.action === 'void' && detail?.designSalesperson) return '确认后立即作废，无需跟单再次确认；原单资料、工费和合同记录保留。'
  if (input.action === 'confirm_mold') return skipProductImages ? '确认版种影像后进入「跟单直接入库」，本单不需要提供产品影像，由跟单员直接办理入库发货。' : '确认版种影像后进入「跟单提交产品影像」，由本单跟单员提交产品照片，视频可选。'
  if (input.action === 'submit_sample_photos' && skipProductImages) return '无需提交产品影像，将直接入库。确认提交后直接入库发货并完成当前生产单，无需再经业务确认。'
  if (input.action === 'return_to_step') return '退回至「业务指派跟单」，原因：' + String(input.reason ?? '') + '。原CAD图及本轮提交、确认信息将清空，重新指派后由新跟单员重新提交CAD图。'
  if (input.action === 'void') return detail?.status === '待指派跟单员' ? '确认后直接作废，原单将在「已作废」视图保留。' : `提交作废申请，等待本单跟单员确认。原因：${input.reason}。已产生的工费和合同记录保留。`
  if (input.action === 'withdraw_submission') return `跟单员撤回本轮供应商确认，生产流程回到「跟单确认供应商」。理由：${String(input.reason ?? '')}。仅本地生产单、唯一关联工费、合同从未下发且工费仍由报价员处理时可撤回。关联工费退回跟单，原工费审核记录保留。`
  if (input.action === 'confirm_supplier') return `供应商：${input.supplier}；是否需要工费审核：${input.needLaborConfirmation ? '是' : '否'}。提交后进入${input.needLaborConfirmation ? '工费审核' : '合同下单'}环节。`
  if (input.action === 'confirm_order') return `订单类型：${input.orderType}；数量：${input.orderQuantity}；${input.needsCadConfirmation ? '需要确认CAD图' : '无需确认CAD图'}；${input.needsProductImages ? '需要提供产品影像' : '无需提供产品影像'}；${input.needsMold ? '需要确认版种' : '无需确认版种'}。确认后指派跟单并进入下一环节。`
  if (input.action === 'confirm_void') return '确认后原单转入「已作废」，已产生的工费和合同记录保留。'
  if (input.remakeResult === '确认退货') return '原单转入「已退货」并终止流程。已产生的工费和合同记录保留。'
  if (input.cadResult === '重画') return `确认退回重画。原因：${input.reason}`
  if (input.sampleResult === '确认做大货') return `确认样品并创建大货单，大货数量：${input.orderQuantity}；${input.needsMold ? '需要确认版种' : '无需确认版种'}；${input.needsProductImages ? '需要提供产品影像' : '无需提供产品影像'}。`
  if (input.sampleResult === '重新做') return skipProductImages ? '交由本单跟单员判断是否可返工。选择「退回返工」后，返工完成可在原单直接入库。' : '交由本单跟单员判断是否可返工。选择「退回返工」后，返工完成可在原单重新提交产品照片。'
  if (input.sampleResult === '退回重交影像') return `退回跟单重新提交产品影像，本轮影像清空，原提交保留在历史记录中。原因：${String(input.reason ?? '')}。`
  if (input.remakeResult === '可以重新提供样品') return skipProductImages ? '原单进入「跟单直接入库」，返工完成后由本单跟单员办理入库发货。' : '原单进入「跟单提交产品影像」，返工完成后由本单跟单员重新提交产品照片，视频可选。'
  if (input.sampleResult === '入库发货') return '确认入库发货并完成当前生产单。'
  return '确认提交当前资料并推进生产流程。'
}
