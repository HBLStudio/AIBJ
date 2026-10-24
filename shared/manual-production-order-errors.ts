export const manualProductionTextFields = {
  handlerId: { code: 'handler', label: '跟单员', max: 200 },
  sku: { code: 'sku', label: '业务 SKU', max: 200 },
  productionRequirements: { code: 'requirements', label: '生产要求（业务填写）', max: 8_000 },
  mabangOrder: { code: 'mabang_order', label: '马帮订单', max: 200 },
  quoteDetails: { code: 'quote_details', label: '报价明细', max: 20_000 },
  remark: { code: 'remark', label: '备注', max: 8_000 },
} as const
export const manualProductionNumberFields = {
  orderQuantity: { code: 'quantity', label: '下单数量' },
  expectedQuantity: { code: 'expected_quantity', label: '预计大货数量' },
  salePrice: { code: 'sale_price', label: '售价' },
  customerVersionFee: { code: 'customer_fee', label: '收取客户的版费（RMB）' },
} as const

export const manualProductionErrorMessages: Record<string, string> = {
  ...Object.fromEntries(Object.values(manualProductionTextFields).flatMap(({ code, label, max }) => [
    [`production_order_${code}_required`, `请填写${label}。`],
    [`production_order_${code}_invalid`, `${label}格式不正确，请重新填写。`],
    [`production_order_${code}_too_long`, `${label}不能超过 ${max} 个字符。`],
  ])),
  ...Object.fromEntries(Object.values(manualProductionNumberFields).flatMap(({ code, label }) => [
    [`production_order_${code}_required`, `请填写${label}。`],
    [`production_order_${code}_invalid`, `${label}必须是不小于 0 的有效数字。`],
    [`production_order_${code}_too_long`, `${label}不能超过 40 个字符。`],
  ])),
  production_order_handler_required: '请选择跟单员。',
  production_order_handler_invalid: '所选跟单员不可用，请刷新后重试。',
  production_order_type_required: '请选择订单类型（样品或大货）。',
  production_order_needs_mold_required: '请选择是否需要确认模具。',
  production_order_needs_mold_invalid: '是否需要确认模具格式不正确，请重新选择。',
  production_order_needs_cad_confirmation_required: '请选择是否需要确认 CAD。',
  production_order_needs_cad_confirmation_invalid: '是否需要确认 CAD 格式不正确，请重新选择。',
  production_order_material_required: '请选择材质。',
  production_order_material_invalid: '材质须从固定选项中选择，请重新选择。',
  production_order_style_required: '请选择款式。',
  production_order_style_invalid: '款式须从固定选项中选择，请重新选择。',
  production_order_urgency_required: '请选择紧急程度（紧急或正常交期）。',
  production_order_payload_invalid: '生产单表单数据解析失败，请重新提交；若仍失败，请刷新页面后重试。',
  production_order_upload_invalid: '生产单附件上传未完成或文件无法读取，请重新选择附件后提交。',
  production_order_attachments_too_large: '生产单附件合计不能超过 16MB，请减少附件或压缩后重试。',
  production_order_create_failed: '生产单保存失败，请稍后重试。',
  production_order_use_workspace: '已开启灰度，请前往生产数据工作台新建生产单。',
  production_order_exchange_rate_missing: '当前售价单位缺少本月汇率，请先在操作设置中维护汇率。',
}
