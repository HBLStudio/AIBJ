import { useEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { UiButton } from './UiButton'
import { useAutoSaveDetailEdits } from './operationSettings'

type Props = {
  title: string
  changed: boolean
  canApply: boolean
  saving: boolean
  validationError?: string | null
  onCancel: () => void
  onApply: () => void
  children: ReactNode
}

export function QuoteDetailEditorDialog({ title, changed, canApply, saving, validationError = null, onCancel, onApply, children }: Props) {
  const dialogRef = useRef<HTMLElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const current = useRef({ onCancel, saving })
  current.current = { onCancel, saving }
  const autoSave = useAutoSaveDetailEdits()
  useEffect(() => {
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeRef.current?.focus()
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null
      if (target?.closest('[data-reference-picker-dialog], [role="dialog"][aria-label="图片预览"]')) return
      if (event.key === 'Escape') {
        event.preventDefault()
        if (!current.current.saving) current.current.onCancel()
        return
      }
      if (event.key !== 'Tab') return
      const focusable = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])') ?? [])
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (!first || !last) { event.preventDefault(); return }
      if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
        event.preventDefault()
        ;(event.shiftKey ? last : first).focus()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      if (trigger?.isConnected) trigger.focus()
    }
  }, [])
  return createPortal(<div className="ui-overlay fixed inset-0 z-50 flex items-center justify-center p-4" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) onCancel() }}>
    <section ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="quoter-formula-editor-title" aria-describedby="quoter-formula-editor-help" className="ui-dialog flex max-h-[min(820px,calc(100vh-32px))] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-[#dce5e6] bg-white shadow-2xl">
      <header className="flex items-center justify-between border-b border-[#e5ebec] px-5 py-4">
        <h2 id="quoter-formula-editor-title" className="text-base font-semibold text-[#1f3038]">{title}</h2>
        <button ref={closeRef} type="button" aria-label={canApply ? "关闭费用明细编辑" : "关闭费用明细"} title={canApply ? "取消本次修改" : "关闭费用明细"} onClick={onCancel} disabled={saving} className="grid size-8 place-items-center rounded-md text-[#607078] hover:bg-[#f3f6f5]"><X size={17} /></button>
      </header>
      <div className="min-h-0 flex-1 overflow-auto">{children}</div>
      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-[#e5ebec] bg-[#fbfdfc] px-5 py-3">
        {canApply && validationError
          ? <p role="alert" id="quoter-formula-editor-help" className="text-xs font-medium leading-5 text-[#a94a36]">{validationError}</p>
          : <p id="quoter-formula-editor-help" className="text-xs leading-5 text-[#607078]">{canApply ? <>{changed ? '有待应用的修改。' : '修改仅在应用后生效。'}{autoSave ? '应用后按自动保存设置保存，请留意页面保存结果。' : '应用后需在页面点击保存或按 Ctrl+S。'}</> : '当前为只读状态，可查看明细，不能修改。'}</p>}
        <div className="ml-auto flex gap-2">
          <button type="button" onClick={onCancel} disabled={saving} className="h-9 rounded-md border border-[#dce5e6] bg-white px-4 text-sm font-semibold text-[#607078] hover:bg-[#f4f7f6]">{canApply ? '取消' : '关闭'}</button>
          {canApply && <UiButton type="button" disabled={!changed || saving || Boolean(validationError)} onClick={onApply} className="px-4" variant="primary" size="md">应用修改</UiButton>}
        </div>
      </footer>
    </section>
  </div>, document.body)
}
