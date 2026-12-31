import { useEffect, useState, type Dispatch, type SetStateAction } from 'react'
import { ApiError, requestBlob, requestJson, requestJsonWithIdempotency } from './apiClient'
import { readableApiError } from './errorMessages'
import { requestQuoteActionWithReconciliation } from './quoteActionReconcile'
import { quoteConfirmationDetails, selectedQuoteDetails } from './quoteConfirmationDetails'
import { submitQuoteReviewBatch } from './quoteBatchSubmitReview'
import { runMutationWithReadReconciliation } from './mutationReconcile'
import { downloadBlob } from './downloadFile'
import { type QuoteRow, MAX_QUOTE_EXPORT_RECORDS } from './quoteTypes'
import { useOperationCenter } from './OperationCenter'
import type { BatchSubmitReviewAssignee, BatchSubmitReviewItem, BatchSubmitReviewResult } from './QuoteBatchSubmitReviewDialog'
import type { BatchQuoteReviewAction, BatchQuoteReviewAssignee, BatchQuoteReviewItem, BatchQuoteReviewPreview, BatchQuoteReviewResult } from './QuoteBatchReviewDialog'
import type { BatchSyncResult, BatchSyncTarget } from './QuoteBatchSyncConfirmDialog'
import type { QuoteSyncSourceType } from './QuoteSyncSourceModal'
import { withWorkspaceRecordScope } from './workspaceRecordScope'
import { requestBatchPreflight, type BatchPreflightResult } from './batchPreflight'
import type { ProductionOrderInput } from './ProductionOrderDialog'

type QuoteActionTarget = { ids: ReadonlySet<string>; singleRowTarget: boolean }

