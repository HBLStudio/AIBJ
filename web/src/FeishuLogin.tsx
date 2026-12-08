import { useState, type ReactNode } from 'react'
import { CircleAlert, CircleCheck, LoaderCircle, RotateCcw, ShieldCheck } from 'lucide-react'
import loginPhoto from './aibj-login-workshop.webp'

export const loginActionClass = 'flex min-h-11 w-full items-center justify-center gap-2 rounded-md px-5 text-[15px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand'

// Drawn as a background so the photo stays the only <img> on the page.
function BrandMark({ className = 'size-8' }: { className?: string }) {
  return <span aria-hidden="true" className={`inline-block shrink-0 rounded-[8px] bg-[url(/brand/pcm-app-icon.svg)] bg-cover ${className}`} />
}

export function LoginLayout({ children, headingId = 'feishu-login-heading' }: { children: ReactNode; headingId?: string }) {
  return (
    <main className="grid min-h-dvh grid-cols-1 grid-rows-[auto_1fr] bg-canvas text-ink-strong lg:grid-cols-[minmax(0,1fr)_clamp(400px,31vw,520px)] lg:grid-rows-1">
      <section aria-label="尚达 PCM 品牌视觉" className="relative isolate flex h-[168px] items-center justify-center overflow-hidden bg-[#2a302e] px-6 text-center text-white sm:h-[240px] lg:h-auto lg:min-h-dvh">
        <img src={loginPhoto} alt="明亮整洁的珠宝生产车间与工作台" width={1536} height={1024} fetchPriority="high" className="absolute inset-0 -z-20 size-full object-cover" />
        <div aria-hidden="true" className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_center,rgb(18_24_22/0.55),rgb(18_24_22/0.35)_70%)]" />
        <div className="[text-shadow:0_4px_24px_rgb(0_0_0/0.35)]">
          <p className="text-[22px] leading-tight font-extrabold tracking-[0.12em] whitespace-nowrap sm:text-[40px] sm:tracking-[0.18em] lg:text-[clamp(44px,4.2vw,68px)]">精工智造&nbsp;&nbsp;协同高效</p>
          <p className="mt-2.5 text-xs font-semibold tracking-[0.2em] text-white/90 sm:mt-5 sm:text-lg sm:tracking-[0.32em] lg:text-[clamp(20px,1.8vw,30px)]">尚达珠宝产品与成本协同平台</p>
        </div>
      </section>

      <section aria-labelledby={headingId} className="flex min-w-0 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-3 border-b border-border bg-surface px-5 sm:h-[70px] sm:px-7">
          <BrandMark />
          <span className="text-lg font-bold tracking-tight whitespace-nowrap text-brand sm:text-xl">尚达 PCM</span>
          <span aria-hidden="true" className="hidden h-5 w-px bg-border-strong sm:block" />
          <span className="hidden truncate text-[15px] text-muted sm:block">产品与成本协同平台</span>
        </header>

        <div className="flex-1 px-3 pt-4 pb-6 sm:px-[clamp(20px,3.5vw,60px)] sm:pt-[clamp(40px,11vh,120px)]">
          <div className="mx-auto w-full max-w-[400px] rounded-md bg-surface p-5 shadow-card sm:p-[30px]">{children}</div>
        </div>

        <footer className="px-5 pb-5 text-center text-xs text-subtle">Copyright © 2026 尚达珠宝 版权所有 · 仅限企业飞书账号访问</footer>
      </section>
    </main>
  )
}

function CardTitle({ id }: { id: string }) {
  return <h1 id={id} className="inline-block border-b-2 border-brand pb-1.5 text-lg font-bold text-ink-strong">用户登录<span className="sr-only">：尚达 PCM</span></h1>
}

export function LoginChecking() {
  return (
    <LoginLayout headingId="login-checking-title">
      <CardTitle id="login-checking-title" />
      <p role="status" className="mt-6 flex items-center gap-2 text-sm text-muted">
        <LoaderCircle size={17} className="text-brand motion-safe:animate-spin" aria-hidden="true" />正在检查登录状态…
      </p>
    </LoginLayout>
  )
}

export function FeishuLogin({ error, signedOut, onRetry }: { error: string | null; signedOut: boolean; onRetry: () => void }) {
  const [starting, setStarting] = useState(false)

  return (
    <LoginLayout>
      <CardTitle id="feishu-login-heading" />
      <p className="mt-4 text-[13px] leading-6 text-muted">尚达珠宝内部系统，请使用企业飞书账号登录。</p>

      {signedOut && <p role="status" className="mt-4 flex items-center gap-2 rounded-md bg-brand-surface px-3 py-2.5 text-sm text-brand-ink"><CircleCheck size={16} className="shrink-0 text-brand" aria-hidden="true" />已安全退出</p>}
      {error ? (
        <div className="mt-5 space-y-3">
          <p role="alert" className="flex items-start gap-2 rounded-md border border-danger-border bg-danger-surface px-3 py-2.5 text-sm leading-5 text-danger"><CircleAlert size={17} className="shrink-0" aria-hidden="true" />{error}</p>
          <button type="button" className={`${loginActionClass} border border-border-strong bg-surface text-ink hover:bg-surface-muted`} onClick={onRetry}><RotateCcw size={16} aria-hidden="true" />重新检查</button>
        </div>
      ) : (
        <button type="button" disabled={starting} aria-busy={starting} className={`${loginActionClass} mt-6 bg-brand tracking-[0.2em] text-white hover:bg-brand-hover disabled:cursor-wait disabled:opacity-85`} onClick={() => {
          setStarting(true)
          window.location.assign('/api/auth/feishu/start')
        }}>
          {starting ? <><LoaderCircle size={17} className="motion-safe:animate-spin" aria-hidden="true" /><span className="tracking-normal">正在前往飞书…</span></> : '飞书登录'}
        </button>
      )}

      <p className="mt-4 flex items-start gap-2 text-xs leading-5 text-muted"><ShieldCheck size={15} className="mt-0.5 shrink-0 text-brand" aria-hidden="true" />飞书授权后即可进入工作空间</p>
    </LoginLayout>
  )
}
