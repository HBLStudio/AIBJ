import { useEffect, useId, useRef, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { CheckCircle2, Download, Image, X } from 'lucide-react'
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
  const updating = Boolean(state.installedVersion)
  return createPortal(<div data-production-paste-preview={owner} className="ui-overlay fixed inset-0 z-[125] grid place-items-center p-4"
    onMouseDown={event => event.stopPropagation()} onPaste={event => event.stopPropagation()}
    onClick={event => { event.stopPropagation(); if (event.target === event.currentTarget) state.close() }}>
    <section ref={root} role="dialog" aria-modal="true" aria-labelledby={title} onKeyDown={trap} className="ui-dialog max-h-[85dvh] w-full max-w-[360px] overflow-y-auto rounded-panel border border-border bg-surface text-sm text-text shadow-panel">
      <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
        <h2 id={title} className="flex items-center gap-2 font-semibold text-ink"><Image size={17} aria-hidden="true" />{updating ? '图片助手更新' : '图片助手'}</h2>
        <button ref={dismiss} type="button" aria-label="关闭图片助手" onClick={state.close} className="grid size-8 place-items-center rounded-control text-muted hover:bg-surface-muted"><X size={17} /></button>
      </header>
      <div className="space-y-3 p-4 leading-6">
        {updating ? <p>已检测到旧版图片助手，更新至{WPS_HELPER_VERSION}后即可继续使用。</p>
          : state.authorized ? <p className="flex items-center gap-2 text-brand"><CheckCircle2 size={17} aria-hidden="true" />已连接，可直接粘贴WPS原图。</p>
          : <p>首次安装并确认网站后，日常直接复制、粘贴，无需反复启用。</p>}
        {state.message && <p role="status" className="break-words rounded-control bg-surface-muted px-3 py-2 text-xs leading-5">{state.message}</p>}
        {updating ? <div className="space-y-2 text-xs leading-5">
          <p>先退出旧版助手，再解压新版并运行「安装图片助手.cmd」。无需先卸载；更新保留已有设置，新增选项按安装提示确认。</p>
          <a href={WPS_HELPER_URL} target="_blank" rel="noreferrer" className="block text-brand underline">打开旧版助手管理</a>
        </div> : !state.authorized && <a href={WPS_HELPER_DOWNLOAD} download className="inline-flex items-center gap-1.5 text-brand underline underline-offset-4"><Download size={15} aria-hidden="true" />下载Windows图片助手</a>}
        <details className="text-xs text-muted">
          <summary className="cursor-pointer leading-6">安装说明与管理</summary>
          <div className="mt-2 space-y-2 leading-5">
            <p>解压后双击「安装图片助手.cmd」，确认随电脑启动及信任正式网站。浏览器询问本机网络权限时请选择允许。</p>
            <p>只在你粘贴时读取本次WPS原图，不读取工作簿。可在助手管理中关闭开机启动、撤销信任或退出。</p>
            <a href={WPS_HELPER_URL} target="_blank" rel="noreferrer" className="block text-brand underline">打开助手管理</a>
            <button type="button" disabled={busy} onClick={() => void state.check()} className="mr-4 text-brand underline disabled:opacity-50">检查连接</button>
            {state.authorized && <button type="button" disabled={busy} onClick={() => void state.authorize()} className="mr-4 text-brand underline disabled:opacity-50">重新确认网站</button>}
            {state.authorized && <button type="button" disabled={state.checking} onClick={() => void state.revoke()} className="text-danger underline disabled:opacity-50">撤销本站信任</button>}
            {state.authorizing && <button type="button" onClick={() => void state.revoke()} className="text-danger underline">取消网站确认</button>}
          </div>
        </details>
      </div>
      <footer className="flex justify-end gap-2 border-t border-border px-4 py-3">
        <UiButton variant="secondary" onClick={state.close}>{state.authorized ? '完成' : '稍后处理'}</UiButton>
        {updating && <a href={WPS_HELPER_DOWNLOAD} download className="inline-flex items-center rounded-control bg-brand px-3 py-2 text-sm font-medium text-white">下载更新</a>}
        {!updating && !state.authorized && <UiButton variant="primary" disabled={busy} onClick={() => void (state.needsTrust ? state.authorize() : state.check())}>
          {state.authorizing ? '等待网站确认…' : state.checking ? '正在连接…' : state.needsTrust ? '确认网站' : '检查连接'}
        </UiButton>}
      </footer>
      {updating && <div className="px-4 pb-3 text-right"><button type="button" disabled={busy} onClick={() => void state.check()} className="text-xs text-brand underline disabled:opacity-50">{state.checking ? '正在连接…' : '更新完成，检查连接'}</button></div>}
    </section>
  </div>, document.body)
}
