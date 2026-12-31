import { productionListRestrictedFields } from '../../shared/production-list-fields'
import { productionStatusDisplayLabel } from '../../shared/production-workspace-views'
import { productionCellEditor, type ProductionTableAccess } from './productionTableEditing'
import { productionTableUploadSlot } from './productionTableFieldPolicy'
import type { ProductionListRecord } from './productionWorkspaceTypes'
import type { WorkspaceField } from './workspaceListModel'
import { productionColumnOwnership } from './productionColumnOwnership'

type FieldHelp = { meaning: string; values?: string; edit: string }
const salesEdit = '业务负责人（业务员、设计开发或报价员）在待指派跟单员时可编辑；超级管理员按业务资料权限可编辑。'
const assignmentEdit = '业务负责人或超级管理员在待指派跟单员时，具备指派权限可编辑。'
const followerEdit = '当前跟单员在提交工费审核前可编辑；超级管理员按跟单资料权限可编辑。'
const supplierEdit = '当前跟单员或超级管理员在待确认供应商时，具备确认供应商权限且关联工费未冲突、合同状态为空时可编辑。'
const salesUpload = '业务负责人或超级管理员在待指派跟单员时，具备业务资料编辑权限可追加上传。'
const sourceOnly = '列表只读，由来源资料或系统维护。'
const timelinessTime = '取本单最终有效轮次，按北京时间显示。未完成、跳过环节或无办理记录时留空。'
const timelinessDays = '按北京时间的自然日计算，同日完成为 0。起点或终点缺失时留空。'
const timelinessReadonly = '列表只读，由办理记录更新。'

