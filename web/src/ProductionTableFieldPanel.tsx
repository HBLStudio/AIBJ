import { PRODUCTION_IMAGE_MAX_BYTES } from '../../shared/production-image-limits'
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { useQuery } from '@tanstack/react-query'
import { X } from 'lucide-react'
import { requestJson } from './apiClient'
import { readableProductionOrderError } from './productionOrderErrors'
import { productionFieldValue, type ProductionDetail, type ProductionListRecord } from './productionWorkspaceTypes'
import type { ProductionTableAccess } from './productionTableEditing'
import { productionTableAttachmentSlots, productionTableFieldAction, productionTableReadOnlyReason, productionTableUploadSlot } from './productionTableFieldPolicy'
import { ProductionTaskUpload } from './ProductionCurrentTask'
import { ProductionDetailActions } from './ProductionDetailActions'
import { ProductionMoldConfirmation } from './ProductionMoldConfirmation'
import { ProductionConfirmOrderDialog } from './ProductionConfirmOrderDialog'
import { ProductionConfirmSupplierDialog } from './ProductionConfirmSupplierDialog'
import { ProductionWorkflowPreviewProvider } from './ProductionWorkflowPreviewScope'
import { assignmentWorkflowValues } from './productionAssignmentValues'
import { UiButton } from './UiButton'
import { productionStatusDisplayLabel } from '../../shared/production-order-workflow'
import { productionPayloadBoolean } from '../../shared/production-payload-values'
import { productionNeedsLaborConfirmation } from '../../shared/production-labor-choice'
import { productionFinalConfirmationImagesError } from './productionFinalConfirmationImages'

