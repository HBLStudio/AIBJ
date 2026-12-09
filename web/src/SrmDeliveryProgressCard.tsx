import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, CheckCircle2, ExternalLink, PauseCircle, RefreshCw, Truck } from 'lucide-react'
import { requestJson } from './apiClient'
import { UiButton } from './UiButton'

export type SrmDeliveryAlert =
  | 'normal'
  | 'due_soon'
  | 'due_today'
  | 'overdue'
  | 'severe_overdue'
  | 'promised_late'
  | 'missing_due_date'
  | 'completed'

export type SrmProductionState = 'normal' | 'pause_requested' | 'resume_requested'

export type SrmDeliveryProgressItem = {
  contractId: string
  orderId: string
  purchaseNo: string
  status: 'review' | 'published'
  statusLabel: string
  effectiveQuantity: string | null
  shippedQuantity: string
  remainingQuantity: string | null
  unit: string
  dueDate: string | null
  promisedShipDate: string | null
  firstPromisedShipDate: string | null
  progressNote: string
  progressUpdatedAt: string | null
  overdueDays: number
  deliveryAlert: SrmDeliveryAlert
  shipmentCount: number
  lastShippedOn: string | null
  productionState: SrmProductionState
  hasPendingChange: boolean
  sourceConflict: boolean
  updatedAt: string
}

export type SrmDeliveryProgressResponse = {
  available: boolean
  reason?: 'not_configured' | 'unreachable'
  item: SrmDeliveryProgressItem | null
  srmOrderUrl?: string
}

export function computeDeliveryPercent(shippedQuantity: string, effectiveQuantity: string | null): number | null {
  if (!effectiveQuantity) return null
  const effective = Number(effectiveQuantity)
  const shipped = Number(shippedQuantity)
  if (!Number.isFinite(effective) || effective <= 0 || !Number.isFinite(shipped)) return null
  return Math.max(0, Math.min(100, Math.round((shipped / effective) * 100)))
}

function alertBadgeMeta(alert: SrmDeliveryAlert, overdueDays: number): { label: string; className: string } | null {
  switch (alert) {
    case 'completed':
      return { label: '已交齐', className: 'border-emerald-200 bg-emerald-50 text-emerald-700' }
    case 'due_soon':
      return { label: '临近交期', className: 'border-warning-border bg-warning-surface text-warning' }
    case 'due_today':
      return { label: '今日到期', className: 'border-warning-border bg-warning-surface text-warning' }
    case 'overdue':
      return { label: overdueDays > 0 ? `已逾期 ${overdueDays} 天` : '已逾期', className: 'border-danger-border bg-danger-surface text-danger' }
    case 'severe_overdue':
      return { label: overdueDays > 0 ? `严重逾期 ${overdueDays} 天` : '严重逾期', className: 'border-danger bg-danger-surface font-semibold text-danger' }
    case 'promised_late':
      return { label: '承诺晚于交期', className: 'border-warning-border bg-warning-surface text-warning' }
    case 'missing_due_date':
      return { label: '未设交期', className: 'border-border bg-surface-muted text-muted' }
    default:
      return null
  }
}

