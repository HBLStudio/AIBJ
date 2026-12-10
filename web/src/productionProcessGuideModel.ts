export const productionGuideRoles = [
  { id: 'all', label: '全流程' },
  { id: 'sales', label: '业务员' },
  { id: 'follower', label: '跟单员' },
  { id: 'quoter', label: '报价员' },
  { id: 'boss', label: '老板' },
  { id: 'purchaser', label: '采购员' },
] as const

export type ProductionGuideRole = (typeof productionGuideRoles)[number]['id']
export type ProductionGuideField = { label: string; required?: boolean; when?: string }
export type ProductionGuideStep = {
  id: string
  role: Exclude<ProductionGuideRole, 'all'>
  title: string
  icon: 'create' | 'people' | 'cad' | 'check' | 'supplier' | 'price' | 'contract' | 'camera' | 'package'
  where: string
  action: string
  fields: ProductionGuideField[]
  check?: string[]
  tip?: string
  condition?: string
  bulkOnly?: boolean
}

const required = (label: string, when?: string): ProductionGuideField => ({ label, required: true, when })
const optional = (label: string): ProductionGuideField => ({ label })

// Names and requirements are checked against the creation form, action forms,
// validateProductionListAction, confirmProductionSupplier and media validation.
// Review-only values are kept separate from fields that users must enter.
export const productionGuideSteps: ProductionGuideStep[] = [
  {
    id: 'create', role: 'sales', title: '新建生产单', icon: 'create', where: '生产数据 → 新建生产单',
    action: '填写建单资料，创建生产单。', condition: '人工建单；从报价下单可带入资料',
    fields: [required('产品图'), required('业务生产要求'), required('款式'), required('材质'), required('订单类型'), required('下单数量'), required('紧急程度'), required('需要确认CAD图'), required('是否需要提供产品影像'), required('需要确认版种', '大货'), optional('业务SKU'), optional('马帮单号'), optional('跟单员')],
    tip: '选填补充：客户LOGO、DXF文件、预计大货数量、售价、售价单位、客户版费、报价明细、生产单业务备注。下单数量允许为 0；跟单员可稍后指派。',
  },
  {
    id: 'assign', role: 'sales', title: '业务指派跟单', icon: 'people', where: '生产数据 → 操作 → 指派跟单员',
    action: '补齐订单资料，选择负责本单的跟单员并确认。',
    fields: [required('跟单员'), required('订单类型'), required('下单数量'), required('需要确认CAD图'), required('是否需要提供产品影像'), required('需要确认版种', '大货'), optional('紧急程度')],
    tip: '已有资料会带入，无需重复填写；无需确认CAD图时直接进入供应商确认。业务员与跟单员为同一人时，前置环节直接进入供应商确认，缺少的订单资料仍须补齐。',
  },
  {
    id: 'cad-submit', role: 'follower', title: '跟单提交CAD图', icon: 'cad', where: '生产数据 → 操作 → 提交CAD图',
    action: '上传并提交CAD图，交业务员确认。', condition: '需要确认CAD图时',
    fields: [required('CAD图')], tip: '已保存的CAD图可直接提交；上传新文件会替换当前版本。支持照片、视频或 PDF。',
  },
  {
    id: 'cad-review', role: 'sales', title: '业务确认CAD图', icon: 'check', where: '生产数据 → 操作 → 确认CAD图',
    action: '查看CAD图，选择「可生产」或「重画」。', condition: '需要确认CAD图时',
    fields: [required('处理结果'), required('原因', '选择重画')], check: ['CAD图'],
    tip: '可生产 → 跟单确认供应商；重画 → 跟单重新提交CAD图。',
  },
  {
    id: 'supplier', role: 'follower', title: '跟单确认供应商', icon: 'supplier', where: '生产数据 → 操作 → 确认供应商',
    action: '补齐跟单资料，确认供应商与报价员后继续。',
    fields: [required('跟单 SKU'), required('跟单生产要求'), required('最终确认图片'), required('供应商'), required('报价员'), required('需要工费审核')],
    check: ['采购员（选择供应商后自动带出）'],
    tip: '供应商须已配置采购员。仅易发配件或 K 金订单可选择不需要工费审核，直接进入合同下单。最终确认图片如显示为自动同步CAD图，请在CAD图中维护。',
  },
  {
    id: 'quote-labor', role: 'quoter', title: '报价处理工费', icon: 'price', where: '工费审核 → 本单详情',
    action: '核对生产资料、完善报价明细，保存后提交审核。', condition: '需要工费审核时',
    fields: [optional('报价明细'), optional('报价员备注')], check: ['供应商', '下单数量', '生产要求', '倒模重量'],
    tip: '从工费入口生成的生产单，提交前还须具备跟单员、供应商及供应商对应采购员。',
  },
  {
    id: 'review-labor', role: 'boss', title: '老板审核工费', icon: 'check', where: '工费审核 → 老板审核 → 本单详情',
    action: '核对并维护最终金额，点击「工费审核通过」。', condition: '需要工费审核时',
    fields: [optional('最终价格'), optional('最终版费')], check: ['报价格明细', '销售价格', '业务报给客户的版费'],
    tip: '最终价格保留三位小数。退回报价或退回跟单时，须填写退回原因。',
  },
  {
    id: 'contract', role: 'purchaser', title: '合同下单', icon: 'contract', where: '合同下单 → 选择单据 → 导出下发',
    action: '核对当前合同资料，导出并下发合同。',
    fields: [], check: ['供应商（须为有效供应商）', 'SKU', '下单数量', '生产要求', '最终价格', '最终版费'],
    tip: '本步骤核对已保存资料，无需重复录入。需先通过工费审核，或已按适用规则跳过工费审核。下发后按已选的版种和产品影像要求继续。',
  },
  {
    id: 'mold-submit', role: 'follower', title: '跟单提交版种影像', icon: 'camera', where: '手机 → 生产数据 → 本单影像办理',
    action: '使用手机提交版种照片，视频可选。', condition: '大货且需要确认版种时', bulkOnly: true,
    fields: [required('版种照片'), optional('版种视频（可选）')], tip: '照片必填，视频可选；已保存的有效影像可参与校验。',
  },
  {
    id: 'mold-review', role: 'sales', title: '业务确认版种影像', icon: 'check', where: '生产数据 → 操作 → 确认版种影像',
    action: '查看版种照片；如有视频一并查看，确认后按「是否需要提供产品影像」进入后续环节。', condition: '大货且需要确认版种时', bulkOnly: true,
    fields: [], check: ['版种影像（照片必填，视频可选）'], tip: '直接确认，无需另填处理结果或文字。',
  },
  {
    id: 'product-submit', role: 'follower', title: '跟单提交产品影像', icon: 'camera', where: '手机或电脑 → 生产数据 → 本单办理',
    action: '需要提供产品影像时用手机提交照片（视频可选）；不需要产品影像时无需上传，跟单在桌面端或手机端确认提交后直接入库发货，不再进入业务确认。',
    fields: [required('产品照片', '需要提供产品影像'), optional('产品视频（可选）')], tip: '需要产品影像时照片必填、视频可选，须使用手机提交；不需要产品影像时电脑端、手机端和列表批量均可直接确认入库发货。',
  },
  {
    id: 'product-review', role: 'sales', title: '业务确认产品', icon: 'package', where: '生产数据 → 操作 → 确认样品／确认大货',
    action: '查看本轮产品影像并选择后续处理结果。',
    fields: [required('处理结果'), required('大货数量', '样品选择确认做大货'), required('需要确认版种', '样品选择确认做大货'), required('是否需要提供产品影像', '样品选择确认做大货')], check: ['产品影像'],
    tip: '选择不需要提供产品影像时，由跟单在「跟单提交产品影像」步骤直接确认入库发货，无需再经业务确认。需要产品影像时，样品：入库发货 → 完成；确认做大货 → 重新选择是否需要确认版种及提供产品影像，创建大货单；重新做 → 跟单判断。大货数量须为大于 0 的整数。',
  },
]

export function productionGuidePath(orderType: '样品' | '大货') {
  return productionGuideSteps.filter((step) => orderType === '大货' || !step.bulkOnly)
    .map((step, index) => ({ ...step, number: index + 1,
      ...(step.id === 'product-review' ? {
        title: `业务确认${orderType}`,
        ...(orderType === '大货' ? { fields: [required('处理结果')], tip: '大货选择不需要提供产品影像时，由跟单在「跟单提交产品影像」步骤免传影像直接入库完结，无需再经业务确认大货。需要产品影像时，选择「入库发货」完成当前生产单；影像有误可选择「退回重交影像」。' } : {}),
      } : {}),
    }))
}