export const productionColumnHelp: Record<string, FieldHelp> = {
  status: { meaning: '同时显示生产流程与合同下单进展，流程在前、下单在后。', values: '两项以“·”连接，列宽不足时上下显示；固定在第一项业务字段并冻结。流程使用本单当前办理阶段，下单使用关联合同的下发、变更或撤回状态，缺失显示“—”；关联工费不唯一时保留异常提示。', edit: '列表只读，由流程办理和关联合同操作更新。' },
  image: { meaning: '用于识别产品的生产单图片。', values: '图片附件，可预览和下载；新增图片每类最多 10 个，单文件及本次新增附件合计不超过 1024MB。', edit: salesUpload },
  mabangOrder: { meaning: '生产单关联的马帮单号。', values: '文本，最多 200 字，可清空；文字“0”按单号保留。', edit: '本单业务负责人（业务员、设计开发或报价员）或超级管理员具备业务资料编辑权限时，可随时修改，包括已完成或已作废的生产单。' },
  sku: { meaning: '仅在生产列表上下对照两项 SKU；蓝色内容标签为业务、绿色内容标签为跟单。', values: '上方业务 SKU、下方跟单 SKU，各自换行，标签只显示编码内容；工费审核、合同下单及导出仍使用原有单个 SKU。仍按当前阅读权限及下单状态控制可见范围。暂不可阅读且跟单 SKU 已填写时，下方显示 ******；未填写显示 —，文字“0”保留。', edit: '此列只读，不支持直接编辑、粘贴、清空或填充；维护来源资料请使用具备权限的「业务 SKU」或「跟单 SKU」字段。' },
  businessSku: { meaning: '业务负责人填写的产品编码。', edit: salesEdit },
  followerSku: { meaning: '跟单产品编码；设计开发同步单随业务 SKU 更新。', edit: followerEdit + '设计开发同步单只读，请维护业务 SKU。' },
  productionRequirements: { meaning: '业务负责人填写的产品制作要求。', values: '多行文本，最多 8000 字。', edit: salesEdit },
  aiGeneratedSku: { meaning: '点击单元格内的「AI生成SKU」按钮，只使用本单「跟单生产要求」生成SKU并写回此列。', values: '生成结果保存在本地生产单，可再次生成。', edit: '生产管理可见人员均可触发，不受流程阶段限制；生成期间此单元格锁定，手动调整结果仍需跟单资料编辑权限。' },
  followerRequirements: { meaning: '跟单生产要求；设计开发同步单随业务生产要求更新。', values: '多行文本，最多 8000 字。', edit: followerEdit + '设计开发同步单只读，请维护业务生产要求。' },
  orderType: { meaning: '区分样品或大货，决定适用的后续流程。', edit: assignmentEdit },
  urgency: { meaning: '订单的交期紧急程度。', edit: assignmentEdit },
  orderQuantity: { meaning: '本次订单的下单数量。', values: '不小于 0 的数字；允许 0，不能为空。', edit: assignmentEdit },
  style: { meaning: '产品所属的款式分类。', edit: salesEdit },
  material: { meaning: '产品使用的材质分类。', edit: salesEdit },
  expectedQuantity: { meaning: '业务预计的大货数量，供后续生产参考。', edit: salesEdit },
  needsCadConfirmation: { meaning: '是否经过跟单提交CAD图、业务确认CAD图环节。', edit: assignmentEdit },
  needsProductImages: { meaning: '选择不需要时不跳过「跟单提交产品影像」环节：跟单可在桌面端或手机端免传影像提交，确认后直接入库发货，不再进入业务确认。', edit: assignmentEdit },
  needsMold: { meaning: '大货是否需要由跟单提交版种影像、再由业务确认；样品不适用。', edit: assignmentEdit + '仅大货可修改。' },
  salePrice: { meaning: '按售价单位计价的销售单价，尚未换算人民币。', edit: salesEdit },
  saleCurrency: { meaning: '原币售价使用的币种。', edit: salesEdit },
  saleExchangeRate: { meaning: '订单创建月份对应币种的人民币汇率快照。', values: '1 单位原币对应的人民币金额；由月份与币种自动取得。', edit: '列表只读，由汇率配置自动取得。' },
  salePriceRmb: { meaning: '原币售价换算为人民币后的单价。', values: '人民币金额 = 售价（原币）× 汇率。', edit: '列表只读；通过原币售价或售价单位更新。' },
  customerVersionFee: { meaning: '业务报给客户的版费。', edit: salesEdit },
  quoteDetails: { meaning: '业务维护的报价明细说明。', values: '多行文本，最多 8000 字。', edit: salesEdit },
  remark: { meaning: '生产单业务备注，由业务负责人填写。', values: '多行文本，最多 8000 字。', edit: salesEdit },
  sampleResult: { meaning: '业务确认产品后的处理结果。', edit: '列表只读；由具备样品或大货确认权限的业务负责人通过当前环节提交。' },
  handler: { meaning: '当前负责这张生产单的跟单员。', values: '在职且可指派的跟单员。', edit: assignmentEdit },
  salesperson: { meaning: '生产单归属的业务负责人，沿用创建人归属规则。', values: '人员姓名。', edit: sourceOnly },
  quoter: { meaning: '确认供应商时指定的报价员，负责后续工费处理。', values: '系统提供的在职报价员候选。', edit: supplierEdit },
  purchaser: { meaning: '供应商名录中关联的采购员。', values: '人员姓名；随供应商匹配。', edit: '列表只读，修改供应商后自动匹配。' },
  supplier: { meaning: '当前跟单选择的供货方。', values: '供应商名录中的有效供应商，须关联采购员。', edit: '待确认供应商时，当前跟单员或有办理权限的超级管理员可在首次确认前编辑。通过「退回给跟单员修改资料」回到待确认供应商时，也可在此列保存供应商。工费已退回跟单且合同从未下发的单据同样可以保存。重新确认供应商时继续使用原工费和合同。' },
  laborFlow: { meaning: '跟单确认供应商时选择是否需要工费审核。', values: '是、否；选择否沿用易发配件或 K 金的现有校验，历史未选择时默认按是处理。', edit: '当前跟单员或具备对应权限的管理员可在待确认供应商阶段用复选框预选并保存；确认供应商时会自动带入，仍可核对后提交。' },
  supplierUnitPrice: { meaning: '关联报价或创建资料中的供应商单价。', values: '来源金额，可为空。', edit: sourceOnly },
  gramWeight: { meaning: '产品资料中的克重。', values: '不小于 0 的数字，单位为克，可为空。', edit: salesEdit },
  castingWeight: { meaning: '产品资料中的倒模重量。', values: '不小于 0 的数字，单位为克，可为空。', edit: salesEdit },
  importedTotal: { meaning: '原表导入的合计参考，不参与当前业务金额计算。', values: '保留来源文本，不自动重新计算。', edit: sourceOnly },
  customerLogos: { meaning: '客户提供的 LOGO 图片资料。', values: '图片附件，可预览和下载；每类最多 10 个，单文件及本次新增附件合计不超过 1024MB。', edit: salesUpload },
  dxfFiles: { meaning: '归入镭射 DXF 分类的生产文件。', values: '附件，不限制扩展名或 MIME；每类最多 10 个，单文件及本次新增附件合计不超过 1024MB。', edit: salesUpload },
  packagingImages: { meaning: '关联资料中的包装图片。', values: '图片附件，可预览和下载。', edit: sourceOnly },
  cadImages: { meaning: '跟单提交的CAD图。', values: '支持图片、视频或 PDF，可预览或下载。', edit: '当前跟单员或超级管理员在提交工费审核前，具备跟单资料编辑权限可上传、替换或删除。' },
  sampleImages: { meaning: '当前生产单由跟单提交的产品影像，包含样品或大货的照片和视频；流程推进后仍可查看。', values: '图片或视频附件，可预览和下载；没有附件时显示为空。', edit: '此列只读；本单跟单员通过手机「跟单提交产品影像」办理上传，照片必填，视频可选，沿用原负责人、设备和阶段限制。' },
  moldImages: { meaning: '当前生产单已提交的版种影像，流程推进后仍可查看。', values: '图片或视频附件，可预览和下载；没有附件时显示为空。', edit: '此列只读；本单跟单员使用手机提交版种照片，视频可选，本单业务员确认后进入跟单提交产品影像。' },
  finalConfirmationImages: { meaning: '供应商确认所需图片；设计开发同步单随CAD图更新。', values: '必填，仅图片附件，可预览和下载；每单最多 10 个，单文件及本次新增附件合计不超过 1024MB。', edit: '设计开发同步单只读，请维护CAD图。其他生产单由当前被指派跟单员或超级管理员具备跟单资料编辑权限时，在任意流程阶段添加或移除，包括已完成或已作废记录。' },
  createMethod: { meaning: '生产单的创建来源分类。', values: '人工创建、系统创建；报价系统、涨价和样品转大货归为系统创建。', edit: '只读，由系统记录。' },
  createdAt: { meaning: '生产单在系统中创建的时间。', values: '按北京时间展示的日期和时间。', edit: '只读，由系统记录。' },
  updatedAt: { meaning: '本地生产单记录最近一次更新的时间，包括系统同步等更新。', values: '按北京时间展示到秒；缺失时显示“—”，不使用创建时间代替。', edit: '只读，由系统记录，不能手动填写或清空。' },
  pushedAt: { meaning: '业务首次完成指派跟单流程的时间（北京时间），后续改派或重办不刷新。', values: '读取本生产单首次成功完成业务指派跟单的历史记录；只选择或保存跟单员不计时。创建时自动完成指派的采用该次成功记录；缺少可核对历史时显示“—”。', edit: '只读，由系统记录，不能手动填写或清空。' },
  supplierConfirmedAt: { meaning: '本单最终一次有效的「跟单确认供应商」办理时间。', values: timelinessTime, edit: timelinessReadonly },
  cadConfirmedAt: { meaning: '业务最终确认本单 CAD 图可生产的办理时间。', values: timelinessTime, edit: timelinessReadonly },
  procurementOrderedAt: { meaning: '采购对本单关联合同最终一次有效的「下发供应商」办理时间。', values: timelinessTime, edit: timelinessReadonly },
  samplePhotosSubmittedAt: { meaning: '本单跟单员最终一次有效提交产品影像的时间。', values: timelinessTime, edit: timelinessReadonly },
  supplierConfirmationDays: { meaning: '从「业务指派跟单时间」到「跟单确认供应商时间」。', values: timelinessDays, edit: timelinessReadonly },
  cadDrawingDays: { meaning: '从「业务指派跟单时间」到「业务确认CAD时间」。', values: timelinessDays, edit: timelinessReadonly },
  laborConfirmationDays: { meaning: '从提交给报价员核算工费到采购实际下发。退回给报价员重新核算后，按本轮重新起算。', values: timelinessDays, edit: timelinessReadonly },
  supplierProductionDays: { meaning: '从「采购下单时间」到「跟单提交产品影像」。', values: timelinessDays, edit: timelinessReadonly },
  fullProcessDays: { meaning: '从「业务指派跟单时间」到「跟单提交产品影像」。', values: timelinessDays, edit: timelinessReadonly },
  recordId: { meaning: '用于定位生产单的记录编号。', values: '优先生产单业务编号，其次飞书关联记录编号，最后为本地记录编号。', edit: '只读，由系统生成或关联。' },
}

