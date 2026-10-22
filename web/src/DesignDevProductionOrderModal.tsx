import { useEffect, useRef, useState } from 'react'
import { FileSpreadsheet, Send, X } from 'lucide-react'
import { ApiError, RequestTimeoutError, requestJsonWithIdempotency } from './apiClient'
import { ConfirmDialog } from './ConfirmDialog'
import type { ExcelProductionOrderOrigin } from '../../shared/labor-actions'
import {
  DESIGN_DEV_TEMPLATE_FILE_NAME,
  DESIGN_DEV_TEMPLATE_PATH,
  MAX_DESIGN_DEV_IMPORT_ORDERS,
  QUOTER_TEMPLATE_FILE_NAME,
  QUOTER_TEMPLATE_PATH,
  parseDesignDevOrders,
  releaseDesignDevOrders,
  type ImportedDesignDevOrder,
} from './designDevImport'
import { downloadStaticFile } from './downloadFile'
import { readableApiError } from './errorMessages'
import { useOperationCenter } from './OperationCenter'
import { draftImageToUploadFile } from './quoteSubmissionImages'
import { assertImageUploadFileCount, BULK_QUOTE_CREATE_WARN_COUNT, MAX_EXCEL_IMPORT_BYTES, excelImportFileTooLargeMessage } from '../../shared/upload-limits'
import { UiButton } from './UiButton'
import { ExcelPasteArea } from './ExcelPasteArea'
import { useOperationSettings } from './operationSettings'
import { DesignDevProductionOrderGrid } from './DesignDevProductionOrderGrid'

function bulkCreateConfirmMessage(count: number) {
  if (count < BULK_QUOTE_CREATE_WARN_COUNT) return null
  return `一次提交 ${count} 条生产单会排队写入飞书。数量较多时确认工费列表可能稍后才出现。确认后继续，或先拆成更小批次。`
}

function importHint(allowedOrigins: ExcelProductionOrderOrigin[], origin?: ExcelProductionOrderOrigin) {
  if (origin || allowedOrigins.length === 1) return '每一行识别为一张生产单。'
  return '请使用设计开发或报价员生产单模板。'
}

function originNotAllowedMessage(origin: ExcelProductionOrderOrigin) {
  return origin === 'quoter' ? '当前身份请使用设计开发生产单模板。' : '当前身份请使用报价员生产单模板。'
}

