import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { productionListActionAllowed, type ProductionRowTask } from './productionRowAction'
import { productionFollowerValue, productionListActionSummary } from './productionListAction'
import { useProductionListAction } from './useProductionListAction'
import { readableProductionOrderError } from './productionOrderErrors'
import { ProductionListActionFields } from './ProductionListActionFields'
import { ProductionWorkflowPreviewProvider } from './ProductionWorkflowPreviewScope'
import { ConfirmDialog } from './ConfirmDialog'
import { LoadingStatus } from './LoadingStatus'
import { UiButton } from './UiButton'
import { useOperationNotify } from './OperationCenter'
import { isMobileProductionClient } from '../../shared/production-media'
import type { ProductionListRecord } from './productionWorkspaceTypes'

export default function ProductionListActionDialog({ record, task, onClose, onSaved }: { record: ProductionListRecord; task: ProductionRowTask; onClose: () => void; onSaved: () => Promise<unknown> }) {
  const title = useId()
  const dialog = useRef<HTMLElement>(null)
  const notify = useOperationNotify()
  const mobile = isMobileProductionClient(navigator.userAgent, navigator.platform, navigator.maxTouchPoints)
  const done = async () => {
    try { await onSaved() } catch { notify('failure', '列表刷新失败', '操作已成功，请刷新列表查看最新状态。') }
    notify('success', '操作已提交', task.label + '已完成。')
    onClose()
  }
  const workflow = useProductionListAction(record, task.action, mobile, done, onSaved)
  const { query, busy, error, pending } = workflow
  const detail = query.data
  const [follower, setFollower] = useState({ followerSku: '', followerRequirements: '' })
  const initialized = useRef(false)
  useEffect(() => {
    if (!detail || initialized.current) return
    initialized.current = true
    setFollower({ followerSku: productionFollowerValue(detail, 'followerSku'), followerRequirements: productionFollowerValue(detail, 'followerRequirements') })
  }, [detail])
  const close = () => { if (!busy && !pending) onClose() }
  const closeRef = useRef(close)
  closeRef.current = close
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    dialog.current?.focus()
    const key = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape' && Array.from(document.querySelectorAll('[role="dialog"]')).at(-1) === dialog.current && !document.querySelector('[role="listbox"], [role="menu"]')) closeRef.current()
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
  const voidAction = task.action === 'void' || task.action === 'confirm_void'
  const returnAction = task.action === 'return_to_step'
  const exceptional = voidAction || task.action === 'withdraw_submission' || returnAction
  const confirmLabel = task.action === 'void' ? record.status === '待指派跟单员' ? '确认作废' : '提交申请' : task.action === 'confirm_void' ? '确认作废' : task.action === 'withdraw_submission' ? '确认撤回' : returnAction ? '确认退回' : '确认提交'
  return createPortal(<>
    <div className="ui-overlay fixed inset-0 z-[100] grid place-items-center p-3 sm:p-5" onClick={(event) => { event.stopPropagation(); if (event.target === event.currentTarget) close() }}>
      <section ref={dialog} role="dialog" aria-modal="true" aria-labelledby={title} tabIndex={-1} onKeyDown={trap} className={`flex max-h-[90dvh] w-full ${returnAction ? 'max-w-2xl' : 'max-w-4xl'} flex-col rounded-panel border border-border bg-surface shadow-panel outline-none`}>
        <header className="flex items-center justify-between border-b border-border p-4"><div><h2 id={title} className="font-semibold text-ink">列表办理：{task.label}</h2><p className="mt-1 text-xs text-muted">{record.businessId || record.id} · {record.sku || '未填写 SKU'}</p></div><UiButton aria-label="关闭办理弹窗" disabled={busy || Boolean(pending)} onClick={close}><X size={16} /></UiButton></header>
        <div className="min-h-0 overflow-y-auto p-4 sm:p-5">
          {query.isPending ? <LoadingStatus>正在读取最新生产单…</LoadingStatus> : query.error && !detail ? <div><p role="alert" className="text-sm text-danger">{readableProductionOrderError(query.error, '读取生产单失败。')}</p><UiButton disabled={busy} onClick={() => { void query.refetch() }}>重试读取</UiButton></div> : !available ? <div><p role="alert" className="text-sm text-danger">当前环节或权限已变化，请关闭弹窗并刷新列表后办理。</p><UiButton onClick={() => { void onSaved(); onClose() }}>刷新列表</UiButton></div> : <ProductionWorkflowPreviewProvider>
            {!returnAction && <p className="mb-4 whitespace-pre-wrap text-sm text-muted">业务生产要求：{detail.productionRequirements || '未填写'}</p>}
            {error && <p role="alert" className="mb-4 rounded-control border border-danger bg-danger-surface p-3 text-sm text-danger">{error}</p>}
            <fieldset disabled={busy || Boolean(pending)} className="min-w-0 space-y-4">
              {task.action === 'confirm_supplier' && <div className="grid gap-3 rounded-panel border border-border p-4"><label className="space-y-2 text-sm">跟单 SKU <span className="text-danger">*</span><input aria-label="跟单 SKU" maxLength={200} value={follower.followerSku} onChange={(event) => setFollower((value) => ({ ...value, followerSku: event.target.value }))} className="block h-11 w-full rounded-control border border-border px-3" /></label><label className="space-y-2 text-sm">跟单生产要求 <span className="text-danger">*</span><textarea aria-label="跟单生产要求" maxLength={8000} value={follower.followerRequirements} onChange={(event) => setFollower((value) => ({ ...value, followerRequirements: event.target.value }))} className="block min-h-24 w-full rounded-control border border-border p-3" /></label></div>}
              <ProductionListActionFields detail={detail} action={task.action} busy={busy || Boolean(pending)} files={workflow.files} onFiles={workflow.setFiles} onPrepare={(input) => { void workflow.prepare(input, follower) }} />
            </fieldset>
          </ProductionWorkflowPreviewProvider>}
        </div>
      </section>
    </div>
    {pending && <ConfirmDialog title={exceptional ? task.label : '确认提交当前环节'} message={`${record.businessId || record.id}：${productionListActionSummary(pending, detail)}`} confirmLabel={confirmLabel} variant={voidAction ? 'danger' : task.action === 'withdraw_submission' || returnAction ? 'warning' : 'primary'} busy={busy} onCancel={() => workflow.setPending(null)} onConfirm={() => { void workflow.submit(follower) }} />}
  </>, document.body)
}
