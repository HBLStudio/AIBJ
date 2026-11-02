import { useQuery } from '@tanstack/react-query'
import { requestJson } from './apiClient'
import { productionStatusDisplayLabel } from '../../shared/production-order-workflow'
import { productionPayloadText, type ProductionDetail } from './productionWorkspaceTypes'
import { productionActionOutcome } from './productionActionOutcome'

export function ProductionActionContext({ detail, action }: { detail: ProductionDetail; action: string }) {
  const comments = useQuery({ queryKey: ['production-action-reasons', detail.id, action], queryFn: () => requestJson<{ comments: Array<{ id: string; body: string; approvalAction?: string | null; withdrawnAt?: string | null }> }>('/api/production-workspace/' + encodeURIComponent(detail.id) + '/comments'), enabled: ['confirm_void', 'confirm_remake'].includes(action), retry: false, refetchOnWindowFocus: false })
  const reasonAction = action === 'confirm_void' ? 'void' : 'confirm_sample'
  const reason = comments.data?.comments?.filter((comment) => !comment.withdrawnAt && comment.approvalAction?.split(':')[0] === reasonAction).at(-1)?.body
  const destructive = ['void', 'confirm_void', 'return_to_step', 'withdraw_submission'].includes(action)
  const follower = detail.followerRequirements || productionPayloadText(detail.payload, 'followerRequirements')
  return <section aria-label="当前办理依据" className="mb-4 space-y-2 rounded-control border border-border bg-surface-muted p-3 text-sm">
    <h3 className="font-semibold text-ink">当前为什么需要处理</h3>
    <p>当前环节：{productionStatusDisplayLabel(detail.status, detail.orderType, detail.laborStatus)}</p>
    {!destructive && <><p className="max-h-28 overflow-y-auto whitespace-pre-wrap [overflow-wrap:anywhere]">业务生产要求：{detail.productionRequirements || '未填写'}</p>{follower && <p className="max-h-28 overflow-y-auto whitespace-pre-wrap [overflow-wrap:anywhere]">跟单生产要求：{follower}</p>}</>}
    {['confirm_void', 'confirm_remake'].includes(action) && <div className="rounded-control border border-warning-border bg-warning-surface p-3"><p className="font-medium text-ink">{action === 'confirm_void' ? '作废申请原因' : '业务退回原因'}</p><p className="mt-1 max-h-32 overflow-y-auto whitespace-pre-wrap [overflow-wrap:anywhere]">{comments.isPending ? '正在读取原因…' : reason || (comments.error ? '原因读取失败，请重试后核对。' : '暂无可见原因记录，请核实后办理。')}</p>{comments.error && <button type="button" className="mt-2 text-brand underline" onClick={() => { void comments.refetch() }}>重试读取原因</button>}</div>}
    {['confirm_order', 'confirm_supplier'].includes(action) && <div><h3 className="font-semibold text-ink">提交后会发生什么</h3><p>{productionActionOutcome(detail, action)}</p></div>}
    {destructive && <p className="font-medium text-danger">影响范围：{productionActionOutcome(detail, action)}</p>}
  </section>
}
