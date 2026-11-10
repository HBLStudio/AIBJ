import { useRef, useState } from 'react'
import { X } from 'lucide-react'
import { ApiError, RequestTimeoutError, requestJsonWithIdempotency } from './apiClient'
import { ConfirmDialog } from './ConfirmDialog'
import type { ExcelProductionOrderOrigin } from '../../shared/labor-actions'
import { MAX_DESIGN_DEV_IMPORT_ORDERS, type ImportedDesignDevOrder } from './designDevImport'
import { readableApiError } from './errorMessages'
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
  const attemptRef = useRef<{ signature: string; key: string } | null>(null)
  const busy = parsing || submitting
  const requestClose = () => {
    if (busy || submittingRef.current) return
    if (exitSummary.rowCount) setExitOpen(true)
    else onClose()
  }
  useNewQuoteDialogFocus(dialogRef, busy || exitOpen || bulkConfirmOpen, requestClose)

  const commitSubmit = (items: ImportedDesignDevOrder[]) => {
    if (submittingRef.current) return
    const signature = JSON.stringify(items)
    if (attemptRef.current && attemptRef.current.signature !== signature) {
      setError('上次提交结果尚未确认，请恢复原内容后重试，避免重复建单。')
      return
    }
    const attempt = attemptRef.current ?? { signature, key: globalThis.crypto.randomUUID() }
    attemptRef.current = attempt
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
          requested = true
          const result = await requestJsonWithIdempotency<{ records: Array<{ orderId: string }> }>('/api/labor-fee-confirmations/design-dev-orders', {
            method: 'POST',
            headers: { 'Idempotency-Key': attempt.key },
            body: form,
          })
          const laborId = result.records?.[0]?.orderId
          if (!laborId) throw new Error('工费单提交结果未确认，请重试查询本次结果。')
          attemptRef.current = null
          setStage('finish')
          onCreated()
          onClose()
          return laborId
        } catch (reason) {
          if (!requested || (reason instanceof ApiError && reason.status >= 400 && reason.status < 500 && reason.status !== 408 && reason.status !== 409)) attemptRef.current = null
          const message = reason instanceof RequestTimeoutError ? '工费单提交超时，请保留原内容重试。'
            : reason instanceof ApiError ? readableApiError(reason, '工费单提交失败，请保留原内容重试。')
              : reason instanceof Error ? reason.message : '无法连接工费审核服务，请保留原内容重试。'
          setError(message)
          throw new Error(message)
        } finally {
          submittingRef.current = false
          setSubmitting(false)
        }
      },
    })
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
        <h2 id="design-dev-order-title" className="text-lg font-semibold text-[#1f3038]">新建工费单</h2>
        <button type="button" aria-label="关闭" disabled={busy} onClick={requestClose} className="grid size-9 shrink-0 place-items-center rounded-md text-muted hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50"><X size={18} /></button>
      </header>
      {error && <p role="alert" className="mx-5 mt-3 rounded-md bg-[#fff7f5] p-3 text-sm text-[#a94a36]">{error}</p>}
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
