import { CircleAlert, RotateCcw } from 'lucide-react'
import { LoginLayout, loginActionClass } from './FeishuLogin'

export function AuthUnavailablePage({ error, requestId, onRetry }: { error: string | null; requestId: string | null; onRetry: () => void }) {
  const requestIdSuffix = ` 请求 ID：${requestId}`
  const visibleError = requestId && error?.endsWith(requestIdSuffix) ? error.slice(0, -requestIdSuffix.length) : error
  const detailError = visibleError === '登录服务暂不可用，请稍后重试。' ? null : visibleError

  return (
    <LoginLayout headingId="auth-unavailable-title">
      <div data-auth-status="unavailable">
        <div role="alert" className="flex items-start gap-3">
          <CircleAlert size={22} className="mt-0.5 shrink-0 text-danger" aria-hidden="true" />
          <div className="min-w-0">
            <h1 id="auth-unavailable-title" className="text-xl font-semibold text-ink-strong sm:text-2xl">登录服务暂不可用</h1>
            <p className="mt-2 text-sm leading-6 text-muted">{detailError || '暂时无法确认当前登录状态。'}</p>
          </div>
        </div>
        <p className="mt-5 text-sm leading-6 text-muted">重新检查会核对登录状态，必要时显示飞书登录入口。</p>
        <button type="button" className={`${loginActionClass} mt-3 bg-brand-deep text-white shadow-panel hover:bg-brand-deep-hover`} onClick={onRetry}>
          <RotateCcw size={16} aria-hidden="true" />重新检查
        </button>
        {requestId ? (
          <div className="mt-4 space-y-1 text-xs leading-5 text-muted">
            <p className="break-all">请求 ID：{requestId}</p>
            <p>若仍无法进入，请将请求 ID 提供给管理员。</p>
          </div>
        ) : <p className="mt-4 text-xs leading-5 text-muted">若仍无法进入，请联系管理员。</p>}
      </div>
    </LoginLayout>
  )
}
