import { GitFork, History } from 'lucide-react'

export function DocumentHistoryViewSwitch({ relationships, onChange }: { relationships: boolean; onChange: (value: boolean) => void }) {
  return <div className="flex shrink-0 gap-1 border-b border-border bg-surface px-3 py-2 sm:px-5" role="group" aria-label="查看内容">
    <button type="button" aria-pressed={!relationships} onClick={() => onChange(false)} className="inline-flex min-h-9 items-center gap-1.5 rounded-control px-3 text-sm text-muted hover:bg-surface-muted aria-pressed:bg-brand-surface aria-pressed:font-semibold aria-pressed:text-brand-ink"><History size={15} aria-hidden="true" />历史记录</button>
    <button type="button" aria-pressed={relationships} onClick={() => onChange(true)} className="inline-flex min-h-9 items-center gap-1.5 rounded-control px-3 text-sm text-muted hover:bg-surface-muted aria-pressed:bg-brand-surface aria-pressed:font-semibold aria-pressed:text-brand-ink"><GitFork size={15} aria-hidden="true" />单据关系</button>
  </div>
}
