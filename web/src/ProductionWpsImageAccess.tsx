import { useEffect, useId, useRef, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { CheckCircle2, ChevronDown, Download, ExternalLink, Image, Loader2, MonitorDown, PlugZap, ShieldCheck, X } from 'lucide-react'
import type { WpsOriginalImagesAccess } from './useWpsOriginalImages'
import { WPS_HELPER_DOWNLOAD, WPS_HELPER_URL, WPS_HELPER_VERSION } from './productionWpsOriginalImages'
import { UiButton } from './UiButton'

export function ProductionWpsImageAccess({ state, owner }: { state: WpsOriginalImagesAccess; owner?: string }) {
  if (!state.opened) return null
  return <WpsImageAccessDialog state={state} owner={owner} />
}

function WpsImageAccessDialog({ state, owner }: { state: WpsOriginalImagesAccess; owner?: string }) {
  const title = useId()
  const root = useRef<HTMLElement>(null)
  const dismiss = useRef<HTMLButtonElement>(null)
  const previousFocus = useRef<HTMLElement | null>(null)
  const close = useRef(state.close)
  close.current = state.close
  useEffect(() => {
    const element = root.current
    if (!previousFocus.current || !element?.contains(document.activeElement)) {
      const selected = owner ? [...document.querySelectorAll<HTMLElement>('[data-production-record]')]
        .find(row => row.dataset.productionRecord === owner)?.querySelector<HTMLElement>('[data-production-paste-target="true"]') : null
      previousFocus.current = selected ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null)
    }
    dismiss.current?.focus()
    const key = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close.current() }
    }
    document.addEventListener('keydown', key, true)
    return () => {
      document.removeEventListener('keydown', key, true)
      requestAnimationFrame(() => {
        const previous = previousFocus.current
        if (!element?.isConnected && previous?.isConnected) previous.focus({ preventScroll: true })
      })
    }
  }, [owner])
  const trap = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Tab') return
    const controls = [...(root.current?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], summary') ?? [])].filter(node => node.getClientRects().length > 0)
    if (event.shiftKey && document.activeElement === controls[0]) { event.preventDefault(); controls.at(-1)?.focus() }
    else if (!event.shiftKey && document.activeElement === controls.at(-1)) { event.preventDefault(); controls[0]?.focus() }
  }
  const busy = state.authorizing || state.checking
  const waiting = state.installing && !busy
  const updating = Boolean(state.installedVersion)
  const connected = state.authorized && !updating
  const readFailed = connected && Boolean(state.readError)
  const offerInstall = !connected && !busy && !state.needsTrust
  const status = busy ? state.authorizing ? '请在助手中确认网站' : '正在连接图片助手'
    : readFailed ? '助手已连接，上次图片未读取成功' : connected ? '已连接，可以开始粘贴' : waiting ? '等待安装，完成后自动连接' : updating ? '需要更新图片助手' : state.needsTrust ? '助手已启动，需确认网站' : state.message ? '图片助手未连接' : '连接 WPS 原图粘贴'
  const StatusIcon = busy || waiting ? Loader2 : connected ? CheckCircle2 : PlugZap
  return createPortal(<div data-production-paste-preview={owner} className="ui-overlay fixed inset-0 z-[210] grid place-items-center p-4"
    onMouseDown={event => event.stopPropagation()} onPaste={event => event.stopPropagation()}
    onClick={event => { event.stopPropagation(); if (event.target === event.currentTarget) state.close() }}>
    <section ref={root} role="dialog" aria-modal="true" aria-labelledby={title} onKeyDown={trap} className="ui-dialog flex max-h-[85dvh] w-full max-w-[448px] flex-col overflow-hidden rounded-panel border border-border bg-surface text-sm text-text shadow-panel">
      <header className="flex shrink-0 items-start gap-3 border-b border-border px-5 py-5">
        <span className="grid size-10 shrink-0 place-items-center rounded-card bg-brand-surface text-brand"><Image size={21} aria-hidden="true" /></span>
        <div className="min-w-0 flex-1">
          <h2 id={title} className="text-base font-semibold leading-6 text-ink">{updating ? '图片助手更新' : '图片助手'}</h2>
          <p className="mt-1 text-sm leading-5 text-muted">将 WPS 原图直接粘贴到生产表格</p>
        </div>
        <button ref={dismiss} type="button" aria-label="关闭图片助手" onClick={state.close} className="grid size-8 shrink-0 place-items-center rounded-control text-muted hover:bg-surface-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand"><X size={18} /></button>
      </header>
      <div className="min-h-0 space-y-4 overflow-y-auto p-5 leading-6">
        <div role="status" aria-busy={busy} className={`rounded-card border p-4 ${connected ? 'border-brand/20 bg-brand-surface' : 'border-border bg-surface-muted'}`}>
          <div className="flex items-center gap-2 font-medium text-ink"><StatusIcon size={18} aria-hidden="true" className={`shrink-0 ${busy || waiting ? 'animate-spin' : ''} ${connected ? 'text-brand' : 'text-muted'}`} />{status}</div>
          <p className="mt-2 break-words text-sm leading-6 text-muted">{state.authorizing ? '在新打开的助手页面确认信任本站，完成后会自动连接。'
            : state.checking ? '请稍候，正在检查助手及本站连接。'
            : waiting ? state.message : updating ? `当前版本${state.installedVersion}，请更新至${WPS_HELPER_VERSION}。`
            : readFailed ? '无需重新安装。连接检查只确认助手可用；请根据下方原因处理本次图片，再回原图片格重新粘贴。'
            : connected ? '返回选中的图片格，直接粘贴 WPS 原图即可。'
            : state.message.replace(/^图片助手未连接[。\s]*/, '') || '首次安装并信任本站后，日常直接复制、粘贴即可。'}</p>
        </div>
        {readFailed && <div role="alert" className="rounded-card border border-warning-border bg-warning-surface p-4">
          <p className="font-medium text-ink">上次图片读取失败原因</p>
          <p className="mt-1 break-words text-sm leading-6 text-text">{state.readError}</p>
          <p className="mt-2 text-sm leading-6 text-muted">本次未替换原有图片，也未因读取失败清空已有草稿。</p>
        </div>}
        {offerInstall && <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-border p-4">
          <div className="flex items-center gap-2.5"><MonitorDown size={21} aria-hidden="true" className="shrink-0 text-muted" /><div><p className="font-medium text-ink">Windows 图片助手</p><p className="text-sm text-muted">版本 {WPS_HELPER_VERSION}</p></div></div>
          <a href={WPS_HELPER_DOWNLOAD} download onClick={state.beginInstall} aria-label={updating ? '下载更新' : '安装图片助手'} className="inline-flex min-h-9 items-center gap-1.5 rounded-control bg-brand px-3 py-2 text-sm font-medium text-white hover:bg-brand-hover"><Download size={15} aria-hidden="true" />{updating ? '下载更新' : '安装图片助手'}</a>
        </div>}
        {updating && <div className="space-y-2 text-sm leading-6">
          <p>打开下载的安装文件即可更新。旧版仍在运行时，安装窗口会引导退出。更新后自动开启后台启动，已有网站信任保留。</p>
          <a href={WPS_HELPER_URL} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-brand underline underline-offset-4">打开旧版助手管理<ExternalLink size={14} aria-hidden="true" /></a>
        </div>}
        <details className="group rounded-card border border-border">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 font-medium text-ink [&::-webkit-details-marker]:hidden">{connected || state.needsTrust ? '连接管理' : '安装步骤与管理'}<ChevronDown size={16} aria-hidden="true" className="shrink-0 text-muted transition-transform group-open:rotate-180" /></summary>
          <div className="space-y-4 border-t border-border px-4 py-4 text-sm leading-6">
            {offerInstall && <ol className="space-y-3 text-text">
              {['点击“安装图片助手”，打开浏览器下载的安装文件。', '在安装窗口确认安装；开机后台启动为必备项，正式网站信任可选。', '安装完成后自动连接。浏览器询问本机网络权限时，请选择允许。'].map((step, index) => <li key={step} className="flex items-start gap-2.5"><span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-brand-surface text-xs font-semibold text-brand">{index + 1}</span><span>{step}</span></li>)}
            </ol>}
            <div className="space-y-2">
              <a href={WPS_HELPER_URL} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-brand underline underline-offset-4">打开助手管理<ExternalLink size={14} aria-hidden="true" /></a>
              <p className="text-sm leading-6 text-muted">可管理网站信任，或退出本次运行。</p>
              {connected && <div className="flex flex-wrap gap-x-4 gap-y-2 pt-1">
                <button type="button" disabled={busy} onClick={() => void state.authorize()} className="text-brand underline underline-offset-4 disabled:opacity-50">重新确认网站</button>
                <button type="button" disabled={busy} onClick={() => void state.revoke()} className="text-danger underline underline-offset-4 disabled:opacity-50">撤销本站信任</button>
              </div>}
              {state.authorizing && <button type="button" onClick={() => void state.revoke()} className="text-danger underline underline-offset-4">取消网站确认</button>}
            </div>
          </div>
        </details>
        <p className="flex items-start gap-2 text-[13px] leading-5 text-muted"><ShieldCheck size={16} aria-hidden="true" className="mt-0.5 shrink-0" />仅在粘贴时读取本次 WPS 原图，不读取工作簿。</p>
        {connected && state.message && !state.message.startsWith('已连接。') && <p className="text-sm leading-6 text-muted">{state.message}</p>}
      </div>
      <footer className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-border bg-surface-muted px-5 py-4">
        <UiButton variant={connected ? 'primary' : 'secondary'} onClick={state.close}>{readFailed && owner ? '返回表格' : connected ? '完成' : '稍后处理'}</UiButton>
        {!connected && !waiting && <UiButton variant="primary" disabled={busy} onClick={() => void (!updating && state.needsTrust ? state.authorize() : state.check())}>
          {busy && <Loader2 size={15} aria-hidden="true" className="animate-spin" />}
          {state.authorizing ? '等待网站确认…' : state.checking ? '正在连接…' : updating ? '更新完成，检查连接' : state.needsTrust ? '确认网站' : '检查连接'}
        </UiButton>}
      </footer>
    </section>
  </div>, document.body)
}
