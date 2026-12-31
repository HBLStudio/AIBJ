import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, X } from 'lucide-react'
import { productionListActionAllowed, type ProductionRowTask } from './productionRowAction'
import { productionFollowerValue } from './productionListAction'
import { useProductionListAction, type ProductionResubmissionOptions } from './useProductionListAction'
import { readableProductionOrderError } from './productionOrderErrors'
import { ProductionListActionFields } from './ProductionListActionFields'
import { ProductionActionContext } from './ProductionActionContext'
import { ProductionWorkflowPreviewProvider } from './ProductionWorkflowPreviewScope'
import { LoadingStatus } from './LoadingStatus'
import { UiButton } from './UiButton'
import { useOperationNotify } from './OperationCenter'
import { isMobileProductionClient } from '../../shared/production-media'
import type { ProductionListRecord } from './productionWorkspaceTypes'
import { ImagePreviewProvider } from './ImagePreview'

export default function ProductionListActionDialog({ record, task, onClose, onSaved, onSubmitted, resubmission }: { record: ProductionListRecord; task: ProductionRowTask; onClose: () => void; onSaved: () => Promise<unknown>; onSubmitted?: () => void; resubmission?: ProductionResubmissionOptions }) {
  const title = useId()
  const dialog = useRef<HTMLElement>(null)
  const notify = useOperationNotify()
  const mobile = isMobileProductionClient(navigator.userAgent, navigator.platform, navigator.maxTouchPoints)
  const done = async () => {
    onSubmitted?.()
    try { await onSaved() } catch { notify('failure', '列表刷新失败', '操作已成功，请刷新列表查看最新状态。') }
    notify('success', '操作已提交', task.label + '已完成。')
    onClose()
  }
  const workflow = useProductionListAction(record, task.action, mobile, done, onSaved, resubmission)
  const { query, busy, error } = workflow
  const detail = query.data
  const identity = detail ?? record
  const [follower, setFollower] = useState({ followerSku: '', followerRequirements: '' })
  const initialized = useRef(false)
  useEffect(() => {
    if (!detail || initialized.current) return
    initialized.current = true
    setFollower({ followerSku: productionFollowerValue(detail, 'followerSku'), followerRequirements: productionFollowerValue(detail, 'followerRequirements') })
  }, [detail])
  const close = () => { if (!busy) onClose() }
  const closeRef = useRef(close)
  closeRef.current = close
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    dialog.current?.focus()
    const key = (event: globalThis.KeyboardEvent) => {
      const popupOpen = Array.from(document.querySelectorAll('[role="listbox"], [role="menu"]')).some(element => element.getClientRects().length > 0)
      if (event.key === 'Escape' && Array.from(document.querySelectorAll('[role="dialog"]')).at(-1) === dialog.current && !popupOpen) closeRef.current()
    }
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('keydown', key); if (previous?.isConnected) previous.focus() }
  }, [])
  const trap = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Tab' || !(event.target instanceof Node) || !dialog.current?.contains(event.target)) return
    const controls = [...dialog.current.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [href]')].filter((element) => element.getClientRects().length)
    if (event.shiftKey && document.activeElement === controls[0]) { event.preventDefault(); controls.at(-1)?.focus() }
    else if (!event.shiftKey && document.activeElement === controls.at(-1)) { event.preventDefault(); controls[0]?.focus() }
  }
  const available = detail && detail.status === record.status && productionListActionAllowed(detail, task.action)
  const returnAction = task.action === 'return_to_step'
  const directVoid = task.action === 'void' && (record.underlyingWorkflowStatus || record.status) === '待指派跟单员' && !record.contractPreviouslyIssued
  return <ImagePreviewProvider hoverZIndex={110} viewerZIndex={120}>{createPortal(<>
    <div className="ui-overlay fixed inset-0 z-[100] grid place-items-center p-3 sm:p-5" onClick={(event) => { event.stopPropagation(); if (event.target === event.currentTarget) close() }}>
      <section ref={dialog} role="dialog" aria-modal="true" aria-labelledby={title} tabIndex={-1} onKeyDown={trap} className={`flex max-h-[90dvh] w-full ${directVoid ? 'max-w-xl overflow-hidden' : returnAction ? 'max-w-2xl' : 'max-w-4xl'} flex-col rounded-panel border border-border bg-surface shadow-panel outline-none`}>
        <header className={`flex shrink-0 items-center justify-between gap-3 border-b border-border ${directVoid ? 'p-4 sm:px-5' : 'p-4'}`}><div className="flex min-w-0 items-center gap-3">{directVoid && <span className="grid size-10 shrink-0 place-items-center rounded-full bg-danger-surface text-danger"><AlertTriangle size={20} aria-hidden="true" /></span>}{!directVoid && identity.image && <img src={identity.image} alt="本次办理产品图" className="size-14 shrink-0 rounded-control border border-border object-contain" />}<div className="min-w-0"><h2 id={title} className="font-semibold text-ink">列表办理：{task.label}</h2><p className="mt-1 text-xs text-muted [overflow-wrap:anywhere]">生产单：{identity.businessId || identity.id} · SKU：{identity.sku || '未填写'}</p></div></div><UiButton aria-label="关闭办理弹窗" className="shrink-0" disabled={busy} onClick={close}><X size={16} /></UiButton></header>
        <div className={`min-h-0 overflow-y-auto ${directVoid && available ? 'px-4 pt-4 sm:px-5 sm:pt-5' : 'p-4 sm:p-5'}`}>
          {query.isPending ? <LoadingStatus>正在读取最新生产单…</LoadingStatus> : query.error && !detail ? <div><p role="alert" className="text-sm text-danger">{readableProductionOrderError(query.error, '读取生产单失败。')}</p><UiButton disabled={busy} onClick={() => { void query.refetch() }}>重试读取</UiButton></div> : !available ? <div><p role="alert" className="text-sm text-danger">当前环节或权限已变化，请关闭弹窗并刷新列表后办理。</p><UiButton onClick={() => { void onSaved(); onClose() }}>刷新列表</UiButton></div> : <ProductionWorkflowPreviewProvider>
            <ProductionActionContext orderId={detail.id} action={task.action} fallbackReason={detail.pauseRequestNote || detail.stateChanges?.[0]?.requestReason} />
            {error && <p role="alert" className="mb-4 rounded-control border border-danger bg-danger-surface p-3 text-sm text-danger">{error}</p>}
            <fieldset disabled={busy} className="min-w-0 space-y-4">
              {task.action === 'confirm_supplier' && <div className="grid gap-3 rounded-panel border border-border p-4">{detail.designSourceSync && <p className="text-sm text-muted">跟单 SKU、跟单生产要求自动同步，只读；请在业务 SKU、业务生产要求中维护。</p>}<label className="space-y-2 text-sm">跟单 SKU <span className="text-danger">*</span><input aria-label="跟单 SKU" readOnly={detail.designSourceSync} maxLength={200} value={detail.designSourceSync ? productionFollowerValue(detail, 'followerSku') : follower.followerSku} onChange={(event) => setFollower((value) => ({ ...value, followerSku: event.target.value }))} className="block h-11 w-full rounded-control border border-border px-3" /></label><label className="space-y-2 text-sm">跟单生产要求 <span className="text-danger">*</span><textarea aria-label="跟单生产要求" readOnly={detail.designSourceSync} maxLength={8000} value={detail.designSourceSync ? productionFollowerValue(detail, 'followerRequirements') : follower.followerRequirements} onChange={(event) => setFollower((value) => ({ ...value, followerRequirements: event.target.value }))} className="block min-h-24 w-full rounded-control border border-border p-3" /></label></div>}
              <ProductionListActionFields detail={detail} action={task.action} busy={busy} files={workflow.files} onFiles={workflow.setFiles} onPrepare={(input) => { void workflow.submit(follower, input) }} onCancel={close} onRefresh={async () => { await query.refetch({ throwOnError: true }); void onSaved().catch(() => undefined) }} />
            </fieldset>
          </ProductionWorkflowPreviewProvider>}
        </div>
      </section>
    </div>
  </>, document.body)}</ImagePreviewProvider>
}