export function useQuoteWorkspaceActions({
  scope,
  canSubmitReview,
  canReviewQuotes,
  canCreateProductionOrder,
  quoteRows,
  setSelectedQuoteIds,
  reloadQuoteList,
  setBatchSubmitError,
}: {
  scope?: string
  canSubmitReview: boolean
  canReviewQuotes: boolean
  canCreateProductionOrder: boolean
  quoteRows: QuoteRow[]
  setSelectedQuoteIds: Dispatch<SetStateAction<Set<string>>>
  reloadQuoteList: () => void
  setBatchSubmitError: Dispatch<SetStateAction<string | null>>
}) {
  const startOperation = useOperationCenter()
  const [batchSubmitPreview, setBatchSubmitPreview] = useState<{ items: BatchSubmitReviewItem[]; excludedCount: number; assignees: BatchSubmitReviewAssignee[]; defaultUnionId: string; urgent: boolean; single: boolean } | null>(null)
  const [urgentQuota, setUrgentQuota] = useState<{ limit: number; used: number; remaining: number } | null>(null)
  const [batchReviewPreview, setBatchReviewPreview] = useState<BatchQuoteReviewPreview | null>(null)
  const [batchSubmitPreviewing, setBatchSubmitPreviewing] = useState(false)
  const [batchSyncPreview, setBatchSyncPreview] = useState<{ candidateQuoteId: string; material: string; style: string; targets: BatchSyncTarget[]; singleTarget: boolean } | null>(null)
  const [batchSyncCandidatesOpen, setBatchSyncCandidatesOpen] = useState(false)
  const [batchSyncSourceType, setBatchSyncSourceType] = useState<QuoteSyncSourceType>('quote')
  const [batchSyncSourceRecordId, setBatchSyncSourceRecordId] = useState<string | null>(null)
  const [batchSyncPreviewing, setBatchSyncPreviewing] = useState(false)
  const [batchMutationBusy, setBatchMutationBusy] = useState(false)
  const [productionOrderQuote, setProductionOrderQuote] = useState<QuoteRow | null>(null)
  const [batchProductionOrderPreview, setBatchProductionOrderPreview] = useState<{ eligible: string[]; excludedCount: number; selectedCount: number } | null>(null)
  const [batchPreflightState, setBatchPreflightState] = useState<{
    title: string
    actionLabel: string
    result: BatchPreflightResult
    onProceed: (eligibleIds: string[]) => Promise<void> | void
  } | null>(null)
  const [confirmation, setConfirmation] = useState<{ message: string; details?: string[]; confirmLabel?: string; variant?: 'primary' | 'danger'; action: () => Promise<void> | void } | null>(null)
  const [confirmationBusy, setConfirmationBusy] = useState(false)

  useEffect(() => {
    if (!canSubmitReview) return
    const controller = new AbortController()
    requestJson<{ limit: number; used: number; remaining: number }>('/api/quote-urgent-quota', { signal: controller.signal })
      .then((next) => {
        if (controller.signal.aborted) return
        setUrgentQuota({ limit: next.limit, used: next.used, remaining: next.remaining })
      })
      .catch(() => {
        if (controller.signal.aborted) return
        setUrgentQuota(null)
      })
    return () => controller.abort()
  }, [canSubmitReview])

  const loadSubmitReviewDialog = async (recordIds: string[], urgent: boolean, single: boolean) => {
    const [preview, assigneeResult] = await Promise.all([
      requestJson<{ eligible?: BatchSubmitReviewItem[]; excludedCount?: number }>('/api/quotes/batch-submit-review/preview', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ recordIds }),
      }),
      requestJson<{ users?: BatchSubmitReviewAssignee[] }>('/api/quote-assignees'),
    ])
    const items = preview.eligible ?? []
    if (!items.length) {
      setBatchSubmitError(`${single ? '本单不可提交审核' : '已选记录中没有可提交审核的报价'}。请检查识别进度、流程状态、操作权限及可用报价员。`)
      return
    }
    const assignees = assigneeResult.users ?? []
    const defaultUnionId = items.find((item) => assignees.some((user) => user.unionId === item.targetUnionId))?.targetUnionId ?? assignees[0]?.unionId ?? ''
    if (!defaultUnionId) {
      setBatchSubmitError('当前没有可用报价员，暂时无法提交审核。')
      return
    }
    setBatchSubmitPreview({ items, assignees, defaultUnionId, excludedCount: preview.excludedCount ?? Math.max(0, recordIds.length - items.length), urgent, single })
  }

  const openQuoteSubmitReview = async (urgent: boolean, { ids, singleRowTarget }: QuoteActionTarget) => {
    const recordIds = [...ids]
    const single = singleRowTarget
    if (!recordIds.length || !canSubmitReview || batchSubmitPreviewing || (urgent && (urgentQuota?.remaining ?? 1) <= 0)) return
    setBatchSubmitError(null)
    setBatchSubmitPreviewing(true)
    try {
      if (single && !urgent) {
        await loadSubmitReviewDialog(recordIds, urgent, true)
        return
      }
      const preflight = await requestBatchPreflight(urgent ? 'quote.urgent_submit' : 'quote.submit', recordIds)
      if (preflight.ineligible.length === 0) {
        await loadSubmitReviewDialog(preflight.eligible.map((item) => item.id), urgent, single)
        return
      }
      setBatchPreflightState({
        title: urgent ? (single ? '加急提交本单审核' : '批量加急提交审核') : '批量提交审核',
        actionLabel: urgent ? '加急提交' : '提交',
        result: preflight,
        onProceed: async (eligibleIds) => {
          setBatchSubmitPreviewing(true)
          try {
            await loadSubmitReviewDialog(eligibleIds, urgent, single)
          } catch (cause) {
            setBatchSubmitError(readableApiError(cause, '批量提交审核检查失败，请稍后重试。'))
          } finally {
            setBatchSubmitPreviewing(false)
          }
        },
      })
    } catch (cause) {
      setBatchSubmitError(readableApiError(cause, `${single ? '本单' : '批量'}提交审核检查失败，请稍后重试。`))
    } finally {
      setBatchSubmitPreviewing(false)
    }
  }

  const submitBatchReview = async (items: BatchSubmitReviewItem[], targetUnionId: string, urgent = false): Promise<BatchSubmitReviewResult> => {
    const { submittedIds, failures } = await submitQuoteReviewBatch(items, targetUnionId, urgent)
    if (submittedIds.length) {
      const submitted = new Set(submittedIds)
      if (!batchSubmitPreview?.single) setSelectedQuoteIds((current) => new Set([...current].filter((recordId) => !submitted.has(recordId))))
      reloadQuoteList()
      if (urgent) {
        await requestJson<{ limit: number; used: number; remaining: number }>('/api/quote-urgent-quota')
          .then(setUrgentQuota).catch(() => setUrgentQuota(null))
      }
    }
    return { submittedIds, failures }
  }

  const runQuoteUrgent = async ({ ids, singleRowTarget }: QuoteActionTarget) => {
    const recordIds = [...ids]
    if (!recordIds.length || !canSubmitReview || batchSubmitPreviewing || (urgentQuota?.remaining ?? 1) <= 0) return
    setBatchSubmitError(null)
    setBatchSubmitPreviewing(true)
    try {
      const results = await Promise.all(recordIds.map(async (recordId) => {
        try {
          await requestQuoteActionWithReconciliation(recordId, { action: 'urgent' })
          return { recordId, message: null }
        } catch (cause) {
          return { recordId, message: readableApiError(cause, '加急失败，请稍后重试。') }
        }
      }))
      const urgentIds = results.filter((result) => !result.message).map((result) => result.recordId)
      const failures = results.filter((result): result is { recordId: string; message: string } => Boolean(result.message))
      if (urgentIds.length) {
        await requestJson<{ limit: number; used: number; remaining: number }>('/api/quote-urgent-quota')
          .then(setUrgentQuota).catch(() => setUrgentQuota(null))
        reloadQuoteList()
      }
      if (failures.length) {
        setBatchSubmitError(failures.length === results.length
          ? failures.map((item) => item.message).join('；')
          : `${urgentIds.length} 条已加急，${failures.length} 条失败：${failures.map((item) => item.message).join('；')}`)
      }
    } catch (cause) {
      setBatchSubmitError(readableApiError(cause, `${singleRowTarget ? '本单' : '批量'}加急失败，请稍后重试。`))
    } finally {
      setBatchSubmitPreviewing(false)
    }
  }

  const openBatchQuoteReview = async (action: BatchQuoteReviewAction, { ids, singleRowTarget = false }: QuoteActionTarget) => {
    const recordIds = [...ids]
    if (!recordIds.length || !canReviewQuotes || batchSubmitPreviewing) return
    setBatchSubmitError(null)
    setBatchSubmitPreviewing(true)
    try {
      const [preview, assigneeResult] = await Promise.all([
        requestJson<{ eligible?: BatchQuoteReviewItem[]; excludedCount?: number }>('/api/quotes/batch-review/preview', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ recordIds }) }),
        action === 'transfer' ? requestJson<{ users?: BatchQuoteReviewAssignee[] }>('/api/quote-assignees') : Promise.resolve({ users: [] }),
      ])
      const items = preview.eligible ?? []
      if (!items.length) { setBatchSubmitError(singleRowTarget ? '本单暂不可办理，请检查状态和权限。' : '已选记录中没有可处理的报价，请检查状态和权限。'); return }
      setBatchReviewPreview({
        items,
        assignees: assigneeResult.users ?? [],
        excludedCount: preview.excludedCount ?? Math.max(0, recordIds.length - items.length),
        action,
        single: singleRowTarget,
      })
    } catch (cause) {
      setBatchSubmitError(readableApiError(cause, singleRowTarget ? '本单处理检查失败，请稍后重试。' : '批量处理报价检查失败，请稍后重试。'))
    } finally { setBatchSubmitPreviewing(false) }
  }

  const submitBatchQuoteReview = async ({ items, action }: BatchQuoteReviewPreview, reason: string, targetUnionId: string): Promise<BatchQuoteReviewResult> => {
    const results = await Promise.all(items.map(async (item) => {
      try {
        await requestQuoteActionWithReconciliation(item.recordId, { action, ...(action === 'return' || action === 'transfer' ? { reason } : {}), ...(action === 'transfer' ? { targetUnionId } : {}) })
        return { recordId: item.recordId, message: null }
      } catch (cause) { return { recordId: item.recordId, message: readableApiError(cause, '处理失败，请稍后重试。') } }
    }))
    const processedIds = results.filter((result) => !result.message).map((result) => result.recordId)
    const failures = results.filter((result): result is { recordId: string; message: string } => Boolean(result.message))
    if (processedIds.length) {
      const processed = new Set(processedIds)
      setSelectedQuoteIds((current) => new Set([...current].filter((recordId) => !processed.has(recordId))))
      reloadQuoteList()
    }
    return { processedIds, failures }
  }

  const openProductionOrder = (quote: QuoteRow) => {
    if (quote.status !== '审核通过' || !canCreateProductionOrder || !(quote.feishuRecordId || quote.localId)) return
    setProductionOrderQuote(quote)
  }
  const createProductionOrder = async (input: ProductionOrderInput) => {
    if (!productionOrderQuote) return
    const target = productionOrderQuote
    const recordId = target.feishuRecordId || target.localId
    if (!recordId) {
      setProductionOrderQuote(null)
      setBatchSubmitError('缺少报价单号，无法创建生产单。')
      return
    }
    const { attachments = [], ...fields } = input
    const hasAttachments = attachments.length > 0
    const body = hasAttachments ? (() => {
      const form = new FormData()
      form.append('payload', JSON.stringify(fields))
      attachments.forEach(({ slot, file }) => form.append(slot, file, file.name))
      return form
    })() : JSON.stringify(fields)
    setProductionOrderQuote(null)
    startOperation({ label: '创建生产单', recordId, recordTitle: target.item, stages: [{ id: 'submit', label: '提交请求' }, { id: 'create', label: '创建生产单' }, { id: 'refresh', label: '刷新报价列表' }], execute: async ({ setStage }) => {
      setStage('create')
      await requestJsonWithIdempotency(`/api/quotes/${encodeURIComponent(recordId)}/production-orders`, {
        method: 'POST',
        headers: {
          'Idempotency-Key': globalThis.crypto.randomUUID(),
          ...(hasAttachments ? {} : { 'content-type': 'application/json' }),
        },
        body,
      })
      setStage('refresh')
      setSelectedQuoteIds((current) => {
        if (!current.has(recordId)) return current
        const next = new Set(current)
        next.delete(recordId)
        return next
      })
      reloadQuoteList()
    }})
  }

  const openBatchSync = async ({ ids, singleRowTarget }: QuoteActionTarget) => {
    const recordIds = [...ids]
    if (!canReviewQuotes || !recordIds.length || batchSyncPreviewing) return
    setBatchSubmitError(null)
    setBatchSyncPreviewing(true)
    try {
      const preview = await requestJson<{ candidateQuoteId?: string; material?: string; style?: string; targets?: BatchSyncTarget[] }>(withWorkspaceRecordScope('/api/quotes/batch-sync/preview', scope), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ recordIds }),
      })
      const targets = preview.targets ?? []
      if (!preview.candidateQuoteId || !preview.material || !preview.style || !targets.length) throw new Error('批量同步预检结果无效，请刷新后重试。')
      setBatchSyncSourceRecordId(null)
      setBatchSyncPreview({ candidateQuoteId: preview.candidateQuoteId, material: preview.material, style: preview.style, targets, singleTarget: singleRowTarget })
      setBatchSyncCandidatesOpen(true)
    } catch (cause) {
      setBatchSubmitError(readableApiError(cause, singleRowTarget ? '本单同步检查失败，请确认款式与材质符合条件。' : '批量同步报价检查失败，请确认所选报价是同一款式，且材质同属 S925/合金/铜/不锈钢，或同属 K金及铂金。'))
    } finally {
      setBatchSyncPreviewing(false)
    }
  }

  const submitBatchSync = async (targets: BatchSyncTarget[], sourceRecordId: string): Promise<BatchSyncResult> => {
    const syncedIds: string[] = []
    const failures: BatchSyncResult['failures'] = []
    for (const target of targets) {
      try {
        const draft = await requestJsonWithIdempotency<{ draftId?: string }>(withWorkspaceRecordScope(`/api/quotes/${encodeURIComponent(target.recordId)}/sync-drafts`, scope), {
          method: 'POST', headers: { 'content-type': 'application/json', 'Idempotency-Key': globalThis.crypto.randomUUID() }, body: JSON.stringify({ sourceRecordId, sourceType: batchSyncSourceType }),
        })
        if (!draft.draftId) throw new Error('同步草稿创建失败，请刷新后重试。')
        await requestJsonWithIdempotency(withWorkspaceRecordScope(`/api/quotes/${encodeURIComponent(target.recordId)}/sync-drafts/apply`, scope), {
          method: 'POST', headers: { 'content-type': 'application/json', 'Idempotency-Key': draft.draftId }, body: JSON.stringify({ draftId: draft.draftId }),
        })
        syncedIds.push(target.recordId)
      } catch (cause) {
        failures.push({ recordId: target.recordId, message: readableApiError(cause, '同步失败，请稍后重试。') })
      }
    }
    if (syncedIds.length) {
      const synced = new Set(syncedIds)
      setSelectedQuoteIds((current) => new Set([...current].filter((recordId) => !synced.has(recordId))))
      reloadQuoteList()
    }
    return { syncedIds, failures }
  }

  const closeBatchSync = () => {
    setBatchSyncCandidatesOpen(false)
    setBatchSyncPreview(null)
    setBatchSyncSourceRecordId(null)
  }
  const deleteQuoteRequest = async (recordId: string) => runMutationWithReadReconciliation(
    () => requestJson(`/api/quotes/${encodeURIComponent(recordId)}`, { method: 'DELETE' }),
    async () => {
      try {
        await requestJson(`/api/quotes/${encodeURIComponent(recordId)}`)
        return { deleted: false }
      } catch (cause) {
        if (cause instanceof ApiError && cause.status === 404) return { deleted: true }
        throw cause
      }
    },
    (result) => result.deleted,
  )
  const openBatchProductionOrder = async (ids: ReadonlySet<string>) => {
    const recordIds = [...ids]
    if (!recordIds.length || !canCreateProductionOrder || batchMutationBusy) return
    setBatchMutationBusy(true)
    setBatchSubmitError(null)
    try {
      const preflight = await requestBatchPreflight('quote.create_production', recordIds)
      if (preflight.ineligible.length === 0) {
        const eligible = preflight.eligible.map((item) => item.id)
        if (!eligible.length) { setBatchSubmitError('已选报价中没有符合创建生产单条件的记录。'); return }
        setBatchProductionOrderPreview({ eligible, excludedCount: 0, selectedCount: recordIds.length })
        return
      }
      setBatchPreflightState({
        title: '批量转生产单',
        actionLabel: '转生产单',
        result: preflight,
        onProceed: (eligibleIds) => {
          setBatchProductionOrderPreview({
            eligible: eligibleIds,
            excludedCount: 0,
            selectedCount: eligibleIds.length,
          })
        },
      })
    } catch (cause) { setBatchSubmitError(readableApiError(cause, '批量下单预检失败，请稍后重试。')) } finally { setBatchMutationBusy(false) }
  }
  const batchProductionOrder = async () => {
    if (!batchProductionOrderPreview) return
    const preview = batchProductionOrderPreview
    const recordIds = preview.eligible
    setBatchProductionOrderPreview(null)
    setBatchMutationBusy(false)
    startOperation({ label: `批量创建生产单（${recordIds.length} 条）`, recordIds, stages: [{ id: 'submit', label: '提交请求' }, { id: 'create', label: '批量创建生产单' }, { id: 'refresh', label: '刷新报价列表' }], execute: async ({ setStage }) => {
      setStage('create')
      const result = await requestJsonWithIdempotency<{ created: number; failed: number; results?: Array<{ recordId: string; ok: boolean; error?: string }> }>('/api/production-orders/batch', { method: 'POST', headers: { 'content-type': 'application/json', 'Idempotency-Key': globalThis.crypto.randomUUID() }, body: JSON.stringify({ recordIds }) })
      const created = new Set((result.results ?? []).filter((item) => item.ok).map((item) => item.recordId))
      setSelectedQuoteIds((current) => new Set([...current].filter((recordId) => !created.has(recordId))))
      setStage('refresh')
      reloadQuoteList()
      if (result.failed) {
        const details = (result.results ?? []).filter((item) => !item.ok).map((item) => `${item.recordId}：${item.error ?? '创建失败'}`).join('；')
        throw new Error(`已创建 ${result.created} 条，${result.failed} 条创建失败。${details ? `失败明细：${details}` : '请稍后重试。'}`)
      }
    }})
  }
  const runQuoteExport = (targetIds: ReadonlySet<string>) => {
    const ids = [...targetIds]
    if (!ids.length) return
    if (ids.length > MAX_QUOTE_EXPORT_RECORDS) {
      setBatchSubmitError(`一次最多导出 ${MAX_QUOTE_EXPORT_RECORDS} 条报价。`)
      return
    }
    startOperation({
      label: `导出报价（${ids.length} 条）`,
      recordIds: ids,
      execute: async ({ setStage }) => {
        setStage('process')
        const result = await requestBlob(withWorkspaceRecordScope('/api/quotes/export', scope), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ recordIds: ids }),
        })
        downloadBlob(result.blob, result.fileName || '报价导出.xlsx')
        setStage('finish')
        return ids[0]
      },
    })
  }
  const countOffPage = (recordIds: readonly string[]) => {
    const pageIds = new Set(quoteRows.map((quote) => quote.feishuRecordId ?? quote.localId))
    return recordIds.filter((id) => !pageIds.has(id)).length
  }
  const batchCopy = ({ ids, singleRowTarget }: QuoteActionTarget) => {
    const recordIds = [...ids]
    if (!recordIds.length || batchMutationBusy) return
    const offPageCount = countOffPage(recordIds)
    const pageHint = offPageCount > 0 ? `其中 ${offPageCount} 条在其他页。` : ''
    setConfirmation({
      message: singleRowTarget ? '确认复制本单报价吗？' : `确认复制已选 ${recordIds.length} 条报价吗？${pageHint}`,
      details: singleRowTarget ? quoteConfirmationDetails(quoteRows, recordIds[0] ?? '') : selectedQuoteDetails(quoteRows, new Set(recordIds)),
      action: async () => {
        setBatchMutationBusy(true)
        setBatchSubmitError(null)
        try {
          const result = await requestJsonWithIdempotency<{ copied?: string[]; failed?: string[] }>('/api/quotes/batch-copy', {
            method: 'POST', headers: { 'content-type': 'application/json', 'Idempotency-Key': globalThis.crypto.randomUUID() }, body: JSON.stringify({ recordIds }),
          })
          if (!singleRowTarget) {
            const failed = new Set(result.failed ?? [])
            const copiedSources = new Set(recordIds.filter((id) => !failed.has(id)))
            setSelectedQuoteIds((current) => new Set([...current].filter((id) => !copiedSources.has(id))))
          }
          reloadQuoteList()
          if (result.failed?.length) setBatchSubmitError(`已复制 ${result.copied?.length ?? 0} 条，${result.failed.length} 条未复制。`)
        } catch (cause) {
          setBatchSubmitError(readableApiError(cause, '复制报价失败，请稍后重试。'))
        } finally { setBatchMutationBusy(false) }
      },
    })
  }
  const batchDelete = async ({ ids, singleRowTarget }: QuoteActionTarget) => {
    const recordIds = [...ids]
    if (!recordIds.length || batchMutationBusy) return
    setBatchMutationBusy(true)
    setBatchSubmitError(null)
    try {
      const preview = await requestJson<{ eligible?: string[]; excludedCount?: number }>('/api/quotes/batch-delete/preview', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ recordIds }) })
      const eligible = preview.eligible ?? []
      if (!eligible.length) { setBatchSubmitError(singleRowTarget ? '本单不可删除。' : '已选记录中没有可删除的报价。'); return }
      const details = singleRowTarget ? quoteConfirmationDetails(quoteRows, recordIds[0] ?? '') : [
        `选择范围：共选中 ${recordIds.length} 条，其中 ${countOffPage(recordIds)} 条在其他页。`,
        ...selectedQuoteDetails(quoteRows, new Set(eligible)),
      ]
      setConfirmation({
        message: singleRowTarget ? '确认删除本单报价吗？' : `确认删除 ${eligible.length} 条报价吗？${preview.excludedCount ? `另有 ${preview.excludedCount} 条不符合删除条件。` : ''}`,
        details,
        confirmLabel: '删除',
        variant: 'danger',
        action: async () => {
          setBatchMutationBusy(true)
          try {
            const results = await Promise.all(eligible.map(async (id) => {
              try { await deleteQuoteRequest(id); return id } catch { return null }
            }))
            const deleted = new Set(results.filter((id): id is string => id !== null))
            if (!singleRowTarget) setSelectedQuoteIds((current) => new Set([...current].filter((id) => !deleted.has(id))))
            reloadQuoteList()
            const failed = eligible.length - deleted.size
            if (failed) setBatchSubmitError(`已删除 ${deleted.size} 条，${failed} 条删除失败。`)
          } finally { setBatchMutationBusy(false) }
        },
      })
    } catch (cause) { setBatchSubmitError(readableApiError(cause, singleRowTarget ? '本单删除检查失败，请稍后重试。' : '批量删除检查失败，请稍后重试。')) }
    finally { setBatchMutationBusy(false) }
  }

  return {
    batchSubmitPreview, setBatchSubmitPreview, urgentQuota, batchReviewPreview, setBatchReviewPreview,
    batchSubmitPreviewing, batchSyncPreview, setBatchSyncPreview, batchSyncCandidatesOpen,
    setBatchSyncCandidatesOpen, batchSyncSourceRecordId, setBatchSyncSourceRecordId, batchSyncSourceType, setBatchSyncSourceType, batchSyncPreviewing,
    batchMutationBusy, productionOrderQuote, setProductionOrderQuote,
    batchProductionOrderPreview, setBatchProductionOrderPreview, batchPreflightState, setBatchPreflightState, confirmation, setConfirmation,
    confirmationBusy, setConfirmationBusy, openQuoteSubmitReview, submitBatchReview, runQuoteUrgent,
    openBatchQuoteReview, submitBatchQuoteReview, openBatchSync, submitBatchSync, closeBatchSync,
    openProductionOrder, createProductionOrder, openBatchProductionOrder,
    batchProductionOrder, runQuoteExport, batchCopy, batchDelete,
  }
}
