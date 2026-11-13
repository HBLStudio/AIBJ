import { useState } from 'react'

export function CopyRequestErrorButton({ text }: { text: string }) {
  const [status, setStatus] = useState<'copied' | 'failed' | null>(null)
  return <span className="ml-2 inline-flex max-w-full items-center gap-2 align-baseline">
    <button type="button" className="shrink-0 underline underline-offset-2" onClick={async () => {
      try { await navigator.clipboard.writeText(text); setStatus('copied') }
      catch { setStatus('failed') }
    }}>复制报错</button>
    {status && <span role="status">{status === 'copied' ? '已复制' : '复制失败，请选中报错文字复制'}</span>}
  </span>
}
