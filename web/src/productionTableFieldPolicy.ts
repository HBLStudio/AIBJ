import type { ProductionListRecord } from './productionWorkspaceTypes'
import type { ProductionTableAccess } from './productionTableEditing'
import { productionSalesUploadFields } from './productionColumnOwnership'
import { productionRecordAccess } from './productionRecordAccess'
import { productionDesignSyncedFields } from '../../shared/production-design-sync'

const followerLockedUploadStatuses = new Set(['', '待指派跟单员', '待确认作废', '结单待审核', '已完成', '已结单', '已作废', '退货'])

export const productionTableAttachmentSlots = { image: 'productImages', customerLogos: 'customerLogos', dxfFiles: 'dxfFiles', packagingImages: 'packagingImages', cadImages: 'cadImages', finalConfirmationImages: 'finalConfirmationImages' } as const
export function productionTableUploadSlot(field: string, record: ProductionListRecord, access: ProductionTableAccess) {
  if (record.finalConfirmationFromCad && field === 'finalConfirmationImages') return null
  if (record.designSourceSync && productionDesignSyncedFields.has(field)) return null
  const { sales, follower, sameOwner: sameOwnerFollower, workspaceEditor } = productionRecordAccess(record, access)
  if (follower && field === 'finalConfirmationImages') return 'finalConfirmationImages'
  if (workspaceEditor) {
    if (sales && productionSalesUploadFields.has(field)) return productionTableAttachmentSlots[field as 'image' | 'customerLogos' | 'dxfFiles']
    if (follower && (field === 'cadImages' || field === 'image')) return productionTableAttachmentSlots[field as 'cadImages' | 'image']
    return null
  }
  if (!sameOwnerFollower && (record.complete || record.voided)) return null
  if ((sameOwnerFollower || record.status === '待指派跟单员') && sales && productionSalesUploadFields.has(field)) return productionTableAttachmentSlots[field as 'image' | 'customerLogos' | 'dxfFiles']
  const followerInProgress = !record.voided && !record.complete && !followerLockedUploadStatuses.has(record.status)
  if ((sameOwnerFollower || followerInProgress) && follower && (field === 'cadImages' || field === 'image')) {
    return productionTableAttachmentSlots[field as 'cadImages' | 'image']
  }
  return null
}

export function productionTableFieldAction(field: string) {
  if (['sampleImages', 'moldImages'].includes(field)) return 'attachment'
  if (field in productionTableAttachmentSlots) return 'attachment'
  if (['cadResult', 'sampleResult', 'status', 'orderStatus'].includes(field)) return 'workflow'
  if (['salesperson', 'purchaser', 'supplierUnitPrice', 'confirmedLaborFee', 'supplierNote', 'importedTotal'].includes(field)) return 'source'
  return null
}

export function productionTableReadOnlyReason(field: string, record: ProductionListRecord) {
  if (record.finalConfirmationFromCad && field === 'finalConfirmationImages') return '设计开发生产单的最终确认图片使用本单CAD图，只读；请在CAD图中维护。'
  if (record.designSourceSync && productionDesignSyncedFields.has(field)) return '此项自动同步，不能单独修改；请维护「业务 SKU」「业务生产要求」或「CAD图」中的对应来源，保存后同步更新。'
  const sources: Record<string, string> = {
    sku: 'SKU 列只读，第一行业务 SKU、第二行跟单 SKU，按当前阅读权限及下单状态显示；维护来源资料请使用具备权限的「业务 SKU」或「跟单 SKU」字段。',
    sampleImages: '可随时查看已提交的产品影像，包含样品或大货的照片和视频；上传仍通过当前流程操作办理。',
    moldImages: '可随时查看已提交的版种影像；上传仍通过当前流程操作办理。',
    salesperson: '业务员来自生产单创建人，沿用原归属规则。',
    purchaser: '采购员由供应商名录自动匹配；修改供应商后同步更新。',
    saleExchangeRate: '按订单创建月份和售价币种自动取得汇率。',
    salePriceRmb: '由原币售价 × 汇率自动计算；请修改原币售价或币种。',
    supplierUnitPrice: '供应商单价（参考）来自关联报价或创建资料，请在对应报价流程维护。',
    confirmedLaborFee: '报价员建单时填写的工费参考金额；列表只读，不随关联工费审核结果更新。',
    supplierNote: '供应商备注来自关联报价或创建资料。',
    importedTotal: '原表合计为导入参考值，不参与当前业务计算。',
    packagingImages: '包装图来自关联资料，可点击查看附件。',
    createMethod: '创建方式由系统记录。', createdAt: '创建时间由系统记录。', updatedAt: '更新时间由系统记录，不能手动修改。', pushedAt: '业务首次完成指派跟单流程的时间，由系统记录，后续改派不刷新，不能手动修改。', recordId: '记录编号由系统生成或关联。',
    cadResult: 'CAD图结果通过原CAD图确认操作产生；点击查看当前可办理操作。',
    sampleResult: '产品确认结果通过样品或大货确认操作产生；点击查看当前可办理操作。',
    status: '状态包含生产流程与合同下单进展，由对应流程操作更新。',
    orderStatus: '下单状态来自关联合同的下发、变更或撤回操作。',
  }
  if (field === 'quoter' && (record.relatedQuoteAmbiguous || record.orderStatus)) return '已生成关联工费或合同，报价员由原报价流程维护。'
  if (field === 'supplier' && record.relatedQuoteAmbiguous) return '关联工费记录不唯一，暂不可在列表直接修改供应商。'
  if (sources[field]) return sources[field]
  if (field === 'finalConfirmationImages') return '仅当前被指派跟单员具备跟单资料编辑权限时可添加或移除；点击查看已有图片。'
  if (field === 'mabangOrder') return '本单业务负责人、进行中生产单的跟单员或超级管理员可随时修改马帮单号。'
  if (field === 'needsMold' && record.orderType !== '大货') return '版种确认仅适用于大货订单。'
  if (record.salesperson?.unionId && record.salesperson.unionId === record.handler?.unionId) return '本单业务员与跟单员为同一人，本人可按本单业务、跟单两类职责的已发布权限维护资料，无需切换身份且不受流程阶段限制；系统只读及关联工费、合同保护仍保留。'
  if (record.voided || record.complete) return '生产单已结束，当前资料已锁定。'
  if (field === 'laborFlow') {
    if (record.relatedQuoteAmbiguous || record.orderStatus) return '已生成关联工费或合同，工费审核选择已锁定。'
    if (record.status !== '待确认供应商') return '仅待确认供应商阶段可预选工费审核；列表选择保存后由确认供应商操作正式提交。'
    return '仅当前跟单员或具备对应权限的管理员可在此阶段修改；正式选择仍由确认供应商操作提交。'
  }
  if (['followerSku', 'followerRequirements', 'cadImages', 'supplier'].includes(field)) return '仅当前跟单员在进行中生产单可修改；修改后会同步关联合同并发送变更通知。'
  if (field === 'quoter') return '仅当前跟单员在待确认供应商环节可修改；管理员沿用对应字段权限。'
  if (field === 'handler') return '仅业务负责人在待指派跟单员环节可修改。'
  if (field in productionTableAttachmentSlots) return '附件上传沿用当前负责人和流程环节权限；点击查看已有附件。'
  return '当前身份或流程环节不可修改此资料；业务资料在指派跟单前由业务负责人编辑。'
}
