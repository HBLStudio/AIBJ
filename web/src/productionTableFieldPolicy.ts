import type { ProductionListRecord } from './productionWorkspaceTypes'
import type { ProductionTableAccess } from './productionTableEditing'

export const productionTableAttachmentSlots = { image: 'productImages', customerLogos: 'customerLogos', dxfFiles: 'dxfFiles', packagingImages: 'packagingImages', cadImages: 'cadImages', finalConfirmationImages: 'finalConfirmationImages' } as const
export function productionTableUploadSlot(field: string, record: ProductionListRecord, access: ProductionTableAccess) {
  if (record.complete || record.voided) return null
  const admin = access.roleCodes.includes('super_admin')
  const sales = access.permissions?.editSalesFields && (admin || record.salesperson?.unionId === access.unionId && access.roleCodes.some((role) => ['sales', 'design_dev', 'quoter'].includes(role)))
  const follower = access.permissions?.editFollowerFields && (admin || record.handler?.unionId === access.unionId && access.roleCodes.includes('order_follower'))
  if (record.status === '待指派跟单员' && sales && ['image', 'customerLogos', 'dxfFiles'].includes(field)) return productionTableAttachmentSlots[field as 'image' | 'customerLogos' | 'dxfFiles']
  if (record.status === '待提交CAD' && follower && field === 'cadImages') return 'cadImages'
  if (record.status === '待确认样品' && follower && field === 'finalConfirmationImages') return 'finalConfirmationImages'
  return null
}

export function productionTableFieldAction(field: string) {
  if (field in productionTableAttachmentSlots) return 'attachment'
  if (['cadResult', 'sampleResult', 'status', 'orderStatus'].includes(field)) return 'workflow'
  if (['salesperson', 'purchaser', 'supplierUnitPrice', 'confirmedLaborFee', 'supplierNote', 'importedTotal'].includes(field)) return 'source'
  return null
}

export function productionTableReadOnlyReason(field: string, record: ProductionListRecord) {
  const sources: Record<string, string> = {
    laborFlow: '工费流程在跟单确认供应商时选择并提交；请使用右侧当前环节操作办理。',
    salesperson: '业务员来自生产单创建人，沿用原归属规则。',
    purchaser: '采购员由供应商名录自动匹配；修改供应商后同步更新。',
    saleExchangeRate: '按订单创建月份和售价币种自动取得汇率。',
    salePriceRmb: '由原币售价 × 汇率自动计算；请修改原币售价或币种。',
    supplierUnitPrice: '供应商单价来自关联报价或创建资料，请在对应报价流程维护。',
    confirmedLaborFee: '确认工费由关联工费流程产生，不能直接覆盖确认结果。',
    supplierNote: '供应商备注来自关联报价或创建资料。',
    importedTotal: '原表合计为导入参考值，不参与当前业务计算。',
    packagingImages: '包装图来自关联资料，可点击查看附件。',
    createMethod: '创建方式由系统记录。', createdAt: '创建时间由系统记录。', recordId: '记录 ID 由系统生成。',
    cadResult: 'CAD 结果通过原 CAD 确认操作产生；点击查看当前可办理操作。',
    sampleResult: '样品结果通过原样品确认操作产生；点击查看当前可办理操作。',
    status: '流程状态由流程操作更新；点击查看当前可办理操作。',
    orderStatus: '下单状态来自关联合同的下发、变更或撤回操作。',
  }
  if (['supplier', 'quoter'].includes(field) && (record.relatedQuoteAmbiguous || record.orderStatus)) return '已生成关联工费或合同，人员与供应商由原报价流程维护。'
  if (sources[field]) return sources[field]
  if (record.voided || record.complete) return '生产单已结束，当前资料已锁定。'
  if (field === 'needsMold' && record.orderType !== '大货') return '模具确认仅适用于大货订单。'
  if (['followerSku', 'followerRequirements', 'supplier', 'quoter'].includes(field)) return '仅当前跟单员在待确认供应商环节可修改；管理员沿用对应字段权限。'
  if (field === 'handler') return '仅业务负责人在待指派跟单员环节可修改。'
  if (field === 'finalConfirmationImages') return '仅当前跟单员在待确认样品环节可上传；点击查看已有图片。'
  if (field in productionTableAttachmentSlots) return '附件上传沿用当前负责人和流程环节权限；点击查看已有附件。'
  return '当前身份或流程环节不可修改此资料；业务资料在指派跟单前由业务负责人编辑。'
}
