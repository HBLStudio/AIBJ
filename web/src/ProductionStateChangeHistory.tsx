import { Ban, CheckCircle2, Clock, PauseCircle, PlayCircle } from 'lucide-react'
import { productionStatusDisplayLabel } from '../../shared/production-workspace-views'
import { useImagePreview } from './ImagePreview'
import type { ProductionStateChange } from './productionWorkspaceTypes'

const changeTypeMeta: Record<ProductionStateChange['changeType'], { label: string; badgeClass: string; icon: typeof PauseCircle }> = {
  pause: { label: '暂停生产', badgeClass: 'border-warning-border bg-warning-surface text-warning', icon: PauseCircle },
  resume: { label: '启用生产', badgeClass: 'border-emerald-200 bg-emerald-50 text-emerald-700', icon: PlayCircle },
  void: { label: '作废生产单', badgeClass: 'border-danger-border bg-danger-surface text-danger', icon: Ban },
}

const statusLabels: Record<ProductionStateChange['status'], { label: string; className: string }> = {
  pending_confirm: { label: '待跟单确认上传截图', className: 'border-warning-border bg-warning-surface text-warning' },
  confirmed: { label: '跟单已确认', className: 'border-emerald-200 bg-emerald-50 text-emerald-700' },
  direct_voided: { label: '已直接作废', className: 'border-danger-border bg-danger-surface text-danger' },
}

function formatDateTime(value: string | null | undefined) {
  if (!value) return '—'
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return value
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(parsed)
}

export function ProductionStateChangeHistory({
  changes,
  orderType,
}: {
  changes?: ProductionStateChange[]
  orderType?: string | null
}) {
  const preview = useImagePreview()
  if (!changes?.length) return null
  return (
    <section aria-label="暂停、启用与作废变更记录" className="rounded-panel border border-border bg-surface p-4 shadow-sm">
      <div className="flex items-center justify-between gap-2 border-b border-border pb-2.5">
        <h3 className="text-sm font-semibold text-ink">暂停 / 启用 / 作废操作记录（{changes.length}）</h3>
        <span className="text-xs text-muted">系统完整留存历次发起、确认与供应商确认截图</span>
      </div>
      <div className="mt-3 space-y-3">
        {changes.map((item) => {
          const typeMeta = changeTypeMeta[item.changeType]
          const TypeIcon = typeMeta.icon
          const statusMeta = statusLabels[item.status]
          const gallery = item.confirmationImages.map((img) => ({ url: img.url, name: img.name }))
          return (
            <article key={item.id} className="space-y-2.5 rounded-control border border-border bg-surface-muted/35 p-3 text-xs leading-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-medium ${typeMeta.badgeClass}`}>
                    <TypeIcon size={12} aria-hidden="true" />
                    {typeMeta.label}
                  </span>
                  <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-medium ${statusMeta.className}`}>
                    {item.status === 'pending_confirm' ? <Clock size={12} aria-hidden="true" /> : <CheckCircle2 size={12} aria-hidden="true" />}
                    {statusMeta.label}
                  </span>
                  {item.workflowStatusBefore && (
                    <span className="rounded bg-surface px-2 py-0.5 text-muted">
                      原环节：{productionStatusDisplayLabel(item.workflowStatusBefore, orderType)}
                    </span>
                  )}
                </div>
                <span className="text-muted">发起时间：{formatDateTime(item.requestedAt)}</span>
              </div>

              <div className="grid gap-1.5 sm:grid-cols-2">
                <div>
                  <span className="text-muted">业务发起人：</span>
                  <span className="font-medium text-ink">{item.requestedBy.name || item.requestedBy.unionId}</span>
                </div>
                {item.confirmedBy && (
                  <div>
                    <span className="text-muted">{item.status === 'direct_voided' ? '直接作废人：' : '跟单确认人：'}</span>
                    <span className="font-medium text-ink">{item.confirmedBy.name || item.confirmedBy.unionId}</span>
                    {item.confirmedAt && <span className="ml-1.5 text-muted">（{formatDateTime(item.confirmedAt)}）</span>}
                  </div>
                )}
              </div>

              {item.requestReason && (
                <p className="whitespace-pre-wrap rounded bg-surface px-2.5 py-1.5 text-text [overflow-wrap:anywhere]">
                  <span className="font-medium text-muted">发起原因/说明：</span>
                  {item.requestReason}
                </p>
              )}

              {item.confirmNote && (
                <p className="whitespace-pre-wrap rounded bg-surface px-2.5 py-1.5 text-text [overflow-wrap:anywhere]">
                  <span className="font-medium text-muted">跟单确认备注：</span>
                  {item.confirmNote}
                </p>
              )}

              {item.confirmationImages.length > 0 && (
                <div className="space-y-1.5">
                  <div className="font-medium text-muted">供应商确认聊天截图（{item.confirmationImages.length} 张）</div>
                  <div className="flex flex-wrap gap-2">
                    {item.confirmationImages.map((img, index) => (
                      <button
                        key={img.fileToken || `${item.id}-${index}`}
                        type="button"
                        onClick={() => preview.open(gallery, index)}
                        className="group overflow-hidden rounded-control border border-border bg-surface transition hover:border-brand"
                      >
                        <img
                          src={img.url}
                          alt={img.name || `供应商确认截图 ${index + 1}`}
                          className="h-20 w-20 object-cover transition group-hover:scale-105"
                        />
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </article>
          )
        })}
      </div>
    </section>
  )
}
