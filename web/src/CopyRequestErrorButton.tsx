import { useState } from 'react'
import { Copy } from 'lucide-react'

export function CopyRequestErrorButton({ text, variant = 'inline' }: { text: string; variant?: 'inline' | 'button' }) {
  const [status, setStatus] = useState<'copied' | 'failed' | null>(null)
  const button = variant === 'button'
  return <span className={button ? 'inline-flex max-w-full flex-wrap items-center gap-2' : 'ml-2 inline-flex max-w-full items-center gap-2 align-baseline'}>
    <button type="button" className={button ? 'inline-flex min-h-8 shrink-0 items-center justify-center gap-1.5 rounded-md border border-border bg-surface px-3 text-xs text-text hover:bg-surface-muted' : 'shrink-0 underline underline-offset-2'} onClick={async () => {
      try { await navigator.clipboard.writeText(text); setStatus('copied') }
      catch { setStatus('failed') }
    }}>{button && <Copy size={14} aria-hidden="true" />}复制报错</button>
    {status && <span role="status" className={button ? 'text-xs leading-5 text-text' : undefined}>{status === 'copied' ? '已复制' : '复制失败，请选中报错文字复制'}</span>}
  </span>
}