function formatDateTime(value: string | null): string {
  if (!value) return '—'
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return value
  return parsed.toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

export function SrmDeliveryProgressCard({
  endpoint,
  initialData,
}: {
  endpoint: string
  initialData?: SrmDeliveryProgressResponse | null
}) {
  const [data, setData] = useState<SrmDeliveryProgressResponse | null>(initialData ?? null)
  const [loading, setLoading] = useState(initialData === undefined)
  const [refreshing, setRefreshing] = useState(false)

  const load = useCallback(async (forceRefresh: boolean, signal?: AbortSignal) => {
    if (forceRefresh) setRefreshing(true)
    else setLoading(true)
    try {
      const url = forceRefresh ? `${endpoint}${endpoint.includes('?') ? '&' : '?'}refresh=1` : endpoint
      const next = await requestJson<SrmDeliveryProgressResponse>(url, { signal })
      if (!signal?.aborted) setData(next)
    } catch {
      if (!signal?.aborted) {
        setData({ available: false, reason: 'unreachable', item: null })
      }
    } finally {
      if (!signal?.aborted) {
        setLoading(false)
        setRefreshing(false)
      }
    }
  }, [endpoint])

  useEffect(() => {
    if (initialData !== undefined) {
      setData(initialData)
      setLoading(false)
      return
    }
    const controller = new AbortController()
    void load(false, controller.signal)
    return () => controller.abort()
  }, [endpoint, initialData, load])

  if (loading && !data) {
    return (
      <section aria-label="尚达 SRM 实时交付进度" className="rounded-lg border border-border bg-surface px-4 py-3 text-xs text-muted">
        <div className="flex items-center gap-2">
          <Truck size={14} aria-hidden="true" className="text-brand" />
          <span>正在加载尚达 SRM 交付进度…</span>
        </div>
      </section>
    )
  }

  if (!data || (!data.available && data.reason === 'not_configured')) {
    return null
  }

  if (!data.available) {
    return (
      <section aria-label="尚达 SRM 实时交付进度" className="rounded-lg border border-border bg-surface-muted/50 px-4 py-2.5 text-xs text-muted">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5">
            <Truck size={14} aria-hidden="true" />
            尚达 SRM 交付进度暂时不可达，不影响当前页面其他操作。
          </span>
          <UiButton size="sm" icon={RefreshCw} disabled={refreshing} onClick={() => void load(true)}>
            {refreshing ? '刷新中…' : '重试'}
          </UiButton>
        </div>
      </section>
    )
  }

  if (!data.item) {
    return (
      <section aria-label="尚达 SRM 实时交付进度" className="rounded-lg border border-border bg-surface-muted/40 px-4 py-2.5 text-xs text-muted">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5">
            <Truck size={14} aria-hidden="true" />
            尚达 SRM 暂无同步的交付进度记录。
          </span>
          <UiButton size="sm" icon={RefreshCw} disabled={refreshing} onClick={() => void load(true)}>
            {refreshing ? '刷新中…' : '刷新'}
          </UiButton>
        </div>
      </section>
    )
  }

  const item = data.item
  const percent = computeDeliveryPercent(item.shippedQuantity, item.effectiveQuantity)
  const alertMeta = alertBadgeMeta(item.deliveryAlert, item.overdueDays)
  const isPublished = item.status === 'published'
  const progressBarTone = item.deliveryAlert === 'completed'
    ? 'bg-emerald-500'
    : item.deliveryAlert === 'overdue' || item.deliveryAlert === 'severe_overdue'
      ? 'bg-danger'
      : item.deliveryAlert === 'due_soon' || item.deliveryAlert === 'due_today' || item.deliveryAlert === 'promised_late'
        ? 'bg-amber-500'
        : 'bg-brand'

  return (
    <section
      aria-label="尚达 SRM 实时交付进度"
      className="rounded-lg border border-border bg-surface p-4 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-ink">
            <Truck size={16} aria-hidden="true" className="text-brand" />
            尚达 SRM 实时交付进度
          </span>
          <span
            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium ${
              isPublished
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                : 'border-border bg-surface-muted text-muted'
            }`}
          >
            {isPublished && <CheckCircle2 size={12} aria-hidden="true" />}
            {item.statusLabel}
          </span>
          {item.purchaseNo && (
            <span className="rounded bg-surface-muted px-2 py-0.5 font-mono text-xs text-text">
              采购单号：{item.purchaseNo}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {data.srmOrderUrl && (
            <a
              href={data.srmOrderUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-control border border-border bg-surface px-2.5 py-1 text-xs font-medium text-brand transition-colors hover:bg-brand-surface"
            >
              在尚达 SRM 查看
              <ExternalLink size={12} aria-hidden="true" />
            </a>
          )}
          <UiButton
            size="sm"
            icon={RefreshCw}
            disabled={refreshing}
            aria-label="刷新尚达 SRM 交付进度"
            onClick={() => void load(true)}
          >
            {refreshing ? '刷新中…' : '刷新'}
          </UiButton>
        </div>
      </div>

      {(alertMeta || item.productionState !== 'normal' || item.hasPendingChange || item.sourceConflict) && (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5" aria-label="交付风险提示">
          {alertMeta && (
            <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs ${alertMeta.className}`}>
              {(item.deliveryAlert === 'overdue' || item.deliveryAlert === 'severe_overdue' || item.deliveryAlert === 'promised_late') && (
                <AlertTriangle size={12} aria-hidden="true" />
              )}
              {alertMeta.label}
            </span>
          )}
          {item.productionState === 'pause_requested' && (
            <span className="inline-flex items-center gap-1 rounded-full border border-warning-border bg-warning-surface px-2.5 py-0.5 text-xs text-warning">
              <PauseCircle size={12} aria-hidden="true" />
              暂停生产中
            </span>
          )}
          {item.productionState === 'resume_requested' && (
            <span className="inline-flex items-center gap-1 rounded-full border border-border bg-brand-surface px-2.5 py-0.5 text-xs text-brand">
              申请恢复生产
            </span>
          )}
          {item.hasPendingChange && (
            <span className="inline-flex items-center gap-1 rounded-full border border-warning-border bg-warning-surface px-2.5 py-0.5 text-xs text-warning">
              有待确认变更
            </span>
          )}
          {item.sourceConflict && (
            <span className="inline-flex items-center gap-1 rounded-full border border-danger-border bg-danger-surface px-2.5 py-0.5 text-xs text-danger">
              来源资料待核对
            </span>
          )}
        </div>
      )}

      <div className="mt-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
          <span className="font-medium text-ink">
            已发 {item.shippedQuantity} / 应交 {item.effectiveQuantity ?? '—'} {item.unit}
            <span className="ml-1.5 text-muted">· 剩余 {item.remainingQuantity ?? '—'} {item.unit}</span>
          </span>
          {percent !== null && <span className="font-semibold text-text">{percent}%</span>}
        </div>
        <div
          role="progressbar"
          aria-label="发货完成进度"
          aria-valuenow={percent ?? 0}
          aria-valuemin={0}
          aria-valuemax={100}
          className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-surface-muted"
        >
          <div
            className={`h-full rounded-full transition-all ${progressBarTone}`}
            style={{ width: `${percent ?? 0}%` }}
          />
        </div>
      </div>

      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-xs sm:grid-cols-4">
        <div>
          <dt className="text-muted">最晚交期</dt>
          <dd className="mt-0.5 font-medium text-ink">{item.dueDate || '未设置'}</dd>
        </div>
        <div>
          <dt className="text-muted">供应商预计出货日</dt>
          <dd className="mt-0.5 font-medium text-ink">
            {item.promisedShipDate || '待确认'}
            {item.firstPromisedShipDate && item.firstPromisedShipDate !== item.promisedShipDate && (
              <span className="ml-1 font-normal text-muted">（首次：{item.firstPromisedShipDate}）</span>
            )}
          </dd>
        </div>
        <div>
          <dt className="text-muted">发货记录</dt>
          <dd className="mt-0.5 font-medium text-ink">
            {item.shipmentCount} 笔{item.lastShippedOn ? ` · 最近 ${item.lastShippedOn}` : ''}
          </dd>
        </div>
        <div>
          <dt className="text-muted">进度更新时间</dt>
          <dd className="mt-0.5 text-text">{formatDateTime(item.progressUpdatedAt || item.updatedAt)}</dd>
        </div>
      </dl>

      {item.progressNote && (
        <p className="mt-2.5 rounded-control bg-surface-muted/70 px-3 py-2 text-xs leading-5 text-text">
          <span className="font-medium text-muted">供应商进度备注：</span>
          {item.progressNote}
        </p>
      )}
    </section>
  )
}
