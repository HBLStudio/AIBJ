import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { ConfirmDialog } from './ConfirmDialog'
import type { ExcelProductionOrderOrigin } from '../../shared/labor-actions'
import { MAX_DESIGN_DEV_IMPORT_ORDERS, type ImportedDesignDevOrder } from './designDevImport'
import { DesignDevSubmission, designDevSubmissionError } from './designDevSubmission'
import { useOperationCenter } from './OperationCenter'
import { draftImageToUploadFile } from './quoteSubmissionImages'
import { assertImageUploadFileCount, BULK_QUOTE_CREATE_WARN_COUNT } from '../../shared/upload-limits'
import { DesignDevProductionOrderGrid } from './DesignDevProductionOrderGrid'
import { GridExitConfirmation } from './GridExitConfirmation'
import type { GridExitSummary } from './gridExitSummary'
import { useNewQuoteDialogFocus } from './useNewQuoteDialogFocus'

function bulkCreateConfirmMessage(count: number) {
  return count < BULK_QUOTE_CREATE_WARN_COUNT ? null : `一次提交 ${count} 条工费单会写入本地工费工作区。数量较多时可先拆成更小批次。`
}

export function DesignDevProductionOrderModal({ allowedOrigins, roleCodes, onClose, onCreated }: {
  allowedOrigins: ExcelProductionOrderOrigin[]; roleCodes: string[]; onClose: () => void; onCreated: () => void
}) {
  const [error, setError] = useState('')
  const [parsing, setParsing] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [bulkConfirmOpen, setBulkConfirmOpen] = useState(false)
  const [exitOpen, setExitOpen] = useState(false)
  const [exitSummary, setExitSummary] = useState<GridExitSummary>({ rowCount: 0, attachmentCount: 0 })
  const [pendingItems, setPendingItems] = useState<ImportedDesignDevOrder[] | null>(null)
  const startOperation = useOperationCenter()
  const dialogRef = useRef<HTMLElement>(null)
  const submittingRef = useRef(false)
  const submissionRef = useRef(new DesignDevSubmission())
  const busy = parsing || submitting
  const unresolved = submissionRef.current.pending
  useEffect(() => {
    if (!unresolved) return
    const warnBeforeLeaving = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', warnBeforeLeaving)
    return () => window.removeEventListener('beforeunload', warnBeforeLeaving)
  }, [unresolved])
  const requestClose = () => {
    if (busy || submittingRef.current) return
    if (submissionRef.current.pending) {
      setError('本次提交结果尚未确认，原内容和提交编号已保留。请先核实本次结果，再继续操作或退出，避免重复建单。')
      return
    }
    if (exitSummary.rowCount) setExitOpen(true)
    else onClose()
  }
  useNewQuoteDialogFocus(dialogRef, busy || exitOpen || bulkConfirmOpen, requestClose)

  const commitSubmit = (items: ImportedDesignDevOrder[]) => {
    if (submittingRef.current) return
    let attempt: ReturnType<DesignDevSubmission['begin']>
    try { attempt = submissionRef.current.begin(items) }
    catch (reason) { setError(designDevSubmissionError(reason, false)); return }
    submittingRef.current = true
    setSubmitting(true)
    setError('')
    setBulkConfirmOpen(false)
    startOperation({
      label: `新建工费单（${items.length} 条）`,
      entityPath: 'labor-fee',
      execute: async ({ setStage }) => {
        let requested = false
        try {
          setStage('process')
          assertImageUploadFileCount(items.reduce(
            (total, order) => total + order.images.length + (order.packagingImages?.length ?? 0) + (order.cadImages?.length ?? 0),
            0,
          ))
          if (!attempt.body) {
            const form = new FormData()
            const metadata = await Promise.all(items.map(async (order, orderIndex) => ({
              origin: order.origin,
              sku: order.sku,
              ...(order.origin === 'design_dev' ? { orderType: order.orderType } : {}),
              style: order.style,
              productionRequirements: order.productionRequirements,
              supplier: order.supplier,
              orderQuantity: order.orderQuantity,
              unitPrice: order.unitPrice,
              remark: order.remark,
              gramWeight: order.gramWeight,
              castingWeight: order.castingWeight,
              imageFields: await Promise.all(order.images.map(async (image, imageIndex) => {
                const field = `order-${orderIndex}-image-${imageIndex}`
                const file = await draftImageToUploadFile(image, `image-${imageIndex}.png`)
                form.append(field, file, image.name || file.name)
                return field
              })),
              packagingImageFields: await Promise.all((order.packagingImages ?? []).map(async (image, imageIndex) => {
                const field = `order-${orderIndex}-packaging-${imageIndex}`
                const file = await draftImageToUploadFile(image, `packaging-${imageIndex}.png`)
                form.append(field, file, image.name || file.name)
                return field
              })),
              cadImageFields: await Promise.all((order.cadImages ?? []).map(async (image, imageIndex) => {
                const field = `order-${orderIndex}-cad-${imageIndex}`
                const file = await draftImageToUploadFile(image, `cad-${imageIndex}.png`)
                form.append(field, file, image.name || file.name)
                return field
              })),
            })))
            form.append('orders', JSON.stringify(metadata))
            submissionRef.current.prepared(attempt, form)
          }
          requested = true
          const result = await submissionRef.current.send(attempt)
          const laborId = result.records?.[0]?.orderId
          if (!laborId) throw new Error('工费单提交结果未确认，请重试查询本次结果。')
          setStage('finish')
          onCreated()
          onClose()
          return laborId
        } catch (reason) {
          submissionRef.current.failed(attempt, reason, requested)
          const message = designDevSubmissionError(reason, submissionRef.current.pending)
          setError(message)
          throw new Error(message)
        } finally {
          submittingRef.current = false
          setSubmitting(false)
        }
      },
    })
  }

  const verifySubmission = async () => {
    if (submittingRef.current) return
    submittingRef.current = true
    setSubmitting(true)
    setError('')
    try {
      const result = await submissionRef.current.verify()
      if (result) { onCreated(); onClose() }
      else setError('暂未查到本次已完成的工费单。原内容和提交编号已保留；如需重试，请保持原内容再次提交，系统会按原编号防止重复创建。')
    } catch (reason) {
      setError(designDevSubmissionError(reason, true))
    } finally {
      submittingRef.current = false
      setSubmitting(false)
    }
  }

  const submitItems = (items: ImportedDesignDevOrder[], confirmed = false) => {
    if (!items.length || busy) return
    if (items.length > MAX_DESIGN_DEV_IMPORT_ORDERS) {
      setError(`一次最多提交 ${MAX_DESIGN_DEV_IMPORT_ORDERS} 条工费单。`)
      return
    }
    if (!confirmed && bulkCreateConfirmMessage(items.length)) {
      setPendingItems(items)
      setBulkConfirmOpen(true)
      return
    }
    commitSubmit(items)
  }
  return <div className="ui-overlay fixed inset-0 z-40 grid place-items-center p-4">
    <section ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="design-dev-order-title" tabIndex={-1}
      className="ui-dialog flex max-h-[calc(100vh-32px)] w-full max-w-[min(96vw,1600px)] flex-col overflow-hidden rounded-xl border border-border bg-white shadow-xl">
      <header className="flex shrink-0 items-center justify-between border-b border-border px-5 py-4">
        <h2 id="design-dev-order-title" className="text-lg font-semibold text-ink-strong">新建工费单</h2>
        <button type="button" aria-label="关闭" disabled={busy} onClick={requestClose} className="grid size-9 shrink-0 place-items-center rounded-md text-muted hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50"><X size={18} /></button>
      </header>
      {error && <div className="mx-5 mt-3 rounded-md bg-danger-surface p-3 text-sm text-danger">
        <p role="alert">{error}</p>
        {submissionRef.current.pending && <button type="button" disabled={busy} onClick={() => void verifySubmission()}
          className="mt-2 rounded border border-current px-3 py-1 font-medium disabled:opacity-50">核实本次结果</button>}
      </div>}
      <DesignDevProductionOrderGrid allowedOrigins={allowedOrigins} roleCodes={roleCodes} disabled={submitting} onBusyChange={setParsing}
        onDraftChange={setExitSummary} onCancel={requestClose} onSubmit={(items) => submitItems(items)} />
    </section>
    {exitOpen && <GridExitConfirmation summary={exitSummary} onContinue={() => setExitOpen(false)} onExit={onClose} />}
    {bulkConfirmOpen && <ConfirmDialog title="确认批量新建工费单" message={bulkCreateConfirmMessage(pendingItems?.length ?? 0) ?? ''}
      confirmLabel="继续提交" busy={busy} onCancel={() => setBulkConfirmOpen(false)}
      onConfirm={() => { const items = pendingItems ?? []; setPendingItems(null); submitItems(items, true) }} />}
  </div>
}

export default DesignDevProductionOrderModal
