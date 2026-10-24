import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { requestJson } from './apiClient'
import { readableApiError } from './errorMessages'
import { PersonPicker } from './PersonBadge'
import { UiButton } from './UiButton'

type Handler = { unionId: string; name: string; avatarUrl?: string | null }

export function ProductionConfirmOrderDialog({
  count,
  busy,
  actionError,
  onCancel,
  onConfirm,
  actionHost,
  assignmentOnly = false,
}: {
  count: number
  busy: boolean
  actionError?: string | null
  onCancel?: () => void
  onConfirm: (input: { orderType: '样品' | '大货'; orderQuantity: number; handlerId: string; urgency: '紧急' | '正常交期' }) => void | Promise<void>
  actionHost?: HTMLElement | null
  assignmentOnly?: boolean
}) {
  const [handlers, setHandlers] = useState<Handler[]>([])
  const [handlerId, setHandlerId] = useState('')
  const [orderType, setOrderType] = useState<'样品' | '大货'>('样品')
  const [urgency, setUrgency] = useState<'紧急' | '正常交期'>('正常交期')
  const [orderQuantity, setOrderQuantity] = useState('1')
  const [error, setError] = useState('')

  useEffect(() => {
    void requestJson<{ users?: Handler[] }>('/api/production-orders/handlers').then((result) => {
      setHandlers(result.users ?? [])
    }).catch((cause) => setError(readableApiError(cause, '跟单员列表加载失败。')))
  }, [])

  const confirmButton = (<UiButton
            type="button"
            variant="primary"
            disabled={busy || !handlerId || !Number.isFinite(Number(orderQuantity)) || Number(orderQuantity) < 0}
            onClick={() => void onConfirm({ orderType, orderQuantity: Number(orderQuantity), handlerId, urgency })}
          >
            确认
          </UiButton>)

  const form = (
      <section aria-label="指派跟单员" className="w-full space-y-4">
        <div>
          <h3 className="text-sm font-semibold text-ink">指派跟单员{count > 1 ? `（${count} 条）` : ''}</h3>
          <p className="mt-1 text-sm text-muted">{assignmentOnly ? '指定后续负责的跟单员，当前流程状态保持不变。' : '提交后生产单才会进入跟单处理。'}</p>
        </div>
        <div className="grid gap-3 text-sm md:grid-cols-2 xl:grid-cols-4">
          {!assignmentOnly && <><label className="block">订单类型
            <select value={orderType} onChange={(event) => setOrderType(event.target.value as '样品' | '大货')} className="mt-1 h-9 w-full rounded-control border border-border px-2">
              <option value="样品">样品</option>
              <option value="大货">大货</option>
            </select>
          </label>
          <label className="block">紧急程度
            <select value={urgency} onChange={(event) => setUrgency(event.target.value as '紧急' | '正常交期')} className="mt-1 h-9 w-full rounded-control border border-border px-2">
              <option value="正常交期">正常交期</option>
              <option value="紧急">紧急</option>
            </select>
          </label>
          <label className="block">下单数量<input value={orderQuantity} onChange={(event) => setOrderQuantity(event.target.value)} className="mt-1 h-9 w-full rounded-control border border-border px-3" /></label></>}
          <div>
            <span className="mb-1 block">跟单员</span>
            <PersonPicker options={handlers} value={handlerId} onChange={setHandlerId} ariaLabel="跟单员" emptyLabel="请选择跟单员" zIndex={onCancel ? 140 : 80} />
          </div>
          {error && <p role="alert" className="text-danger">{error}</p>}
          {actionError && <p role="alert" className="rounded-control border border-danger bg-danger-surface px-3 py-2 text-danger">{actionError}</p>}
        </div>
        {actionHost !== undefined ? (actionHost ? createPortal(confirmButton, actionHost) : null) : <footer className="flex justify-end gap-2 border-t border-border pt-4">{onCancel && <UiButton disabled={busy} onClick={onCancel}>取消</UiButton>}{confirmButton}</footer>}
      </section>
  )
  if (!onCancel) return form
  return <div className="ui-overlay fixed inset-0 z-[120] grid place-items-center p-4" role="presentation" onClick={(event) => { if (event.target === event.currentTarget && !busy) onCancel() }}><section role="dialog" aria-modal="true" aria-label="指派跟单员" className="w-full max-w-2xl rounded-panel border border-border bg-surface p-5 shadow-panel">{form}</section></div>
}
