import { CircleAlert, RotateCcw, ServerCog } from 'lucide-react'
import { UiButton } from './UiButton'

export function AuthUnavailablePage({ error, requestId, onRetry }: { error: string | null; requestId: string | null; onRetry: () => void }) {
  const requestIdSuffix = requestId ? ` 请求 ID：${requestId}` : ''
  const visibleError = error?.endsWith(requestIdSuffix) && requestIdSuffix ? error.slice(0, -requestIdSuffix.length) : error
  const detailError = visibleError === '登录服务暂不可用，请稍后重试。' ? null : visibleError

  return (
    <main className="grid min-h-screen place-items-center bg-surface-muted px-4 py-8 sm:px-6">
      <section
        aria-labelledby="auth-unavailable-title"
        data-auth-status="unavailable"
        className="w-full max-w-[31rem] overflow-hidden rounded-panel border border-border bg-surface shadow-panel"
      >
        <div className="flex items-center gap-2 border-b border-border bg-surface-muted px-5 py-3.5 text-xs font-semibold text-muted sm:px-7">
          <span className="size-2 rounded-full bg-[#c38b2c]" aria-hidden="true" />
          系统状态
        </div>
        <div className="px-5 py-7 sm:px-7 sm:py-8">
          <div className="flex items-start gap-4">
            <div className="grid size-14 shrink-0 place-items-center rounded-[10px] border border-[#efd9a4] bg-[#fff7e7] text-[#9a6a18]">
              <ServerCog size={24} strokeWidth={1.8} aria-hidden="true" />
            </div>
            <div className="min-w-0 pt-0.5">
              <h1 id="auth-unavailable-title" className="text-xl font-semibold tracking-normal text-ink sm:text-[22px]">登录服务暂不可用</h1>
              <p className="mt-2 text-sm leading-6 text-muted">当前无法确认登录状态，请稍后重试。</p>
            </div>
          </div>

          {(detailError || requestId) && (
            <div role="alert" className="mt-6 flex items-start gap-3 rounded-control border border-[#f0d9d2] bg-danger-surface px-4 py-3.5">
              <CircleAlert size={17} className="mt-0.5 shrink-0 text-danger" aria-hidden="true" />
              <div className="min-w-0">
                {detailError && <p className="text-sm leading-5 text-danger">{detailError}</p>}
                {requestId && <p className="mt-1.5 break-all text-xs leading-5 text-[#83594c]">请求 ID：{requestId}</p>}
              </div>
            </div>
          )}

          <div className="mt-7 flex flex-col-reverse gap-3 border-t border-border pt-5 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs leading-5 text-muted">
              {requestId ? '如果多次重试仍无法进入，请将请求 ID 提供给管理员。' : '如果多次重试仍无法进入，请稍后再试或联系管理员。'}
            </p>
            <UiButton variant="primary" size="lg" icon={RotateCcw} className="w-full shrink-0 sm:w-auto sm:min-w-[120px]" onClick={onRetry}>
              重新检查
            </UiButton>
          </div>
        </div>
      </section>
    </main>
  )
}
