import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { OperationToastViewport } from './OperationToastViewport'
import { errorRequestId } from './requestTrace'
import { readableApiErrorAsync } from './readableApiErrorAsync'
import {
  loadStoredOperations,
  operationRecordLabel,
  saveStoredOperations,
  type Operation,
  type OperationEntityPath,
  type OperationLink,
  type OperationStage,
} from './operationCopy'
import { operationFailureToast, operationSubmittingToast, operationSuccessToast, upsertToast, type OperationToast } from './operationToasts'

export type { Operation, OperationEntityPath, OperationLink, OperationStage }
export type OperationExecutionContext = { setStage: (stageId: string) => void }
type NotifyToast = (tone: OperationToast['tone'], title: string, detail?: string, duration?: number) => void
type ShowFeedback = (toast: Omit<OperationToast, 'id'>) => () => void
type StartOperation = (input: {
  label: string
  recordId?: string | null
  recordIds?: string[]
  recordTitle?: string | null
  entityPath?: OperationEntityPath
  links?: OperationLink[]
  stages?: Array<{ id: string; label: string }>
  successMessage?: string
  successDetail?: string
  failureFeedback?: 'toast' | 'inline'
  execute: (context: OperationExecutionContext) => Promise<string | null | void>
}) => string
type OperationContextValue = { start: StartOperation; notify: NotifyToast; feedback: ShowFeedback; operations: Operation[] }
const OperationContext = createContext<OperationContextValue | null>(null)
const defaultStages = [{ id: 'submit', label: '提交请求' }, { id: 'process', label: '服务处理' }, { id: 'finish', label: '完成确认' }]