export default function ProductionTableFieldPanel({ field, label, record, access, onClose, onSaved }: { field: string; label: string; record: ProductionListRecord; access: ProductionTableAccess; onClose: () => void; onSaved: () => Promise<unknown> }) {
  const dialog = useRef<HTMLElement>(null)
  const title = useId()
  const [files, setFiles] = useState<File[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const query = useQuery({ queryKey: ['production-table-field-detail', record.id], queryFn: () => requestJson<ProductionDetail>('/api/production-workspace/' + encodeURIComponent(record.id)), staleTime: 0 })
  const detail = query.data
  const payload = detail?.payload && typeof detail.payload === 'object' && !Array.isArray(detail.payload) ? detail.payload as Record<string, unknown> : {}
  const kind = productionTableFieldAction(field)
  const current = detail ?? record
  const uploadSlot = productionTableUploadSlot(field, current, access)
  const slot = productionTableAttachmentSlots[field as keyof typeof productionTableAttachmentSlots]
  const attachments = detail && slot ? (slot === 'productImages' ? detail.productImages : detail[slot]) ?? [] : []
  const reason = productionTableReadOnlyReason(field, current)
  const allowed = new Set(detail?.actions ?? [])
  const action = kind !== 'workflow' ? null
    : field === 'cadResult' ? ['confirm_cad', 'submit_cad'].find((value) => allowed.has(value)) ?? null
    : field === 'sampleResult' ? ['confirm_sample', 'confirm_remake', 'submit_sample_photos', 'submit_mold_photos'].find((value) => allowed.has(value)) ?? null
    : field === 'status' ? ['confirm_order', 'confirm_supplier', 'submit_cad', 'confirm_cad', 'confirm_mold', 'confirm_sample', 'confirm_remake', 'confirm_pause', 'confirm_resume', 'confirm_void', 'submit_sample_photos', 'submit_mold_photos'].find((value) => allowed.has(value)) ?? null
    : null
  const close = () => { if (!busy && (!files.length || window.confirm('已选文件尚未上传，确认关闭并放弃所选文件？'))) onClose() }
  const closeRef = useRef(close)
  closeRef.current = close
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    dialog.current?.focus()
    const onKey = (event: globalThis.KeyboardEvent) => {
      const topDialog = Array.from(document.querySelectorAll('[role="dialog"]')).at(-1)
      if (event.key === 'Escape' && topDialog === dialog.current && !document.querySelector('[role="listbox"], [role="menu"]')) { event.preventDefault(); closeRef.current() }
    }
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('keydown', onKey); if (previous?.isConnected) previous.focus() }
  }, [])
  useEffect(() => {
    if (!files.length && !busy) return
    const prevent = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', prevent)
    return () => window.removeEventListener('beforeunload', prevent)
  }, [files.length, busy])
  const trapFocus = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Tab' || event.target instanceof Node && !dialog.current?.contains(event.target)) return
    const controls = Array.from(dialog.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [href]') ?? []).filter((element) => element.getClientRects().length > 0)
    const first = controls[0], last = controls.at(-1)
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
  }
  const refresh = async () => { try { await onSaved(); await query.refetch() } catch { setError('已保存，但资料刷新失败，请重试读取。') } }
  const upload = async () => {
    if (!uploadSlot || !files.length || busy) return
    setBusy(true); setError(null); setSaved(false)
    try {
      const body = new FormData()
      body.append('payload', '{}')
      files.forEach((file) => body.append(uploadSlot, file))
      await requestJson('/api/production-workspace/' + encodeURIComponent(record.id), { method: 'PATCH', body })
      setFiles([]); setSaved(true)
      await refresh()
    } catch (cause) { setError(readableProductionOrderError(cause, '上传失败，所选文件已保留，请重试。')) }
    finally { setBusy(false) }
  }
  const runAction = async (body: Record<string, unknown>, _headers?: HeadersInit, confirmationFiles?: File[]) => {
    if (busy || !detail || typeof body.action !== 'string' || !allowed.has(body.action)) return false
    setBusy(true); setError(null); setSaved(false)
    let imagesSaved = false
    try {
      if (body.action === 'confirm_supplier') {
        const latest = await requestJson<ProductionDetail>('/api/production-workspace/' + encodeURIComponent(record.id))
        const message = productionFinalConfirmationImagesError(latest.finalConfirmationImages ?? [], files, latest.finalConfirmationFromCad || latest.designSourceSync)
        if (message) throw new Error(message)
        if (files.length) {
          const uploadBody = new FormData()
          uploadBody.append('payload', '{}')
          files.forEach((file) => uploadBody.append('finalConfirmationImages', file))
          await requestJson('/api/production-workspace/' + encodeURIComponent(record.id), { method: 'PATCH', body: uploadBody })
          imagesSaved = true
          setFiles([])
          await query.refetch()
        }
      }
      if (confirmationFiles?.length) {
        const form = new FormData()
        form.append('payload', JSON.stringify(body))
        for (const file of confirmationFiles) form.append('confirmationImages', file)
        await requestJson('/api/production-workspace/' + encodeURIComponent(record.id) + '/actions', { method: 'POST', body: form })
      } else {
        await requestJson('/api/production-workspace/' + encodeURIComponent(record.id) + '/actions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      }
      setSaved(true); await refresh(); return true
    } catch (cause) { setError((imagesSaved ? '图片已保存，流程尚未确认成功；可重试办理。' : '') + readableProductionOrderError(cause, '操作失败，请重试。')); return false }
    finally { setBusy(false) }
  }
  const addFiles = (incoming: File[]) => {
    const next = [...files, ...incoming]
    if (next.length + (uploadSlot === 'cadImages' ? 0 : attachments.length) > 10) { setError('每个附件栏最多保存 10 个文件。'); return }
    if (next.reduce((sum, file) => sum + file.size, 0) > PRODUCTION_IMAGE_MAX_BYTES) { setError('本次上传文件合计不能超过 1024MB。'); return }
    if (uploadSlot !== 'dxfFiles' && next.some((file) => !file.type.startsWith('image/'))) { setError('此栏仅支持图片文件。'); return }
    setFiles(next); setError(null); setSaved(false)
  }
  return createPortal(<div role="presentation" className="ui-overlay fixed inset-0 z-[70] grid place-items-center bg-black/30 p-4" onClick={(event) => { event.stopPropagation(); if (event.target === event.currentTarget) close() }}><section ref={dialog} role="dialog" aria-modal="true" aria-labelledby={title} tabIndex={-1} onKeyDown={trapFocus} className="max-h-[90dvh] w-[min(760px,95vw)] overflow-y-auto rounded-xl border border-[#d9e5e0] bg-white p-0 text-text shadow-xl outline-none">
    <header className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-[#e4ecef] bg-white px-5 py-4"><div><h2 id={title} className="text-base font-semibold text-[#263d45]">{label} · {record.businessId || record.sku || record.id}</h2><p className="mt-1 text-xs text-muted">当前环节：{productionStatusDisplayLabel(current.status, current.orderType)}</p></div><button type="button" aria-label="关闭字段面板" disabled={busy} onClick={close} className="rounded p-1 hover:bg-brand-surface"><X size={20} /></button></header>
    <div className="space-y-4 p-5">
      {query.isPending && <p role="status">正在加载资料…</p>}
      {query.error && <div role="alert" className="text-sm text-danger">{readableProductionOrderError(query.error, '资料加载失败。')}<button type="button" className="ml-2 underline" onClick={() => { void query.refetch() }}>重试读取</button></div>}
      {detail && <>
        <p className="rounded-lg bg-[#f3f7f5] p-3 text-sm leading-6">{uploadSlot ? '可在此上传，成功后立即保存到当前生产单；上传资料不会推进流程。' : reason}</p>
        {kind === 'attachment' && <>
          {uploadSlot === 'cadImages' && <p className="text-sm text-muted">新上传的CAD图会作为新版本替换当前CAD图。</p>}
          {attachments.length ? <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">{attachments.map((file) => <li key={file.fileToken}><a href={file.url} target="_blank" rel="noopener noreferrer" className="block rounded-lg border border-border p-2 text-sm text-brand underline">{slot !== 'dxfFiles' && <img src={file.url} alt={file.name} loading="lazy" decoding="async" className="mb-2 h-28 w-full object-contain" />}<span className="block truncate" title={file.name}>{file.name}</span></a></li>)}</ul> : <p className="text-sm text-muted">暂无附件</p>}
          {uploadSlot && <><ProductionTaskUpload label={'选择' + label} accept={uploadSlot === 'dxfFiles' ? undefined : 'image/*'} files={files} disabled={busy} onAdd={addFiles} onRemove={(index) => setFiles((currentFiles) => currentFiles.filter((_, position) => position !== index))} /><UiButton variant="primary" disabled={busy || !files.length} onClick={() => { void upload() }}>{busy ? '正在保存…' : '上传并保存'}</UiButton></>}
        </>}
        {kind === 'source' && <dl className="space-y-3 text-sm"><div><dt className="text-muted">当前值</dt><dd className="mt-1 whitespace-pre-wrap break-words">{productionFieldValue(field, detail) || '—'}</dd></div>{field === 'purchaser' && <div><dt className="text-muted">匹配供应商</dt><dd className="mt-1">{detail.supplier || '尚未选择供应商'}</dd></div>}</dl>}
        {kind === 'workflow' && <ProductionWorkflowPreviewProvider key={detail.status}>
          <p className="text-sm text-muted">仅点击下方明确的流程按钮才会推进流程。</p>
          {action === 'confirm_mold' && <ProductionMoldConfirmation detail={detail} />}
          {(field === 'cadResult' ? detail.cadImages : field === 'sampleResult' ? detail.sampleImages : [])?.map((file) => <a key={file.fileToken} href={file.url} target="_blank" rel="noopener noreferrer" className="inline-block max-w-full rounded border border-border p-2 text-sm text-brand underline">{file.name}</a>)}
          {action === 'confirm_order' ? <ProductionConfirmOrderDialog count={1} busy={busy} actionError={error} initialValues={{ orderType: detail.orderType, urgency: detail.urgency, orderQuantity: detail.orderQuantity, handlerId: detail.handler?.unionId, ...assignmentWorkflowValues(detail.payload) }} onConfirm={(input) => { void runAction({ action: 'confirm_order', ...input }) }} />
            : action === 'confirm_supplier' ? <ProductionConfirmSupplierDialog finalImages={{ images: detail.finalConfirmationImages ?? [], files, onFiles: setFiles, sourceSynced: detail.finalConfirmationFromCad || detail.designSourceSync }} initialValues={{ supplier: detail.supplier, quoterUnionId: detail.quoter?.unionId, needLaborConfirmation: productionNeedsLaborConfirmation(payload) }} busy={busy} actionError={error} onConfirm={(input) => { void runAction({ action: 'confirm_supplier', ...input }) }} />
              : action && (['confirm_cad', 'confirm_mold', 'confirm_sample', 'confirm_remake', 'confirm_pause', 'confirm_resume', 'confirm_void', 'submit_cad'].includes(action) || (action === 'submit_sample_photos' && (detail.needsProductImages === false || productionPayloadBoolean(payload, 'needsProductImages') === false))) ? <ProductionDetailActions detail={{ ...detail, actions: [action] }} action={action} locked={busy} error={error} mobileClient={false} hasUnsavedChanges={false} ready={{ cad: Boolean(detail.cadImages?.length), samplePhoto: false, sampleVideo: false, moldPhoto: false, moldVideo: false }} onAction={runAction} onOpen={() => setError(null)} />
                : <p className="text-sm text-muted">{action === 'submit_sample_photos' || action === 'submit_mold_photos' ? '此环节需使用手机采集照片，视频可选，请在原流程办理。' : '当前环节或身份没有此列的可办理操作。'}</p>}
          {action === 'submit_cad' && !detail.cadImages?.length && <p className="text-sm text-muted">请先在表格「CAD图」栏上传附件。</p>}
        </ProductionWorkflowPreviewProvider>}
      </>}
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      {saved && <p role="status" className="text-sm text-brand">已保存</p>}
    </div>
  </section></div>, document.body)
}
