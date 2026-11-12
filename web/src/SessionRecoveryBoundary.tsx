import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ShieldAlert } from 'lucide-react'
import { sessionRecovery } from './sessionRecovery'
import { checkRecoveredSession } from './sessionRecoveryCheck'
import { useOperationNotify } from './OperationCenter'
import { uiButtonClass } from './UiButton'

export function SessionRecoveryBoundary({ children }: { children: ReactNode }) {
  const expired = useSyncExternalStore(sessionRecovery.subscribe, sessionRecovery.getSnapshot)
  return <>
    <div className="contents" inert={Boolean(expired)}>{children}</div>
    {expired && <SessionRecoveryDialog expired={expired} />}
  </>
}

function SessionRecoveryDialog({ expired }: { expired: NonNullable<ReturnType<typeof sessionRecovery.getSnapshot>> }) {
  const [error, setError] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)
  const busy = useRef(false)
  const mounted = useRef(false)
  const popup = useRef<Window | null>(null)
  const poll = useRef<ReturnType<typeof setInterval> | undefined>(undefined)
  const dialog = useRef<HTMLElement>(null)
  const loginButton = useRef<HTMLButtonElement>(null)
  const notify = useOperationNotify()
  useEffect(() => {
    mounted.current = true
    const originalFocus = document.activeElement
    loginButton.current?.focus()
    const preventLeave = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', preventLeave)
    return () => {
      mounted.current = false
      clearInterval(poll.current)
      window.removeEventListener('beforeunload', preventLeave)
      if (originalFocus instanceof HTMLElement && originalFocus.isConnected) originalFocus.focus()
    }
  }, [])

  const check = async () => {
    if (busy.current) return
    busy.current = true
    setChecking(true)
    try {
      const user = await checkRecoveredSession(expired.user)
      if (!mounted.current || sessionRecovery.getSnapshot() !== expired) return
      if (sessionRecovery.resume(user)) {
        popup.current?.close()
        notify('success', '登录已恢复', '未保存内容已保留，请重新点击保存或办理。')
      }
    } catch (reason) {
      if (mounted.current) setError(reason instanceof Error ? reason.message : '登录检查失败，请重试。')
    } finally {
      busy.current = false
      if (mounted.current) setChecking(false)
    }
  }
  const checkRef = useRef(check)
  checkRef.current = check

  const login = () => {
    clearInterval(poll.current)
    popup.current = window.open('/api/auth/feishu/start?recover=1', 'aibj-session-recovery', 'popup,width=540,height=720')
    if (!popup.current) {
      setError('登录窗口被浏览器拦截，请允许本站弹出窗口后重试；也可在其他标签页登录，再回到这里重新检查。')
      return
    }
    setError(null)
    poll.current = setInterval(() => {
      void checkRef.current()
      if (popup.current?.closed) clearInterval(poll.current)
    }, 1500)
  }

  return createPortal(<div className="ui-overlay fixed inset-0 z-[1000] grid place-items-center p-4">
    <section ref={dialog} role="dialog" aria-modal="true" aria-labelledby="session-recovery-title" aria-describedby="session-recovery-description"
      className="ui-dialog max-h-[90dvh] w-full max-w-md overflow-auto rounded-panel border border-border bg-surface p-5 shadow-panel"
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key !== 'Tab') return
        const buttons = [...(dialog.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])]
        const target = event.shiftKey ? buttons.at(-1) : buttons[0]
        if (document.activeElement === (event.shiftKey ? buttons[0] : buttons.at(-1))) { event.preventDefault(); target?.focus() }
      }}>
      <h2 id="session-recovery-title" className="flex items-center gap-2 text-lg font-semibold text-ink-strong"><ShieldAlert size={22} className="text-warning" />登录已失效</h2>
      <p id="session-recovery-description" className="mt-3 text-sm leading-6 text-ink">未保存内容仍保留在当前页面。请使用“{expired.user.name}”重新登录，恢复后再点击保存或办理。</p>
      <p className="mt-2 text-sm leading-6 text-muted">重新登录会打开独立窗口。请保留当前页面，避免刷新或关闭。</p>
      {expired.requestId && <p className="mt-3 break-all text-xs text-muted">请求 ID：{expired.requestId}</p>}
      {error && <p role="alert" className="mt-3 rounded-control bg-danger-surface p-3 text-sm leading-6 text-danger">{error}</p>}
      <div className="mt-5 flex flex-wrap gap-3">
        <button ref={loginButton} type="button" className={uiButtonClass('primary')} onClick={login}>重新登录</button>
        <button type="button" className={uiButtonClass('secondary')} disabled={checking} onClick={() => { void check() }}>{checking ? '正在核对登录…' : '我已登录，重新检查'}</button>
      </div>
    </section>
  </div>, document.body)
}

export function SessionRecoveryComplete() {
  return <main className="grid min-h-screen place-items-center bg-canvas p-5">
    <section className="w-full max-w-md rounded-panel border border-border bg-surface p-6 text-center">
      <h1 className="text-xl font-semibold text-ink-strong">登录已完成</h1>
      <p className="mt-3 text-sm leading-6 text-muted">请返回原页面，核对登录后继续保存。</p>
      <button type="button" className={uiButtonClass('primary', 'mt-5')} onClick={() => window.close()}>关闭此窗口</button>
    </section>
  </main>
}
