import { useState, type ReactNode } from 'react'
import { ArrowRight, CircleAlert, CircleCheck, Gem, LoaderCircle, RotateCcw, ShieldCheck } from 'lucide-react'
import jewelryArtwork from './aibj-jewelry-art.svg'

export const loginActionClass = 'flex min-h-12 w-full items-center justify-center gap-2 rounded-[3px] px-5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#52627b]'

function AtelierMark({ muted = false }: { muted?: boolean }) {
  return <div className={`flex items-center gap-2.5 ${muted ? 'text-[#667183]' : 'text-white'}`}>
    <Gem size={19} strokeWidth={1.35} aria-hidden="true" />
    <span className="text-xs tracking-[0.12em]">尚达 PCM</span>
  </div>
}

export function LoginLayout({ children, headingId = 'feishu-login-heading' }: { children: ReactNode; headingId?: string }) {
  return (
    <main className="grid min-h-dvh grid-cols-1 bg-[#f6f7f9] p-3 text-[#182339] sm:p-4 md:grid-cols-[1.04fr_.96fr] md:p-6">
      <section aria-label="尚达 PCM 品牌视觉" className="relative isolate flex min-h-[12.5rem] flex-col justify-between overflow-hidden rounded-[3px] bg-[#ebe3d5] px-5 py-5 text-white sm:min-h-[14rem] sm:px-7 sm:py-6 md:min-h-[calc(100dvh-3rem)] md:px-10 md:py-9">
        <img src={jewelryArtwork} alt="以流动金属线条和切面宝石构成的原创珠宝设计图" width={1360} height={1500} className="absolute inset-0 -z-20 size-full object-cover object-[51%_48%]" />
        <div aria-hidden="true" className="absolute inset-0 -z-10 bg-gradient-to-b from-[#171713]/35 via-transparent to-[#171713]/48" />
        <AtelierMark />
        <div className="mt-12">
          <p className="font-serif text-xl leading-tight tracking-wide sm:text-2xl md:text-[1.9rem]">让珠宝业务协同更清晰。</p>
          <p className="mt-3 text-xs tracking-[0.16em] text-white/90">报价 · 生产 · 工费 · 合同</p>
        </div>
      </section>

      <section aria-labelledby={headingId} className="flex min-h-[21rem] flex-col justify-between px-3 py-5 sm:px-7 sm:py-7 md:min-h-[calc(100dvh-3rem)] md:px-10 md:py-9 xl:px-[clamp(3rem,6vw,7rem)]">
        <div className="hidden md:block"><AtelierMark muted /></div>

        <div className="mx-auto w-full max-w-[25rem] py-5 sm:py-8 md:py-0">{children}</div>

        <footer className="hidden items-center justify-between gap-4 text-xs text-[#78818e] sm:flex">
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
      <h1 id="login-checking-title" className="text-xl font-semibold">尚达 PCM</h1>
      <p role="status" className="mt-4 flex items-center gap-2 text-sm text-[#566276]">
        <LoaderCircle size={17} className="motion-safe:animate-spin" aria-hidden="true" />正在检查登录状态…
      </p>
    </LoginLayout>
  )
}

export function FeishuLogin({ error, signedOut, onRetry }: { error: string | null; signedOut: boolean; onRetry: () => void }) {
  const [starting, setStarting] = useState(false)

  return (
    <LoginLayout>
      <h1 id="feishu-login-heading" className="font-serif text-[2rem] leading-tight font-normal tracking-[0.04em] text-[#182339] sm:text-[2.45rem]">尚达 PCM</h1>
      <p className="mt-2 text-[11px] font-medium tracking-[0.14em] text-[#727d8b]">PRODUCT &amp; COST MANAGEMENT</p>
      <p className="mt-1.5 text-sm leading-6 text-[#727d8b]">尚达珠宝产品与成本协同平台</p>

      {signedOut && <p role="status" className="mt-8 flex items-center gap-2 text-sm text-[#467263]"><CircleCheck size={16} className="shrink-0" aria-hidden="true" />已安全退出</p>}
      {error ? (
        <div className="mt-8 space-y-3">
          <p role="alert" className="flex items-start gap-2 border-l-2 border-danger-border bg-white/70 px-3 py-2.5 text-sm leading-5 text-danger"><CircleAlert size={17} className="shrink-0" aria-hidden="true" />{error}</p>
          <button type="button" className={`${loginActionClass} border border-[#d4d8de] text-[#35435b] hover:bg-white`} onClick={onRetry}><RotateCcw size={16} aria-hidden="true" />重新检查</button>
        </div>
      ) : (
        <div className="mt-8">
          <p className="mb-3 flex items-center gap-2 text-xs text-[#717b89]"><ShieldCheck size={15} aria-hidden="true" />使用企业飞书账号登录</p>
          <button type="button" disabled={starting} aria-busy={starting} className={`${loginActionClass} justify-start bg-[#292a2d] text-white hover:bg-[#1d1e20] disabled:cursor-wait disabled:opacity-80`} onClick={() => {
            setStarting(true)
            window.location.assign('/api/auth/feishu/start')
          }}>
            {starting ? <><LoaderCircle size={17} className="motion-safe:animate-spin" aria-hidden="true" />正在前往飞书…</> : <><ArrowRight size={17} aria-hidden="true" /><span>飞书登录</span><ArrowRight size={17} className="ml-auto" aria-hidden="true" /></>}
          </button>
        </div>
      )}

      <p className="mt-4 flex items-center gap-2 text-xs leading-5 text-[#7b8592]"><ShieldCheck size={14} aria-hidden="true" />飞书授权后即可进入工作空间</p>
    </LoginLayout>
  )
}
