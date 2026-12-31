import { lazy, Suspense, useRef, useState, type ReactNode } from 'react'
import { RotateCcw, Send } from 'lucide-react'
import { BatchPreflightDialog } from './BatchPreflightDialog'
import { requestBatchPreflight, type BatchPreflightResult } from './batchPreflight'
import { readableApiError } from './errorMessages'
import { useOperationNotify } from './OperationCenter'
import { productionBatchSubmitLabel, type ProductionBatchSubmitMode } from './productionBatchSubmit'
import { WorkspaceActionButton } from './WorkspaceActionButton'
import { ConfirmDialog } from './ConfirmDialog'

const ProductionBatchSubmitDialog = lazy(() => import('./ProductionBatchSubmitDialog'))

type Submission = { ids: string[]; mode: ProductionBatchSubmitMode; singleRecord: boolean }

export function ProductionBatchSubmitFlow({ children, supplierPreflightDefault, resubmissionAttempts, onUnselectIds, onRequestOpen, onSaved }: {
  children: (flow: { open: (submission: Submission) => void; busy: boolean; preflightBusy: boolean }) => ReactNode
  supplierPreflightDefault: boolean; resubmissionAttempts: Map<string, string>
  onUnselectIds?: (ids: string[]) => void; onRequestOpen: (run: () => void) => void; onSaved: () => Promise<unknown>
}) {
  const [batch, setBatch] = useState<Submission | null>(null)
  const [preflightBusy, setPreflightBusy] = useState(false)
  const [preflight, setPreflight] = useState<{ result: BatchPreflightResult; singleRecord: boolean } | null>(null)
  const notify = useOperationNotify()
  const trigger = useRef<HTMLElement | null>(null)
  const busy = Boolean(batch || preflight || preflightBusy)
  const restoreFocus = () => trigger.current?.focus({ preventScroll: true })
  const open = (submission: Submission) => {
    if (busy) return
    const { ids, mode, singleRecord } = submission
    trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    onRequestOpen(() => {
      if (mode !== 'submit' || !supplierPreflightDefault) {
        setBatch(submission)
        return
      }
      setPreflightBusy(true)
      requestBatchPreflight('production.confirm_supplier', ids)
        .then((response) => {
          const eligible = response.eligible.filter(item => ids.includes(item.id))
          const ineligible = response.ineligible.filter(item => ids.includes(item.id))
          const result = { ...response, eligible, ineligible }
          if (result.ineligible.length === 0) {
            if (!eligible.length) throw new Error('暂未取得本次生产单的核对结果。')
            setBatch({ ids: eligible.map(item => item.id), mode: 'submit', singleRecord })
            return
          }
          setPreflight({ result, singleRecord })
        })
        .catch((cause) => {
          const title = singleRecord ? '提交本单前核对失败' : '批量提交预检失败'
          notify('failure', title, readableApiError(cause, title + '，请稍后重试。'))
        })
        .finally(() => setPreflightBusy(false))
    })
  }
  const close = () => {
    setBatch(null)
    requestAnimationFrame(restoreFocus)
  }
  const closePreflight = () => { setPreflight(null); requestAnimationFrame(restoreFocus) }
  return <>
    {children({ open, busy, preflightBusy })}
    {preflight && (preflight.singleRecord
      ? <ConfirmDialog title="提交本单前核对供应商资料" variant="warning" message={preflight.result.ineligible[0]?.reason ?? '当前生产单暂不能提交。'}
        confirmLabel="暂不可提交" cancelLabel="关闭" confirmDisabled onCancel={closePreflight} onConfirm={closePreflight} />
      : <BatchPreflightDialog title="按当前环节批量提交生产单" actionLabel="继续办理" result={preflight.result} onCancel={closePreflight} onProceedEligible={(eligibleIds, unselectIneligible) => {
        setPreflight(null)
        if (unselectIneligible) onUnselectIds?.(preflight.result.ineligible.map(item => item.id))
        setBatch({ ids: eligibleIds, mode: 'submit', singleRecord: false })
      }} />)}
    {batch && <Suspense fallback={<div role="status" className="fixed bottom-5 right-5 z-50 rounded-control border bg-surface p-4 shadow-panel">正在加载提交清单…</div>}><ProductionBatchSubmitDialog ids={batch.ids} mode={batch.mode} singleRecord={batch.singleRecord} resubmissionAttempts={resubmissionAttempts} onClose={close} onSaved={onSaved} /></Suspense>}
  </>
}

export function ProductionBatchSubmitButton({ selectedIds, disabled, mode, singleRecord, checking, onOpen }: {
  selectedIds: Set<string>; disabled: boolean; mode: ProductionBatchSubmitMode; singleRecord: boolean; checking: boolean
  onOpen: (submission: Submission) => void
}) {
  const label = productionBatchSubmitLabel(mode, singleRecord)
  const title = selectedIds.size > 100 ? '一次最多处理 100 条生产单'
    : singleRecord ? label
    : mode === 'resubmit' ? '逐条核对全部已勾选的已作废生产单' : '逐条核对全部已勾选生产单的当前环节'
  return <WorkspaceActionButton icon={mode === 'resubmit' ? RotateCcw : Send} disabled={disabled || !selectedIds.size || selectedIds.size > 100} title={title}
    onClick={() => onOpen({ ids: [...selectedIds], mode, singleRecord })}>{checking ? '预检中…' : label}</WorkspaceActionButton>
}
