import { looksLikeLocalUuid, publicRecordLabel } from '../../shared/job-labels'

export type OperationStatus = 'running' | 'success' | 'failure'
export type OperationStageStatus = 'pending' | 'running' | 'success' | 'failure'
export type OperationEntityPath = 'quotes' | 'labor-fee' | 'supplier-contracts'
export type OperationLink = { href: string; label: string }
export type OperationStage = { id: string; label: string; status: OperationStageStatus; startedAt?: number; finishedAt?: number }
export type Operation = {
  id: string
  label: string
  recordId?: string | null
  recordIds?: string[]
  recordTitle?: string | null
  entityPath?: OperationEntityPath
  links?: OperationLink[]
  status: OperationStatus
  progress: number
  startedAt: number
  finishedAt?: number
  stages: OperationStage[]
  currentStageId?: string
  error?: string
  requestId?: string | null
  detail?: string
}

export const OPERATION_STORAGE_KEY = 'aibj.operation-progress.v1'
export const OPERATION_STORAGE_LIMIT = 40
const OPERATION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000
export const INBOX_FAILURE_MAX_AGE_MS = 24 * 60 * 60 * 1000
export const INBOX_FAILURE_LIMIT = 5
export const OPEN_INBOX_EVENT = 'aibj:open-inbox'
export const INTERRUPTED_OPERATION_ERROR = '页面刷新后无法确认该操作是否完成，请在记录中核对后重试。'

export function formatOperationDuration(startedAt: number, endedAt: number) {
  const seconds = Math.max(0, Math.floor((endedAt - startedAt) / 1000))
  if (seconds < 60) return `${seconds} 秒`
  const minutes = Math.floor(seconds / 60)
  return `${minutes} 分 ${seconds % 60} 秒`
}

export function operationRecordIds(operation: Pick<Operation, 'recordId' | 'recordIds'>) {
  if (operation.recordIds?.length) return operation.recordIds
  return operation.recordId ? [operation.recordId] : []
}

export function operationRecordLabel(operation: Pick<Operation, 'recordTitle' | 'recordId' | 'recordIds' | 'entityPath'>) {
  const title = operation.recordTitle?.trim()
  if (title) return title
  const ids = operationRecordIds(operation)
  if (ids.length > 1) return `${ids.length} 条记录`
  const publicId = publicRecordLabel(ids[0])
  if (publicId) return publicId
  if (ids[0] && looksLikeLocalUuid(ids[0])) return '本地记录'
  return '当前操作'
}

export function operationRecordHref(operation: Pick<Operation, 'recordId' | 'recordIds' | 'entityPath' | 'links'>) {
  const custom = operation.links?.[0]?.href
  if (custom) return custom
  const id = operationRecordIds(operation)[0]
  if (!id) return null
  return `/${operation.entityPath ?? 'quotes'}/${encodeURIComponent(id)}`
}

export function inboxAttentionOperations(operations: Operation[], now = Date.now()): Operation[] {
  const running = operations.filter((item) => item.status === 'running')
  const failures = operations.filter((item) => {
    if (item.status !== 'failure') return false
    return now - (item.finishedAt ?? item.startedAt) <= INBOX_FAILURE_MAX_AGE_MS
  }).slice(0, INBOX_FAILURE_LIMIT)
  return [...running, ...failures]
}

export function operationStatusDetail(operation: Operation) {
  if (operation.status === 'failure') {
    const error = operation.error?.trim()
    return error ? `执行失败，${error}` : '执行失败'
  }
  if (operation.status === 'success') return operation.detail?.trim() || '已完成，业务数据已保存'
  const stage = operation.stages.find((item) => item.id === operation.currentStageId)?.label
  return stage ? `正在执行，${stage}` : '正在执行'
}

function isStage(value: unknown): value is OperationStage {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const stage = value as OperationStage
  return typeof stage.id === 'string' && typeof stage.label === 'string'
}

function isOperation(value: unknown): value is Operation {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const item = value as Operation
  return typeof item.id === 'string' && typeof item.label === 'string' && typeof item.startedAt === 'number' && Array.isArray(item.stages) && item.stages.every(isStage)
}

export function interruptStoredOperation(operation: Operation, now: number): Operation {
  if (operation.status !== 'running') return operation
  return {
    ...operation,
    status: 'failure',
    progress: 100,
    finishedAt: now,
    error: INTERRUPTED_OPERATION_ERROR,
    detail: INTERRUPTED_OPERATION_ERROR,
    stages: operation.stages.map((stage) => stage.id === operation.currentStageId || stage.status === 'running'
      ? { ...stage, status: 'failure', finishedAt: now }
      : stage),
  }
}

export function operationsFromStorage(raw: string | null, now = Date.now()): Operation[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter(isOperation)
      .filter((item) => now - (item.finishedAt ?? item.startedAt) <= OPERATION_MAX_AGE_MS)
      .map((item) => interruptStoredOperation(item, now))
      .slice(0, OPERATION_STORAGE_LIMIT)
  } catch {
    return []
  }
}

export function loadStoredOperations(now = Date.now()): Operation[] {
  if (typeof localStorage === 'undefined') return []
  try {
    return operationsFromStorage(localStorage.getItem(OPERATION_STORAGE_KEY), now)
  } catch {
    return []
  }
}

export function saveStoredOperations(operations: Operation[]) {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(OPERATION_STORAGE_KEY, JSON.stringify(operations.slice(0, OPERATION_STORAGE_LIMIT)))
  } catch {
    /* quota or private mode */
  }
}
