import { useQuery } from '@tanstack/react-query'
import { requestJson } from './apiClient'

export function ProductionActionContext({ orderId, action }: { orderId: string; action: string }) {
  const comments = useQuery({ queryKey: ['production-action-reasons', orderId, action], queryFn: () => requestJson<{ comments: Array<{ id: string; body: string; approvalAction?: string | null; withdrawnAt?: string | null }> }>('/api/production-workspace/' + encodeURIComponent(orderId) + '/comments'), enabled: ['confirm_void', 'confirm_remake'].includes(action), retry: false, refetchOnWindowFocus: false })
  const reasonAction = action === 'confirm_void' ? 'void' : 'confirm_sample'
  const reason = comments.data?.comments?.filter((comment) => !comment.withdrawnAt && comment.approvalAction?.split(':')[0] === reasonAction).at(-1)?.body
  if (!['confirm_void', 'confirm_remake'].includes(action)) return null
  return <section aria-label="申请原因" className="mb-4 flex items-start gap-2 text-sm">
    <h3 className="shrink-0 font-medium text-ink">申请原因</h3>
    <p className="max-h-24 min-w-0 overflow-y-auto whitespace-pre-wrap text-text [overflow-wrap:anywhere]">{comments.isPending ? '读取中…' : reason || (comments.error ? '读取失败，请重试核对。' : '暂无原因')}</p>
    {comments.error && <button type="button" className="shrink-0 text-brand underline" onClick={() => { void comments.refetch() }}>重试</button>}
  </section>
}
