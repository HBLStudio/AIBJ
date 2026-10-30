import { useEffect, useRef, useState } from 'react'

export function ProductionViewRenameInput({ name, onSave, onFinish }: {
  name: string
  onSave: (name: string) => Promise<boolean>
  onFinish: (restoreFocus: boolean) => void
}) {
  const [value, setValue] = useState(name)
  const [saving, setSaving] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const pending = useRef(false)
  const cancelled = useRef(false)
  const composing = useRef(false)
  useEffect(() => { input.current?.focus(); input.current?.select() }, [])
  const commit = async (restoreFocus: boolean) => {
    if (pending.current || cancelled.current || composing.current) return
    pending.current = true; setSaving(true)
    try {
      if (await onSave(value)) onFinish(restoreFocus)
    } finally { pending.current = false; setSaving(false) }
  }
  return <input ref={input} aria-label="重命名视图" maxLength={40} value={value} disabled={saving}
    onChange={(event) => setValue(event.target.value)} onBlur={() => void commit(false)}
    onCompositionStart={() => { composing.current = true }} onCompositionEnd={() => { composing.current = false }}
    onKeyDown={(event) => {
      if (event.nativeEvent.isComposing || composing.current || event.keyCode === 229) return
      if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); void commit(true) }
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancelled.current = true; onFinish(true) }
    }}
    style={{ width: Math.min(240, Math.max(112, value.length * 14 + 24)) }}
    className="mx-1 h-7 min-w-0 rounded border border-emerald-600 bg-surface px-1.5 text-sm text-ink-strong outline-none ring-1 ring-emerald-600/30 disabled:opacity-60" />
}
