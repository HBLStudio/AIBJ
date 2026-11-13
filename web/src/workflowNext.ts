import type { NavigateFunction } from 'react-router'
import { requestJson } from './apiClient'
import { withWorkspaceRecordScope } from './workspaceRecordScope'

export const WORKFLOW_RECORD_TYPES = ['quote', 'laborFee'] as const
export const WORKFLOW_ADVANCE_ACTIONS = ['submit_review', 'approve'] as const

export type WorkflowRecordType = (typeof WORKFLOW_RECORD_TYPES)[number]
export type WorkflowAdvanceAction = (typeof WORKFLOW_ADVANCE_ACTIONS)[number]

export const WORKFLOW_NEXT_OPENED_MESSAGE = '已打开下一条待处理'
export const WORKFLOW_NEXT_EMPTY_MESSAGE = '当前没有下一条待处理'
export const WORKFLOW_NEXT_FAILED_MESSAGE = '下一条待处理加载失败，可返回列表继续处理'

export function shouldAdvanceAfterWorkflowAction(action: string): action is WorkflowAdvanceAction {
  return (WORKFLOW_ADVANCE_ACTIONS as readonly string[]).includes(action)
}

export function workflowNextPath(recordType: WorkflowRecordType, currentRecordId: string, afterAction: WorkflowAdvanceAction, scope?: string) {
  const params = new URLSearchParams({ recordType, currentRecordId, afterAction })
  return withWorkspaceRecordScope(`/api/workflow/next?${params.toString()}`, scope)
}

export function workflowDetailPath(recordType: WorkflowRecordType, recordId: string) {
  const base = recordType === 'quote' ? '/quotes' : '/labor-fee'
  return `${base}/${encodeURIComponent(recordId)}`
}

export function nextWorkflowRecordId(body: { recordId?: unknown }, currentRecordId: string) {
  const nextId = typeof body.recordId === 'string' ? body.recordId.trim() : ''
  if (!nextId || nextId === currentRecordId) return null
  return nextId
}

export async function advanceToNextWorkflowRecord(options: {
  scope?: string
  recordType: WorkflowRecordType
  currentRecordId: string
  afterAction: string
  locationState: unknown
  navigate: NavigateFunction
  notify: (tone: 'info' | 'failure', title: string) => void
}): Promise<'opened' | 'empty' | 'failed' | 'skipped'> {
  if (!shouldAdvanceAfterWorkflowAction(options.afterAction)) return 'skipped'
  try {
    const result = await requestJson<{ recordId?: string | null }>(
      workflowNextPath(options.recordType, options.currentRecordId, options.afterAction, options.scope),
    )
    const nextId = nextWorkflowRecordId(result, options.currentRecordId)
    if (nextId) {
      options.navigate(withWorkspaceRecordScope(workflowDetailPath(options.recordType, nextId), options.scope), { state: options.locationState })
      options.notify('info', WORKFLOW_NEXT_OPENED_MESSAGE)
      return 'opened'
    }
    options.notify('info', WORKFLOW_NEXT_EMPTY_MESSAGE)
    return 'empty'
  } catch {
    options.notify('failure', WORKFLOW_NEXT_FAILED_MESSAGE)
    return 'failed'
  }
}