export function OperationCenterProvider({ children }: { children: ReactNode }) {
  const [operations, setOperations] = useState<Operation[]>(() => loadStoredOperations())
  const [toasts, setToasts] = useState<OperationToast[]>([])
  const sequence = useRef(0)
  const toastTimers = useRef(new Map<string, number>())
  useEffect(() => { saveStoredOperations(operations) }, [operations])
  const dismissToast = useCallback((id: string) => {
    const timer = toastTimers.current.get(id)
    if (timer) window.clearTimeout(timer)
    toastTimers.current.delete(id)
    setToasts((current) => current.filter((toast) => toast.id !== id))
  }, [])
  const pushToast = useCallback((tone: OperationToast['tone'], title: string, detail?: string, duration = 5000, toastId?: string, action?: OperationToast['action']) => {
    const id = toastId ?? `${Date.now()}-${sequence.current++}`
    setToasts((current) => upsertToast(current, { id, tone, title, detail, action }))
    const existing = toastTimers.current.get(id)
    if (existing) window.clearTimeout(existing)
    if (duration <= 0) {
      toastTimers.current.delete(id)
      return
    }
    const timer = window.setTimeout(() => {
      setToasts((current) => current.filter((toast) => toast.id !== id))
      toastTimers.current.delete(id)
    }, duration)
    toastTimers.current.set(id, timer)
  }, [])
  const feedback: ShowFeedback = useCallback((toast) => {
    const id = `feedback-${Date.now()}-${sequence.current++}`
    pushToast(toast.tone, toast.title, toast.detail, 0, id, toast.action)
    return () => dismissToast(id)
  }, [pushToast, dismissToast])
  useEffect(() => () => toastTimers.current.forEach((timer) => window.clearTimeout(timer)), [])
  const notifyBell = () => window.dispatchEvent(new Event('aibj:notifications-changed'))
  const startOperation: StartOperation = ({ label, recordId, recordIds, recordTitle, entityPath = 'quotes', links, stages: stageInput = defaultStages, successMessage, successDetail, failureFeedback = 'toast', execute }) => {
    const id = `${Date.now()}-${sequence.current++}`
    const toastId = `op-${id}`
    const startedAt = Date.now()
    const stages = stageInput.map((stage, index) => ({ ...stage, status: index === 0 ? 'running' as const : 'pending' as const, ...(index === 0 ? { startedAt } : {}) }))
    const draft: Operation = { id, label, recordId, recordIds: recordIds ?? (recordId ? [recordId] : []), recordTitle, entityPath, links, status: 'running', progress: 8, startedAt, stages, currentStageId: stages[0]?.id }
    const submitting = operationSubmittingToast(label, operationRecordLabel(draft))
    pushToast('loading', submitting.title, submitting.detail, 0, toastId)
    setOperations((current) => [draft, ...current].slice(0, 40))
    const setStage = (stageId: string) => setOperations((current) => current.map((item) => {
      if (item.id !== id || item.status !== 'running') return item
      const stageIndex = item.stages.findIndex((stage) => stage.id === stageId)
      if (stageIndex < 0) return item
      const now = Date.now()
      const nextStages = item.stages.map((stage, index) => {
        if (index < stageIndex) return { ...stage, status: 'success' as const, startedAt: stage.startedAt ?? item.startedAt, finishedAt: stage.finishedAt ?? now }
        if (index === stageIndex) return { ...stage, status: 'running' as const, startedAt: stage.startedAt ?? now, finishedAt: undefined }
        return { ...stage, status: 'pending' as const, startedAt: undefined, finishedAt: undefined }
      })
      return { ...item, stages: nextStages, currentStageId: stageId, progress: Math.max(8, Math.round((stageIndex / Math.max(item.stages.length, 1)) * 88)) }
    }))
    void Promise.resolve().then(() => execute({ setStage })).then((resultRecordId) => {
      const now = Date.now()
      const nextRecord = { ...draft, recordId: resultRecordId ?? draft.recordId, recordIds: resultRecordId ? [resultRecordId] : draft.recordIds }
      setOperations((current) => current.map((item) => item.id === id ? {
        ...item,
        recordId: nextRecord.recordId,
        recordIds: nextRecord.recordIds,
        status: 'success' as const,
        progress: 100,
        finishedAt: now,
        detail: successDetail ?? '已完成，业务数据已保存',
        stages: item.stages.map((stage) => ({ ...stage, status: 'success' as const, startedAt: stage.startedAt ?? item.startedAt, finishedAt: stage.finishedAt ?? now })),
        currentStageId: item.stages.at(-1)?.id,
      } : item))
      const toast = operationSuccessToast(successMessage ?? `${label}已完成`, operationRecordLabel(nextRecord), successDetail)
      pushToast('success', toast.title, toast.detail, 6000, toastId)
      notifyBell()
    }).catch(async (reason: unknown) => {
      const now = Date.now()
      const requestId = errorRequestId(reason)
      const error = (await readableApiErrorAsync(reason, `${label}失败，请稍后重试。`)).replace(/\s*请求 ID：\S+\s*$/i, '').trim()
      setOperations((current) => current.map((item) => item.id === id ? {
        ...item,
        status: 'failure' as const,
        progress: 100,
        finishedAt: now,
        error,
        requestId,
        stages: item.stages.map((stage) => stage.id === item.currentStageId ? { ...stage, status: 'failure' as const, startedAt: stage.startedAt ?? item.startedAt, finishedAt: now } : stage),
      } : item))
      const toast = operationFailureToast(label, error, requestId, operationRecordLabel(draft))
      if (failureFeedback === 'inline') dismissToast(toastId)
      else pushToast('failure', toast.title, toast.detail, 0, toastId)
      notifyBell()
    })
    return id
  }
  const notify: NotifyToast = (tone, title, detail, duration) => pushToast(tone, title, detail, duration)
  return <OperationContext.Provider value={{ start: startOperation, notify, feedback, operations }}>{children}<OperationToastViewport toasts={toasts} onDismiss={dismissToast} /></OperationContext.Provider>
}

export function useOperationCenter() {
  const context = useContext(OperationContext)
  if (!context) throw new Error('OperationCenterProvider is missing')
  return context.start
}

export function useOperationNotify() {
  const context = useContext(OperationContext)
  if (!context) throw new Error('OperationCenterProvider is missing')
  return context.notify
}

export function useOperationFeedback() {
  const context = useContext(OperationContext)
  if (!context) throw new Error('OperationCenterProvider is missing')
  return context.feedback
}

export function useOperations() {
  const context = useContext(OperationContext)
  if (!context) throw new Error('OperationCenterProvider is missing')
  return context.operations
}
