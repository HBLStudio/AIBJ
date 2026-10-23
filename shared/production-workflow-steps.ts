export type ProductionWorkflowStep = {
  key: string
  label: string
  state: 'done' | 'current' | 'upcoming'
}

type ProductionWorkflowStepOptions = {
  createMethod?: string | null
  hasCadImages?: boolean
  cadResult?: string | null
  workflowEvents?: ReadonlyArray<{ action: string }>
}

const stepDefinitions = [
  { key: 'handler-assign', label: '业务指派跟单', statuses: ['待指派跟单员'] },
  { key: 'cad-submit', label: '跟单提交CAD', statuses: ['待提交CAD'] },
  { key: 'cad-review', label: '业务确认CAD', statuses: ['待确认CAD'] },
  { key: 'supplier', label: '跟单确认供应商', statuses: ['待确认供应商'] },
  { key: 'labor', label: '等待工费审核', statuses: ['工费确认中'] },
  { key: 'contract', label: '等待合同下单', statuses: ['待合同下单'] },
  { key: 'sample-return', label: '跟单寄回样品', statuses: ['待寄回样品'] },
  { key: 'sample-media', label: '跟单提交样品影像', statuses: ['待提交样品图'] },
  { key: 'sample-review', label: '业务确认样品', statuses: ['待确认样品', '待重新做判断'] },
  { key: 'complete', label: '完成', statuses: ['已完成'] },
] as const

export function productionWorkflowSteps(status: string, orderType: string | null, options: ProductionWorkflowStepOptions = {}): ProductionWorkflowStep[] {
  const cadEventNames = new Set(['production_order.submit_cad', 'production_order.confirm_cad', 'submit_cad', 'confirm_cad'])
  const hasCadEvent = options.workflowEvents?.some((event) => cadEventNames.has(event.action)) ?? false
  const cadPathSkipped = options.createMethod === 'sample_to_bulk'
    && status !== '待提交CAD'
    && status !== '待确认CAD'
    && !hasCadEvent
  const cadPathIncluded = !cadPathSkipped
  const applicableDefinitions = (orderType === '样品' || orderType === '大货'
    ? stepDefinitions.map((step) => orderType === '大货' && step.key.startsWith('sample-')
      ? { ...step, label: step.key === 'sample-return' ? '跟单寄回大货' : step.key === 'sample-media' ? '跟单提交大货影像' : '业务确认大货' }
      : step)
    : stepDefinitions.filter((step) => !step.key.startsWith('sample-'))
  ).filter((step) => cadPathIncluded || !['cad-submit', 'cad-review'].includes(step.key))
  const currentIndex = applicableDefinitions.findIndex((step) => step.statuses.includes(status as never))
  const voided = status === '已作废' || status === '待确认作废'
  const steps = applicableDefinitions.map((step, index) => {
    const label = status === '待重新做判断' && step.key === 'sample-review' ? '跟单重做判断' : step.label
    const state: ProductionWorkflowStep['state'] = voided
      ? 'upcoming'
      : status === '已完成'
        ? 'done'
        : index === currentIndex
          ? 'current'
          : currentIndex >= 0 && index < currentIndex
            ? 'done'
            : 'upcoming'
    return { key: step.key, label, state }
  })
  if (voided) {
    return [
      ...steps.map((step) => ({ ...step, state: 'upcoming' as const })),
      { key: 'void', label: status === '待确认作废' ? '跟单确认作废' : '已作废', state: status === '已作废' ? 'done' as const : 'current' as const },
    ]
  }
  return steps
}

export function productionStepDescription(status: string, orderType?: string | null): string {
  if (orderType === '大货') {
    const bulkDescriptions: Record<string, string> = {
      待寄回样品: '收到大货后，在这里登记大货已寄回。',
      待提交样品图: '使用手机拍摄大货照片和视频，并提交给业务员确认。',
      待确认样品: '查看大货影像并确认入库发货，或退回重新制作。',
      待重新做判断: '确认大货是否重新制作或退货。',
    }
    if (bulkDescriptions[status]) return bulkDescriptions[status]
  }
  const descriptions: Record<string, string> = {
    待指派跟单员: '业务员选择跟单员并提交后，跟单员即可开始处理生产单。',
    待提交CAD: '上传 CAD 文件后提交，业务员会在下一步确认。',
    待确认CAD: '查看跟单提交的 CAD，并确认可生产、重画或作废。',
    待确认供应商: '确认供应商、报价员，以及是否需要进行工费审核。',
    工费确认中: '此单正在工费审核工作台处理。',
    待合同下单: '工费审核已通过，请在合同下单工作台完成下单。',
    待寄回样品: '收到样品后，在这里登记样品已寄回。',
    待提交样品图: '使用手机拍摄样品照片和视频，并提交给业务员确认。',
    待确认样品: '查看样品影像，并选择后续处理结果。',
    待重新做判断: '确认样品是否重新制作或退货。',
    待确认作废: '业务员申请了作废，请跟单员确认作废结果。',
    已完成: '生产流程已完成。',
    已作废: '此生产单已作废。',
  }
  return descriptions[status] ?? '查看当前生产流程并处理待办步骤。'
}
