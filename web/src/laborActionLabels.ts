import type { LaborWorkspaceAction } from '../../shared/labor-actions'

export const laborActionLabels = {
  save: '保存',
  withdraw_review: '撤回提交',
  withdraw_approval: '撤销通过',
  submit_review: '提交审核',
  urgent: '加急',
  approve: '审核通过',
  return: '退回报价员',
  return_to_follower: '退回跟单',
  update_labor: '更新工费',
  increase_labor: '涨价工费',
} as const satisfies Record<LaborWorkspaceAction, string>
