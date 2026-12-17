import type { LaborWorkspaceAction } from '../../shared/labor-actions'
import type { UiButtonVariant } from './UiButton'

export const QUOTE_LIST_ACTION_ORDER = ['export', 'order', 'submit', 'review', 'sync', 'copy', 'delete'] as const
export const LABOR_LIST_ACTION_ORDER = ['export', 'edit', 'submit', 'urgent', 'approve', 'sync', 'return_to_follower', 'return', 'withdraw_review', 'withdraw_approval'] as const
export const LABOR_DETAIL_TOOLBAR_ORDER: LaborWorkspaceAction[] = [
  'save',
  'submit_review',
  'urgent',
  'approve',
  'return_to_follower',
  'return',
  'withdraw_review',
  'withdraw_approval',
  'update_labor',
]
export const QUOTE_DETAIL_ACTION_ORDER = ['sync', 'save', 'workflow'] as const

export function listBatchActionVariant(kind: 'create' | 'forward' | 'utility' | 'destructive'): UiButtonVariant {
  if (kind === 'create') return 'primary'
  if (kind === 'destructive') return 'danger'
  return 'secondary'
}

export function laborToolbarActionVariant(action: LaborWorkspaceAction): UiButtonVariant {
  if (action === 'submit_review' || action === 'approve') return 'primary'
  if (action === 'return' || action === 'return_to_follower' || action === 'withdraw_review' || action === 'withdraw_approval') return 'warning'
  return 'secondary'
}