export function productionColumnHelpDetails(field: WorkspaceField, records: ProductionListRecord[], access: ProductionTableAccess) {
  const help = productionColumnHelp[field.id]
  if (!help) return null
  const statusValues = field.id === 'status' ? [...new Set([...(field.options ?? []).map((value) => productionStatusDisplayLabel(value, null, null)), '业务确认样品', '业务确认大货', '报价处理工费', '老板审核工费'])].join('、') : null
  const values = statusValues ? [help.values, statusValues].filter(Boolean).join(' ') : help.values ?? (field.options?.length ? field.options.join('、') : field.type === 'number' ? '不小于 0 的数字，可为空；明确的 0 保留。' : '文本，可为空。')
  const baseRead = productionListRestrictedFields.has(field.id)
    ? '具备工作台访问权限的超级管理员、跟单员、设计开发、报价员可在生产单可见范围内阅读；仅阅读、可编辑已配置生产数据范围时可读全部。未配置上述范围时，含普通业务员角色且非超级管理员时不可见。'
    : '有生产数据工作台访问权限且记录可见的用户可阅读；业务负责人看本人归属、跟单员看本人负责，超级管理员及已配置生产数据范围的仅阅读、可编辑可看全部。'
  const read = baseRead + (['sku', 'followerSku'].includes(field.id) ? '未配置上述范围且含普通业务员角色且非超级管理员时，除本单业务跟单为本人兼任且沿用既有阅读权限外，跟单 SKU 在合同已下发或已变更后才可阅读；此前已填写的跟单 SKU 以 ****** 遮挡，跟单 SKU 列换行红字提示「待下单后显示」。' : '')
  const editable = records.some((record) => productionCellEditor(field.id, record, access) || productionTableUploadSlot(field.id, record, access))
  const current = field.id === 'aiGeneratedSku'
    ? !access.permissions ? '正在加载当前身份权限。' : '生成按钮只读取本单已保存的「跟单生产要求」；生成期间不可编辑，结果由系统写入此列。'
    : !access.permissions ? '正在加载当前身份权限。' : !records.length ? '当前页暂无记录可编辑。' : editable ? field.id === 'mabangOrder' ? '当前页有可编辑记录；按本单业务归属和业务资料编辑权限校验，不受流程阶段限制。' : field.id === 'finalConfirmationImages' ? '当前页有可编辑记录；权限依据当前跟单归属和跟单资料编辑权限校验。' : '当前页有可编辑记录；逐条校验归属与角色权限，本单业务员和跟单员为同一人时，本人编辑不受流程阶段限制。' : '当前页该字段为只读。' + (['status', 'orderStatus', 'sampleResult', 'laborFlow'].includes(field.id) ? '流程字段请通过当前环节办理。' : '')
  const sameOwnerRule = productionColumnOwnership(field.id) !== 'readonly' ? '本单业务员和跟单员为同一人时，本人维护此字段不受流程阶段限制，包括已完成、已作废及退货；仍需具备当前角色的字段编辑及相应办理权限，已有工费或合同的关联保护继续生效。' : ''
  const closedEditRule = ['finalConfirmationImages', 'mabangOrder'].includes(field.id) ? '' : '除上述同人情况外，已完成或已作废记录不可直接编辑；'
  return { ...help, values, read, current, edit: help.edit + sameOwnerRule + closedEditRule + '实际操作以服务端权限校验为准。' }
}
