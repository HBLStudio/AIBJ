import { useState, type ReactNode } from 'react'
import { ArrowRight, CircleAlert, CircleCheck, LoaderCircle, RotateCcw, ShieldCheck } from 'lucide-react'
import loginPhoto from './aibj-login-atelier.webp'

export const loginActionClass = 'group flex min-h-12 w-full items-center justify-center gap-2 rounded-control px-5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand'

const loginBusinessScopes = ['报价', '生产', '工费', '合同']

function AtelierMark({ muted = false }: { muted?: boolean }) {
  return <div className={`flex items-center gap-2.5 ${muted ? 'text-muted' : 'text-white'}`}>
    <img src="/brand/pcm-app-icon.svg" alt="" aria-hidden="true" className={`size-8 shadow-sm ${muted ? '' : 'ring-1 ring-white/25'}`} />
    <span className="text-xs font-medium tracking-[0.14em]">尚达 PCM</span>
  </div>
}

export function LoginLayout({ children, headingId = 'feishu-login-heading' }: { children: ReactNode; headingId?: string }) {
  return (
    <main className="grid min-h-dvh grid-cols-1 bg-brand-canvas p-3 text-ink-strong sm:p-4 md:grid-cols-[1.05fr_.95fr] md:p-5">
      <section aria-label="尚达 PCM 品牌视觉" className="relative isolate flex min-h-[13rem] flex-col justify-between overflow-hidden rounded-panel bg-brand-deep px-5 py-5 text-white sm:min-h-[15rem] sm:px-7 sm:py-6 md:min-h-[calc(100dvh-2.5rem)] md:px-10 md:py-9">
        <img src={loginPhoto} alt="深绿玉石台面上的金色钻石戒指" width={678} height={848} fetchPriority="high" className="absolute inset-0 -z-20 size-full object-cover object-[52%_38%]" />
        <div aria-hidden="true" className="absolute inset-0 -z-10 bg-[linear-gradient(180deg,rgb(23_42_36/0.62)_0%,rgb(23_42_36/0)_30%,rgb(23_42_36/0)_50%,rgb(23_42_36/0.86)_100%)]" />
        <AtelierMark />
        <div className="mt-12 max-w-md">
          <span aria-hidden="true" className="block h-px w-10 bg-brand-accent" />
          <p className="mt-4 font-serif text-xl leading-tight tracking-wide sm:text-2xl md:mt-5 md:text-[2rem]">让珠宝业务协同更清晰。</p>
          <p className="mt-3 text-xs tracking-[0.16em] text-white/85">{loginBusinessScopes.join(' · ')}</p>
        </div>
      </section>

      <section aria-labelledby={headingId} className="flex min-h-[21rem] flex-col justify-between px-3 py-5 sm:px-7 sm:py-7 md:min-h-[calc(100dvh-2.5rem)] md:px-10 md:py-9 xl:px-[clamp(3rem,6vw,7rem)]">
        <div className="hidden md:block"><AtelierMark muted /></div>

        <div className="mx-auto w-full max-w-[25rem] py-5 sm:py-8 md:py-0">{children}</div>

        <footer className="hidden items-center justify-between gap-4 border-t border-border pt-4 text-xs text-subtle sm:flex">
          <span>尚达 PCM · Product &amp; Cost Management</span>
          <span>尚达珠宝内部工作空间</span>
        </footer>
      </section>
    </main>
  )
}

export function LoginChecking() {
  return (
    <LoginLayout headingId="login-checking-title">
      <h1 id="login-checking-title" className="font-serif text-[2rem] leading-tight font-normal tracking-[0.04em] sm:text-[2.45rem]">尚达 PCM</h1>
      <p role="status" className="mt-5 flex items-center gap-2 text-sm text-muted">
        <LoaderCircle size={17} className="text-brand motion-safe:animate-spin" aria-hidden="true" />正在检查登录状态…
      </p>
    </LoginLayout>
  )
}

export function FeishuLogin({ error, signedOut, onRetry }: { error: string | null; signedOut: boolean; onRetry: () => void }) {
  const [starting, setStarting] = useState(false)

  return (
    <LoginLayout>
      <p className="text-[11px] font-semibold tracking-[0.2em] text-gold">PRODUCT &amp; COST MANAGEMENT</p>
      <h1 id="feishu-login-heading" className="mt-3 font-serif text-[2rem] leading-tight font-normal tracking-[0.04em] text-ink-strong sm:text-[2.45rem]">尚达 PCM</h1>
      <p className="mt-2 text-sm leading-6 text-muted">尚达珠宝产品与成本协同平台</p>

      {signedOut && <p role="status" className="mt-8 flex items-center gap-2 rounded-control bg-brand-surface px-3 py-2.5 text-sm text-brand-ink"><CircleCheck size={16} className="shrink-0 text-brand" aria-hidden="true" />已安全退出</p>}
      {error ? (
        <div className="mt-8 space-y-3">
          <p role="alert" className="flex items-start gap-2 rounded-control border border-danger-border bg-danger-surface px-3 py-2.5 text-sm leading-5 text-danger"><CircleAlert size={17} className="shrink-0" aria-hidden="true" />{error}</p>
          <button type="button" className={`${loginActionClass} border border-border-strong bg-surface text-ink hover:border-brand-soft hover:bg-brand-surface`} onClick={onRetry}><RotateCcw size={16} aria-hidden="true" />重新检查</button>
        </div>
      ) : (
        <div className="mt-8">
          <p className="mb-3 flex items-center gap-2 text-xs text-muted"><ShieldCheck size={15} className="text-brand" aria-hidden="true" />使用企业飞书账号登录</p>
          <button type="button" disabled={starting} aria-busy={starting} className={`${loginActionClass} justify-between bg-brand-deep text-white shadow-panel hover:bg-brand-deep-hover disabled:cursor-wait disabled:opacity-85`} onClick={() => {
            setStarting(true)
            window.location.assign('/api/auth/feishu/start')
          }}>
            {starting
              ? <span className="flex items-center gap-2"><LoaderCircle size={17} className="motion-safe:animate-spin" aria-hidden="true" />正在前往飞书…</span>
              : <><span>飞书登录</span><ArrowRight size={17} className="text-brand-accent transition-transform motion-safe:group-hover:translate-x-0.5" aria-hidden="true" /></>}
          </button>
        </div>
      )}

      <p className="mt-4 text-xs leading-5 text-subtle">飞书授权后即可进入工作空间</p>
    </LoginLayout>
  )
}
