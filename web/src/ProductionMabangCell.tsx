import { useEffect, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { HighlightedText } from './SearchHighlight'

export function ProductionMabangCell({ value }: { value: string }) {
  const [feedback, setFeedback] = useState('')
  useEffect(() => {
    if (!feedback) return
    const timer = window.setTimeout(() => setFeedback(''), 1800)
    return () => window.clearTimeout(timer)
  }, [feedback])

  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setFeedback('已复制')
    } catch {
      setFeedback('请手动复制')
    }
  }

  return <span className="group/mabang relative block min-w-0" title={value}>
    <span className="block truncate text-[13px] leading-5 tracking-tight tabular-nums"><HighlightedText text={value} field="mabangOrder" /></span>
    <button type="button" aria-label="复制马帮单号" title="复制马帮单号"
      onPointerDown={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}
      onClick={event => { event.stopPropagation(); void copy() }}
      className={'absolute right-0 top-1/2 inline-flex min-h-6 -translate-y-1/2 items-center gap-1 rounded border border-border bg-surface px-1 text-xs text-brand shadow-sm focus-visible:opacity-100 ' + (feedback ? '' : 'opacity-0 group-hover/mabang:opacity-100')}>
      {feedback === '已复制' ? <Check size={14} /> : <Copy size={14} />}<span role="status">{feedback}</span>
    </button>
  </span>
}