export function DesignDevProductionOrderModal({
  allowedOrigins,
  roleCodes,
  onClose,
  onCreated,
}: {
  allowedOrigins: ExcelProductionOrderOrigin[]
  roleCodes: string[]
  onClose: () => void
  onCreated: () => void
}) {
  const [orders, setOrders] = useState<ImportedDesignDevOrder[]>([])
  const [error, setError] = useState('')
  const [warnings, setWarnings] = useState<string[]>([])
  const [parsing, setParsing] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [bulkConfirmOpen, setBulkConfirmOpen] = useState(false)
  const [pendingItems, setPendingItems] = useState<ImportedDesignDevOrder[] | null>(null)
  const useGridCreateForms = useOperationSettings().useGridCreateForms
  const startOperation = useOperationCenter()
  const ordersRef = useRef<ImportedDesignDevOrder[]>([])
  const dialogRef = useRef<HTMLElement>(null)
  const onCloseRef = useRef(onClose)
  const busy = parsing
  ordersRef.current = orders
  useEffect(() => () => releaseDesignDevOrders(ordersRef.current), [])
  useEffect(() => { onCloseRef.current = onClose }, [onClose])
  useEffect(() => {
    dialogRef.current?.querySelector<HTMLButtonElement>('button[aria-label="关闭弹窗"]')?.focus()
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onCloseRef.current()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [busy])

  const importExcel = async (file?: File) => {
    if (!file) return
    if (!file.name.toLowerCase().endsWith('.xlsx')) {
      setError('仅支持 .xlsx 文件。请先将旧 .xls 文件另存为 .xlsx。')
      return
    }
    if (file.size > MAX_EXCEL_IMPORT_BYTES) {
      setError(excelImportFileTooLargeMessage())
      return
    }
    setParsing(true)
    setError('')
    try {
      const result = await parseDesignDevOrders(file)
      const origin = result.orders[0]?.origin
      if (origin && !allowedOrigins.includes(origin)) {
        releaseDesignDevOrders(result.orders)
        releaseDesignDevOrders(ordersRef.current)
        setError(originNotAllowedMessage(origin))
        setOrders([])
        setWarnings([])
        return
      }
      releaseDesignDevOrders(ordersRef.current)
      setOrders(result.orders)
      setWarnings(result.warnings)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Excel 导入失败，请检查模板。')
    } finally {
      setParsing(false)
    }
  }

  const removeOrder = (id: string) => {
    const current = ordersRef.current.find((order) => order.id === id)
    current?.images.forEach((image) => {
      if (image.url.startsWith('blob:')) URL.revokeObjectURL(image.url)
    })
    current?.packagingImages?.forEach((image) => {
      if (image.url.startsWith('blob:')) URL.revokeObjectURL(image.url)
    })
    current?.cadImages?.forEach((image) => {
      if (image.url.startsWith('blob:')) URL.revokeObjectURL(image.url)
    })
    setOrders((items) => items.filter((order) => order.id !== id))
  }

  const downloadTemplate = async (origin: ExcelProductionOrderOrigin) => {
    if (downloading || parsing) return
    setDownloading(true)
    setError('')
    try {
      if (origin === 'quoter') await downloadStaticFile(QUOTER_TEMPLATE_PATH, QUOTER_TEMPLATE_FILE_NAME)
      else await downloadStaticFile(DESIGN_DEV_TEMPLATE_PATH, DESIGN_DEV_TEMPLATE_FILE_NAME)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '模板下载失败，请稍后重试。')
    } finally {
      setDownloading(false)
    }
  }

  const commitSubmit = (items: ImportedDesignDevOrder[]) => {
    setBulkConfirmOpen(false)
    startOperation({
      label: `新建生产单（${items.length} 条）`,
      entityPath: 'labor-fee',
      execute: async ({ setStage }) => {
        setStage('process')
        assertImageUploadFileCount(items.reduce(
          (total, order) => total + order.images.length + (order.packagingImages?.length ?? 0) + (order.cadImages?.length ?? 0),
          0,
        ))
        const form = new FormData()
        const metadata = await Promise.all(items.map(async (order, orderIndex) => ({
          origin: order.origin,
          sku: order.sku,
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
        try {
          await requestJsonWithIdempotency('/api/labor-fee-confirmations/design-dev-orders', {
            method: 'POST',
            headers: { 'Idempotency-Key': globalThis.crypto.randomUUID() },
            body: form,
          })
        } catch (reason) {
          if (reason instanceof RequestTimeoutError) throw new Error('生产单提交超时，请检查网络后重试。')
          if (reason instanceof ApiError) throw new Error(readableApiError(reason, '生产单提交失败，请稍后重试。'))
          throw new Error('无法连接工费审核服务，请确认 API 已启动。')
        }
        setStage('finish')
        onCreated()
        onClose()
        return items[0]?.sku ?? null
      },
    })
  }

  const submitItems = (items: ImportedDesignDevOrder[], confirmed = false) => {
    if (!items.length || busy) return
    if (items.length > MAX_DESIGN_DEV_IMPORT_ORDERS) {
      setError(`一次最多提交 ${MAX_DESIGN_DEV_IMPORT_ORDERS} 条生产单。`)
      return
    }
    if (!confirmed && bulkCreateConfirmMessage(items.length)) {
      setPendingItems(items)
      setBulkConfirmOpen(true)
      return
    }
    commitSubmit(items)
  }
  const submit = (confirmed = false) => submitItems(orders, confirmed)

  return (
    <div className="ui-overlay fixed inset-0 z-30 flex items-center justify-center p-4">
      <section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="design-dev-order-title"
        className="ui-dialog flex max-h-[min(900px,calc(100vh-32px))] w-full max-w-[960px] flex-col overflow-hidden rounded-xl border border-[#dce5e6] bg-white shadow-2xl"
      >
        <header className="flex items-center justify-between border-b border-[#e5ebec] px-6 py-4">
          <h2 id="design-dev-order-title" className="text-xl font-semibold text-[#1f3038]">新建生产单</h2>
          <button type="button" aria-label="关闭弹窗" onClick={onClose} disabled={busy} className="grid size-9 place-items-center rounded-md border border-[#dce5e6] text-[#607078] hover:bg-[#f4f7f6] disabled:opacity-50">
            <X size={17} />
          </button>
        </header>
        {useGridCreateForms ? <DesignDevProductionOrderGrid allowedOrigins={allowedOrigins} roleCodes={roleCodes} disabled={busy} onCancel={onClose} onSubmit={(items) => submitItems(items)} /> : <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-4 rounded-lg border border-[#dbe8e2] bg-[#f7fcf9] p-4">
            <div>
              <h3 className="font-semibold text-[#1f5f46]">导入生产单</h3>
              <p className="mt-1 text-xs leading-5 text-[#607078]">{importHint(allowedOrigins, orders[0]?.origin)}</p>
            </div>
            <div className="flex w-full flex-wrap items-center gap-2">
              <ExcelPasteArea disabled={busy || downloading} onFile={importExcel} />
              {allowedOrigins.includes('design_dev') && (
                <button type="button" disabled={parsing || downloading} onClick={() => { void downloadTemplate('design_dev') }} className="inline-flex h-9 items-center gap-2 rounded-md border border-[#9bcfc0] bg-white px-3 text-sm font-semibold text-[#087f68] hover:bg-[#ecfaf4] disabled:opacity-50">
                  <FileSpreadsheet size={16} />
                  {allowedOrigins.length > 1 ? '下载设计开发模板' : '下载模板'}
                </button>
              )}
              {allowedOrigins.includes('quoter') && (
                <button type="button" disabled={parsing || downloading} onClick={() => { void downloadTemplate('quoter') }} className="inline-flex h-9 items-center gap-2 rounded-md border border-[#9bcfc0] bg-white px-3 text-sm font-semibold text-[#087f68] hover:bg-[#ecfaf4] disabled:opacity-50">
                  <FileSpreadsheet size={16} />
                  {allowedOrigins.length > 1 ? '下载报价员模板' : '下载模板'}
                </button>
              )}
            </div>
          </div>
          {error && (
            <div role="alert" className="mb-4 flex items-start gap-2 rounded-md border border-[#f4c8be] bg-[#fff7f5] px-3 py-2.5 text-sm text-[#a94a36]">
              <X size={16} className="mt-0.5 shrink-0" />
              {error}
            </div>
          )}
          {warnings.length > 0 && (
            <div className="mb-4 rounded-md border border-[#f0dfad] bg-[#fffaf0] px-3 py-2.5 text-xs leading-5 text-[#846a21]">
              <p className="font-semibold">导入提示</p>
              {warnings.slice(0, 3).map((warning) => <p key={warning}>{warning}</p>)}
              {warnings.length > 3 && <p>另有 {warnings.length - 3} 条提示。</p>}
            </div>
          )}
          {parsing && <p className="mb-4 text-sm text-[#607078]">正在解析 Excel...</p>}
          {!orders.length && !parsing && <p className="rounded-md border border-dashed border-[#dce5e6] px-4 py-10 text-center text-sm text-[#607078]">请上传包含生产单信息的 Excel 文件。</p>}
          {orders.length > 0 && (
            <ul className="space-y-3">
              {orders.map((order) => (
                <li key={order.id} className="flex gap-3 rounded-lg border border-[#dce5e6] bg-white p-3">
                  <div className="size-16 shrink-0 overflow-hidden rounded-md bg-[#eaf8f3]">
                    {(order.images[0] || order.packagingImages?.[0] || order.cadImages?.[0]) ? <img src={(order.images[0] || order.packagingImages?.[0] || order.cadImages?.[0])?.url} alt="" className="size-full object-cover" /> : null}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-[#1f3038]">{order.sku}</p>
                    <p className="mt-1 truncate text-xs text-[#607078]">
                      {order.origin === 'quoter'
                        ? `数量 ${order.orderQuantity || '—'} · 确认工费 ${order.unitPrice || '—'} · 倒模重量 ${order.castingWeight || '—'} · ${order.supplier || '未填供应商'}`
                        : `${order.supplier || '未填供应商'} · 数量 ${order.orderQuantity || '—'} · 单价 ${order.unitPrice || '—'} · 克重 ${order.gramWeight || '—'}`}
                    </p>
                    <p className="mt-1 line-clamp-2 text-xs leading-5 text-[#607078]">{order.productionRequirements || '无生产要求'}</p>
                    {order.style && <p className="mt-1 text-xs text-[#607078]">款式：{order.style}</p>}
                    {order.origin === 'design_dev' && order.remark ? (
                      <p className="mt-1 line-clamp-2 text-xs leading-5 text-[#1f6f5a]">供应商备注 {order.remark}</p>
                    ) : null}
                  </div>
                  <button type="button" disabled={busy} onClick={() => removeOrder(order.id)} className="h-8 shrink-0 rounded-md px-2 text-xs font-semibold text-[#a94a36] hover:bg-[#fff7f5] disabled:opacity-50">移除</button>
                </li>
              ))}
            </ul>
          )}
        </div>}
        {!useGridCreateForms && <footer className="flex items-center justify-end gap-2 border-t border-[#e5ebec] bg-[#fbfdfc] px-6 py-4">
          <button type="button" onClick={onClose} disabled={busy} className="h-9 rounded-md border border-[#dce5e6] bg-white px-4 text-sm font-semibold text-[#607078] hover:bg-[#f4f7f6] disabled:opacity-50">取消</button>
          {!useGridCreateForms && <UiButton type="button" onClick={() => submit()} disabled={!orders.length || busy} className="gap-2 px-4" variant="primary" size="md">
            <Send size={16} />
            提交生产单
          </UiButton>}
        </footer>}
      </section>
      {bulkConfirmOpen && (
        <ConfirmDialog
          title="确认批量新建生产单"
          message={bulkCreateConfirmMessage((pendingItems ?? orders).length) ?? ''}
          confirmLabel="继续提交"
          busy={false}
          onCancel={() => setBulkConfirmOpen(false)}
          onConfirm={() => { const items = pendingItems ?? orders; setPendingItems(null); submitItems(items, true) }}
        />
      )}
    </div>
  )
}

export default DesignDevProductionOrderModal
