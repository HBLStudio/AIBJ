import { useEffect, useMemo, useState, type Dispatch, type SetStateAction } from 'react'
import { ApiError, requestJson } from './apiClient'
import { useOperationCenter } from './OperationCenter'
import { UiButton } from './UiButton'
import {
  createLaborBatchFinalAttempt, executeLaborBatchFinalAttempt, laborBatchFinalAttemptResults,
  type LaborBatchFinalAttempt,
} from './laborBatchFinalAttempt'
import {
  claimLaborBatchFinalRecovery, createLaborBatchFinalRecovery, ownsLaborBatchFinalRecovery,
  persistLaborBatchFinalRecovery, releaseLaborBatchFinalRecovery,
} from './laborBatchFinalRecovery'
import type { LaborBatchFinalResultsValues } from './laborBatchFinalResults'
import { removeSuccessfulLaborIds, type LaborBatchResultItem } from './laborBatchResults'

export function useLaborBatchFinalResults(options: {
  unionId: string | null
  refresh: () => Promise<void>
  select: Dispatch<SetStateAction<Set<string>>>
  openNew: () => void
}) {
  const startOperation = useOperationCenter()
  const [, render] = useState(0)
  const state = useMemo(() => ({ ...createLaborBatchFinalRecovery(options.unionId), busy: false }), [options.unionId])
  useEffect(() => {
    claimLaborBatchFinalRecovery(state)
    render((value) => value + 1)
    return () => releaseLaborBatchFinalRecovery(state)
  }, [state])
  const persist = (expected: LaborBatchFinalAttempt | null, next = expected) => {
    if (!persistLaborBatchFinalRecovery(state, expected, next)) return false
    render((value) => value + 1)
    return true
  }
  const execute = () => {
    if (!state.attempt || state.busy || !ownsLaborBatchFinalRecovery(state)) return
    const attempt = state.attempt
    const ids = [...new Set(attempt.operations.flatMap((item) => item.body.recordIds))]
    state.busy = true
    persist(attempt)
    startOperation({
      label: `批量修改（${ids.length} 条）`, recordIds: ids, entityPath: 'labor-fee',
      execute: async ({ setStage }) => {
        setStage('process')
        let retainAttempt = true
        try {
          await executeLaborBatchFinalAttempt(attempt, (body) =>
            requestJson<{ results: LaborBatchResultItem[] }>('/api/labor-fee-confirmations/batch/final-results', {
              method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
            }), options.refresh, () => { persist(attempt) })
          setStage('finish')
          retainAttempt = false
          return ids[0]
        } catch (reason) {
          if (reason instanceof ApiError && reason.status === 400 && reason.code === 'labor_batch_too_many') retainAttempt = false
          throw reason
        } finally {
          state.busy = false
          if (ownsLaborBatchFinalRecovery(state, attempt)) {
            options.select(removeSuccessfulLaborIds(laborBatchFinalAttemptResults(attempt)))
            persist(attempt, retainAttempt ? attempt : null)
          }
        }
      },
    })
  }
  const submit = (values: LaborBatchFinalResultsValues, ids: string[]) => {
    if (state.busy || state.attempt || !ids.length) return
    const attempt = createLaborBatchFinalAttempt(values, ids)
    if (!attempt.operations.length) return
    if (persist(null, attempt)) execute()
  }
  const recovery = state.attempt ? (
    <div role="status" className="flex flex-wrap items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm">
      <span>{state.busy ? '批量修改正在提交，请稍候。' : '上次修改尚未全部确认。重试会保留原操作，已成功的金额不会重复增减。'}</span>
      <UiButton disabled={state.busy} onClick={execute}>重试未完成修改</UiButton>
      <UiButton disabled={state.busy} onClick={() => {
        if (!state.busy && persist(state.attempt, null)) options.openNew()
      }}>结束重试并开始新修改</UiButton>
      {!state.busy && <span>开始新修改不会撤销已成功的金额，请先核对列表。</span>}
    </div>
  ) : null
  return { submit, blocked: state.busy || Boolean(state.attempt), recovery }
}
