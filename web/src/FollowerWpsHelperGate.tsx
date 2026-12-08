import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Download, Image, Loader2 } from 'lucide-react'
import { signOut } from './authSignOut'
import { checkWpsImageHelper, WPS_HELPER_DOWNLOAD, WPS_HELPER_VERSION, WpsHelperUpdateRequiredError } from './productionWpsOriginalImages'
import { UiButton, uiButtonClass } from './UiButton'
import { forceRefreshApp } from './appRelease'
import { VersionUpdateBanner } from './VersionUpdateBanner'

type CheckResult = { status: 'checking' | 'ready' } | { status: 'unavailable' } | { status: 'update'; version: string }

export function FollowerWpsHelperGate({ children }: { children: ReactNode }) {
  const [result, setResult] = useState<CheckResult>({ status: 'checking' })
  const [attempt, setAttempt] = useState<{ waitForInstaller: boolean; deadline?: number }>({ waitForInstaller: false })
  const [waiting, setWaiting] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const [signOutFailed, setSignOutFailed] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)

  useEffect(() => { heading.current?.focus() }, [])

  useEffect(() => {
    const controller = new AbortController()
    const deadline = attempt.deadline ?? Date.now() + 5 * 60_000
    let timer: ReturnType<typeof setTimeout> | undefined
    async function check() {
      try {
        await checkWpsImageHelper(AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]))
        if (!controller.signal.aborted) setResult({ status: 'ready' })
      } catch (error) {
        if (controller.signal.aborted) return
        if (attempt.waitForInstaller && Date.now() < deadline) {
          timer = setTimeout(() => void check(), 2000)
          return
        }
        setResult(error instanceof WpsHelperUpdateRequiredError
          ? { status: 'update', version: error.installedVersion }
          : { status: 'unavailable' })
        setWaiting(false)
        timer = setTimeout(() => void check(), 5000)
      }
    }
    void check()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [attempt])

  useEffect(() => {
    function recheckAfterReturning() {
      if (document.visibilityState !== 'visible' || result.status === 'ready' || result.status === 'checking') return
      setAttempt({ waitForInstaller: true, deadline: Date.now() + 30_000 })
    }
    window.addEventListener('focus', recheckAfterReturning)
    window.addEventListener('pageshow', recheckAfterReturning)
    document.addEventListener('visibilitychange', recheckAfterReturning)
    return () => {
      window.removeEventListener('focus', recheckAfterReturning)
      window.removeEventListener('pageshow', recheckAfterReturning)
      document.removeEventListener('visibilitychange', recheckAfterReturning)
    }
  }, [result.status])

  async function logout() {
    setSigningOut(true)
    setSignOutFailed(false)
    try { await signOut() }
    catch { setSignOutFailed(true); setSigningOut(false) }
  }

  if (result.status === 'ready' && !signingOut) return children

  const checking = result.status === 'checking'
  const updating = result.status === 'update'
  const canDownload = result.status === 'update' || result.status === 'unavailable'
  return <>
    <VersionUpdateBanner floating />
    <main className="grid min-h-dvh place-items-center bg-canvas p-4">
    <section role="dialog" aria-modal="true" aria-labelledby="follower-helper-title"
      className="flex max-h-[90dvh] w-full max-w-[448px] flex-col overflow-hidden rounded-panel border border-border bg-surface text-sm text-text shadow-panel">
      <header className="flex shrink-0 items-start gap-3 border-b border-border p-5">
        <span className="grid size-10 shrink-0 place-items-center rounded-card bg-brand-surface text-brand"><Image size={21} aria-hidden="true" /></span>
        <div>
          <h1 id="follower-helper-title" ref={heading} tabIndex={-1} className="text-base font-semibold text-ink">{updating ? '更新图片助手后进入系统' : '安装图片助手后进入系统'}</h1>
          <p className="mt-1 leading-5 text-muted">安装图片助手后，才能进入系统。</p>
        </div>
      </header>
      <div className="min-h-0 space-y-4 overflow-y-auto p-5 leading-6">
        <div role="status" className="rounded-card border border-border bg-surface-muted p-4">
          {checking || waiting ? <p className="flex items-center gap-2"><Loader2 size={17} aria-hidden="true" className="shrink-0 animate-spin" />{checking ? '正在检查本机图片助手…' : '正在等待安装完成，安装好后会自动进入系统。'}</p>
            : updating ? <p>当前版本 {result.version}，需要更新到 {WPS_HELPER_VERSION}。</p>
            : <p>图片助手没有运行。下载后双击安装文件，安装好会自动进入系统。</p>}
        </div>
        {canDownload && <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-border p-4">
            <div><p className="font-medium text-ink">Windows 图片助手</p><p className="text-muted">版本 {WPS_HELPER_VERSION}</p></div>
            <a href={WPS_HELPER_DOWNLOAD} download className={uiButtonClass('primary')} onClick={() => {
              setWaiting(true)
              setAttempt({ waitForInstaller: true, deadline: Date.now() + 5 * 60_000 })
            }}><Download size={16} aria-hidden="true" />{updating ? '下载更新' : '下载并安装'}</a>
          </div>
          <p className="text-muted">下载后双击打开，无需其他操作。第一次安装时，浏览器询问本机网络权限请选择允许。</p>
        </div>}
        {signOutFailed && <p role="alert" className="text-danger">退出登录失败，请重试。</p>}
      </div>
      <footer className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-border bg-surface-muted px-5 py-4">
        <UiButton variant="secondary" disabled={signingOut} onClick={() => void logout()}>退出登录</UiButton>
        <UiButton variant="secondary" disabled={signingOut} onClick={() => forceRefreshApp()}>刷新最新版本</UiButton>
        <UiButton variant="primary" disabled={checking || signingOut} onClick={() => {
          setWaiting(false)
          setResult({ status: 'checking' })
          setAttempt({ waitForInstaller: false })
        }}>重新检查</UiButton>
      </footer>
    </section>
    </main>
  </>
}
