import type { NotificationTone } from './business-notification-card.js'

const nextSteps: Record<string, string> = {
  'quote.approve': '请查看已通过的报价；需要生产时，可在报价详情下单。',
  'quote.return': '请查看退回原因，补充或修改资料后重新提交审核。',
  'quote.transfer': '请查看转交的报价资料，按当前审核状态接续处理。',
  'quote.approved_updated': '请核对本次更新后的产品资料和报价明细，后续以最新报价为准。',
  'quote.recognition_success': '请核对识别结果，补充或修正资料后提交审核。',
  'quote.recognition_timeout': '请检查源记录和同步任务；等待时间过长不代表识别已失败。',
  'quote.pre_recognition': '请返回新建报价页面查看识别状态与结果，核对后按页面提示继续处理。',
  'quote.submit_review': '请核对产品资料和报价明细，审核通过或填写原因退回。',
  'quote.urgent': '请优先查看待审核报价，核对资料后处理。',
  'labor.order_created': '请核对产品资料，完善工费后提交老板审核。',
  'labor.submit_review': '请核对工费与版费，审核通过或填写原因退回。',
  'labor.urgent': '请优先查看待审核工费，核对资料后处理。',
  'labor.approve': '请查看审核结果，后续由采购员在合同下单工作台下发合同。',
  'labor.return': '请查看退回原因，完善工费资料后重新提交审核；抄送跟单可查看原因并协助补充资料。',
  'labor.return_to_follower': '请查看退回原因，补充跟单资料并按当前流程重新提交。',
  'labor.update_labor': '请核对最新情况并重新核算工费，完成后提交老板审核。',
  'labor.supplier_contract': '请核对合同资料并下发供应商合同。',
  'labor.contract_changed': '请核对本次工费变更清单；如关联合同已下发供应商，请采购员重新导出 Excel 发送给供应商。',
  'production.contract_changed': '请核对本次变更清单；如关联合同已下发供应商，请采购员重新导出 Excel 发送给供应商。',
  'production.request_close': '请核对生产单及关联工费、合同，选择通过或拒绝结单申请。',
  'production.approve_close': '生产单已结束流程，可在结单视图查看；关联工费和合同也已归入结单视图。',
  'production.reject_close': '请查看拒绝原因，按原流程继续办理；资料完善后可重新申请结单。',
  'production.request_pause': '请跟单线下联系供应商确认收到暂停通知，并上传供应商确认截图提交。',
  'production.confirm_pause': '该生产单已暂停生产，原流程推进已锁定；如需恢复请由业务发起启用生产。',
  'production.request_resume': '请跟单线下联系供应商确认收到启用通知，并上传供应商确认截图提交。',
  'production.confirm_resume': '该生产单已恢复启用并回到原生产环节，请继续推进办理。',
  'contract.status_changed': '请核对合同下发状态与最新内容；如原合同已下发供应商，请及时通知供应商。',
  'contract.voided': '该供应商合同已作废；如原合同已下发供应商，请立即通知供应商停止生产或取消订单。',
  'alert.aggregate.summary': '请打开运维同步页面，检查失败任务与错误原因后按需重试。',
  'supplier.roster.purchaser_departed': '请在供应商花名册查看采购员为空的供应商并重新指派采购员。',
  'supplier.roster.duplicates': '请在供应商花名册核对同名供应商的采购员，处理重复归属。',
}

export function businessNotificationCopy(type: string, title: string, body: string | null | undefined) {
  const isProduction = type.startsWith('production.')
  const isLabor = type.startsWith('labor.')
  const isContract = type.startsWith('contract.')
  const isComment = type.endsWith('.comment')
  const isWithdrawal = type.endsWith('.comment_withdrawn')
  const scope = isProduction ? '生产流程' : isContract ? '合同下单' : isLabor ? '工费审核' : type.startsWith('quote.') ? '珠宝报价' : '系统提醒'
  const next = isComment ? '请查看完整评论及附件，按需回复或处理。' : nextSteps[type]
  const content = body?.trim() || '有一项业务更新，请查看详情。'
  let tone: NotificationTone = 'info'
  if (isWithdrawal) tone = 'warning'
  if (['quote.approve', 'quote.recognition_success', 'labor.approve'].includes(type)) tone = 'success'
  if (type === 'production.confirm_sample' && /已完成/.test(title)) tone = 'success'
  if (['quote.approve', 'production.approve_close', 'production.confirm_resume'].includes(type)) tone = 'success'
  if (['quote.return', 'quote.recognition_timeout', 'alert.aggregate.summary', 'labor.return', 'labor.return_to_follower', 'labor.contract_changed', 'labor.return_modification', 'labor.update_labor', 'production.void', 'production.request_pause', 'production.confirm_pause', 'production.request_resume', 'production.contract_changed', 'production.request_close', 'production.reject_close', 'supplier.roster.duplicates', 'supplier.roster.purchaser_departed', 'contract.status_changed', 'contract.return_modification'].includes(type)) tone = 'warning'
  if (type === 'contract.voided') tone = 'danger'
  if (type === 'production.confirm_cad' && /重画|作废/.test(title)) tone = 'warning'
  if (type === 'production.confirm_sample' && /重做|重新|退回/.test(title)) tone = 'warning'
  if (type === 'production.confirm_remake') tone = /退货/.test(title) ? 'danger' : 'info'
  if (type === 'production.confirm_void') tone = 'danger'
  if (type === 'production.void' && /已作废/.test(title)) tone = 'danger'
  return {
    title, scope, tone,
    body: next && !content.includes('下一步：') ? `${content}\n下一步：${next}` : content,
    recordLabel: isProduction ? '生产单编号' : isContract ? '合同 ID' : isLabor ? '工费 ID' : type === 'quote.pre_recognition' ? '预识别任务 ID' : type.startsWith('quote.') ? '报价 ID' : '记录 ID',
    buttonLabel: isProduction ? '查看生产列表' : isContract ? '查看合同' : isLabor ? '查看工费' : type === 'quote.pre_recognition' ? '查看识别任务' : type === 'alert.aggregate.summary' ? '查看运维同步' : type.startsWith('supplier.roster.') ? '打开供应商花名册' : type.startsWith('quote.') ? '查看报价' : '查看详情',
  }
}
