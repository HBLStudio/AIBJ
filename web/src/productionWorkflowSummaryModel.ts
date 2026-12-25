export type ProductionWorkflowAssigneeKey = 'handler' | 'salesperson' | 'quoter' | 'purchaser'

export type ProductionWorkflowSummaryState = {
  message: string
  role: string | null
  assignee: ProductionWorkflowAssigneeKey | null
}

const waitingSteps: Record<string, { role: string; assignee: ProductionWorkflowAssigneeKey }> = {
  待提交CAD: { role: '跟单员', assignee: 'handler' },
  待确认CAD: { role: '业务员', assignee: 'salesperson' },
  待确认供应商: { role: '跟单员', assignee: 'handler' },
  工费确认中: { role: '报价员', assignee: 'quoter' },
  待合同下单: { role: '采购员', assignee: 'purchaser' },
  待提交模具影像: { role: '跟单员', assignee: 'handler' },
  待确认模具影像: { role: '业务员', assignee: 'salesperson' },
  待提交样品图: { role: '跟单员', assignee: 'handler' },
  待确认样品: { role: '业务员', assignee: 'salesperson' },
  待重新做判断: { role: '跟单员', assignee: 'handler' },
  待确认暂停: { role: '跟单员', assignee: 'handler' },
  已暂停: { role: '业务员', assignee: 'salesperson' },
  待确认启用: { role: '跟单员', assignee: 'handler' },
  待确认作废: { role: '跟单员', assignee: 'handler' },
}

export function productionWorkflowSummaryState(status: string, options: { skipLaborConfirmation?: boolean; remakeResult?: string | null } = {}): ProductionWorkflowSummaryState {
  if (status === '已完成') return { message: '生产流程已完成，无需继续处理。', role: null, assignee: null }
  if (status === '已作废') return { message: options.remakeResult === '确认退货' ? '该生产单已确认退货，流程不再继续。' : '该生产单已作废，流程不再继续。', role: null, assignee: null }
  if (status === '待确认暂停') return { message: '原流程推进已锁定，等待跟单联系供应商并上传确认截图。', role: '跟单员', assignee: 'handler' }
  if (status === '已暂停') return { message: '生产已暂停，原流程推进已锁定，等待业务发起启用或作废。', role: '业务员', assignee: 'salesperson' }
  if (status === '待确认启用') return { message: '等待跟单联系供应商并上传确认截图后恢复原生产环节。', role: '跟单员', assignee: 'handler' }

  const step = waitingSteps[status]
  if (status === '工费确认中') return { message: '工费审核完成后进入合同下单。', role: step.role, assignee: step.assignee }
  if (status === '待合同下单') return { message: options.skipLaborConfirmation ? '已跳过工费审核。' : '工费审核已完成。', role: step.role, assignee: step.assignee }
  return { message: '等待处理。', role: step?.role ?? '当前负责角色', assignee: step?.assignee ?? null }
}
