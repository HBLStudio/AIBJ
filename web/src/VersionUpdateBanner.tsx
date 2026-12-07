import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import {
  fetchLiveAssetSignature,
  readDocumentAssetSignature,
  shouldPromptReload,
  VERSION_CHECK_INTERVAL_MS,
} from './appRelease'

export function VersionUpdateBanner() {
  const [available, setAvailable] = useState(false)

  useEffect(() => {
    const boot = readDocumentAssetSignature(document)
    if (!boot) return
    const controller = new AbortController()

    const check = async () => {
      if (document.visibilityState === 'hidden') return
      try {
        const live = await fetchLiveAssetSignature(controller.signal)
        if (!controller.signal.aborted && shouldPromptReload(boot, live)) setAvailable(true)
      } catch {
        if (controller.signal.aborted) return
      }
    }

    void check()
    const timer = window.setInterval(() => { void check() }, VERSION_CHECK_INTERVAL_MS)
    const onVisible = () => { if (document.visibilityState === 'visible') void check() }
    window.addEventListener('focus', onVisible)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      controller.abort()
      window.clearInterval(timer)
      window.removeEventListener('focus', onVisible)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])

  if (!available) return null

  return (
    <div
      role="status"
      data-version-update-banner
      className="mb-2 flex shrink-0 items-center justify-between gap-3 rounded-md border border-warning-border bg-warning-surface px-3 py-2 text-sm text-[#8a5b13]"
    >
      <span>系统已更新，刷新浏览器即可使用新版本。</span>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-[#163128] px-3 text-xs font-semibold text-white hover:bg-[#214d3d]"
      >
        <RefreshCw size={13} aria-hidden="true" />
        立即刷新
      </button>
    </div>
  )
}
