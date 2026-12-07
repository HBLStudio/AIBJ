import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { Check, Eye, Maximize2, Pencil, Pin, PinOff, X } from 'lucide-react'
import { UiButton } from './UiButton'

type FloatingPosition = { x: number; y: number }
type FloatingSize = { width: number; height: number }
type ResizeDirection = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'

const DEFAULT_SIZE: FloatingSize = { width: 560, height: 520 }
const MIN_SIZE: FloatingSize = { width: 360, height: 280 }
const RESIZE_CURSORS: Record<ResizeDirection, string> = {
  n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize',
  ne: 'nesw-resize', sw: 'nesw-resize', nw: 'nwse-resize', se: 'nwse-resize',
}

function clampSize(size: FloatingSize): FloatingSize {
  if (typeof window === 'undefined') return size
  return {
    width: Math.min(window.innerWidth - 16, Math.max(MIN_SIZE.width, size.width)),
    height: Math.min(window.innerHeight - 96, Math.max(MIN_SIZE.height, size.height)),
  }
}

function clampPosition(position: FloatingPosition, size: FloatingSize): FloatingPosition {
  if (typeof window === 'undefined') return position
  const bounded = clampSize(size)
  return {
    x: Math.max(8, Math.min(position.x, window.innerWidth - bounded.width - 8)),
    y: Math.max(76, Math.min(position.y, window.innerHeight - bounded.height - 8)),
  }
}

function resizeWindow(position: FloatingPosition, size: FloatingSize, direction: ResizeDirection, deltaX: number, deltaY: number) {
  const nextPosition = { ...position }
  let nextSize = { ...size }
  if (direction.includes('e')) nextSize.width = size.width + deltaX
  if (direction.includes('s')) nextSize.height = size.height + deltaY
  if (direction.includes('w')) { nextSize.width = size.width - deltaX; nextPosition.x = position.x + deltaX }
  if (direction.includes('n')) { nextSize.height = size.height - deltaY; nextPosition.y = position.y + deltaY }
  nextSize = clampSize(nextSize)
  if (direction.includes('w')) nextPosition.x = position.x + size.width - nextSize.width
  if (direction.includes('n')) nextPosition.y = position.y + size.height - nextSize.height
  return { position: clampPosition(nextPosition, nextSize), size: nextSize }
}

export function QuoteDescriptionDialog({ title = '产品描述', draft, canEdit, saving, error, hint, initialFloating = false, onDraftChange, onSave, onClose }: { title?: string; draft: string; canEdit: boolean; saving: boolean; error: string | null; hint?: string; initialFloating?: boolean; onDraftChange: (value: string) => void; onSave: () => Promise<void>; onClose: () => void }) {
  const [floating, setFloating] = useState(initialFloating)
  const [pinned, setPinned] = useState(true)
  const [size, setSize] = useState<FloatingSize>(DEFAULT_SIZE)
  const [position, setPosition] = useState<FloatingPosition>(() => typeof window === 'undefined' ? { x: 24, y: 96 } : clampPosition({ x: window.innerWidth - DEFAULT_SIZE.width - 24, y: window.innerHeight - DEFAULT_SIZE.height - 24 }, DEFAULT_SIZE))
  const dialogRef = useRef<HTMLElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const onCloseRef = useRef(onClose)
  const savingRef = useRef(saving)
  const dragRef = useRef<{ startX: number; startY: number; base: FloatingPosition } | null>(null)
  const resizeRef = useRef<{ startX: number; startY: number; position: FloatingPosition; size: FloatingSize; direction: ResizeDirection } | null>(null)
  useEffect(() => { onCloseRef.current = onClose }, [onClose])
  useEffect(() => { savingRef.current = saving }, [saving])
  useEffect(() => {
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    ;(canEdit ? textareaRef.current : closeButtonRef.current)?.focus()
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (!savingRef.current) {
          event.preventDefault()
          onCloseRef.current()
        }
        return
      }
      if (floating || event.key !== 'Tab') return
      const focusable = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])') ?? [])
      if (!focusable.length) {
        event.preventDefault()
        return
      }
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
        event.preventDefault()
        ;(event.shiftKey ? last : first).focus()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      const previousFocus = previousFocusRef.current
      if (previousFocus?.isConnected) {
        const scrollX = window.scrollX
        const scrollY = window.scrollY
        previousFocus.focus({ preventScroll: true })
        window.scrollTo(scrollX, scrollY)
      }
      previousFocusRef.current = null
    }
  }, [canEdit, floating])

  useEffect(() => {
    const handleResize = () => {
      setSize((current) => clampSize(current))
      setPosition((current) => clampPosition(current, size))
    }
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [size])

  const startDrag = (event: ReactPointerEvent<HTMLElement>) => {
    if (!floating || event.button !== 0) return
    event.preventDefault()
    dragRef.current = { startX: event.clientX, startY: event.clientY, base: position }
    const move = (moveEvent: PointerEvent) => {
      const drag = dragRef.current
      if (drag) setPosition(clampPosition({ x: drag.base.x + moveEvent.clientX - drag.startX, y: drag.base.y + moveEvent.clientY - drag.startY }, size))
    }
    const end = () => { dragRef.current = null; window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end) }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
  }

  const startResize = (event: ReactPointerEvent<HTMLElement>, direction: ResizeDirection) => {
    if (!floating || event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    resizeRef.current = { startX: event.clientX, startY: event.clientY, position, size, direction }
    const move = (moveEvent: PointerEvent) => {
      const resize = resizeRef.current
      if (!resize) return
      const next = resizeWindow(resize.position, resize.size, resize.direction, moveEvent.clientX - resize.startX, moveEvent.clientY - resize.startY)
      setPosition(next.position)
      setSize(next.size)
    }
    const end = () => { resizeRef.current = null; window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end) }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
  }

  const dialogContent = <div className={floating ? 'fixed inset-0 pointer-events-none' : 'ui-overlay fixed inset-0 z-50 flex items-center justify-center p-4'} style={floating ? { zIndex: pinned ? 9998 : 50 } : undefined} onMouseDown={(event) => { if (!floating && event.target === event.currentTarget && !saving) onClose() }}>
    <section ref={dialogRef} role="dialog" aria-modal={floating ? 'false' : 'true'} aria-labelledby="quote-description-title" className={`pointer-events-auto box-border flex flex-col overflow-hidden border border-border bg-white shadow-2xl ${floating ? 'fixed rounded-xl' : 'ui-dialog max-h-[min(720px,calc(100vh-32px))] w-full max-w-[760px] rounded-xl'}`} style={floating ? { left: position.x, top: position.y, width: size.width, height: size.height } : undefined}>
      <header onPointerDown={startDrag} className={`flex shrink-0 items-center justify-between border-b border-border-subtle px-5 py-4 ${floating ? 'cursor-move touch-none' : ''}`}>
        <div><h2 id="quote-description-title" className="text-base font-semibold text-ink-strong">{title}</h2>{hint ? <p className="mt-1 text-xs text-subtle">{hint}</p> : null}</div>
        <div className="flex items-center gap-1">
          {!floating && <button type="button" aria-label="切换为悬浮窗" title="切换为悬浮窗" onClick={() => setFloating(true)} className="grid size-8 place-items-center rounded-md text-muted hover:bg-surface-muted hover:text-brand"><Maximize2 size={16} /></button>}
          {floating && <button type="button" aria-label={pinned ? '取消置顶' : '始终置顶'} title={pinned ? '取消置顶' : '始终置顶'} onPointerDown={(event) => event.stopPropagation()} onClick={() => setPinned((current) => !current)} className={`grid size-8 place-items-center rounded-md ${pinned ? 'text-brand hover:bg-brand-surface' : 'text-muted hover:bg-surface-muted'}`}>{pinned ? <Pin size={16} /> : <PinOff size={16} />}</button>}
          <button ref={closeButtonRef} type="button" aria-label={`关闭${title}`} onPointerDown={(event) => event.stopPropagation()} onClick={onClose} disabled={saving} className="grid size-8 place-items-center rounded-md text-muted hover:bg-surface-muted disabled:opacity-50"><X size={17} /></button>
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        <textarea ref={textareaRef} value={draft} onChange={(event) => onDraftChange(event.target.value)} readOnly={!canEdit} className={`min-h-[360px] w-full resize-y rounded-md border border-border px-3 py-2 text-sm leading-6 text-ink outline-none ${canEdit ? 'bg-white focus:border-brand-soft focus:ring-2 focus:ring-brand-surface-hover' : 'cursor-default bg-surface-muted'}`} />
        {error && <p role="alert" className="mt-2 text-xs text-danger">{error}</p>}
      </div>
      <footer className="flex items-center justify-between border-t border-border-subtle bg-surface-muted px-5 py-3">
        <span className="inline-flex items-center gap-1.5 text-xs text-subtle">{canEdit ? <Pencil size={13} /> : <Eye size={13} />} {canEdit ? '可编辑' : '只读'}</span>
        <div className="flex gap-2">{canEdit && <UiButton type="button" onClick={() => void onSave()} disabled={saving} className="gap-2 px-4" variant="primary" size="md">{saving ? <span className="size-4 animate-spin rounded-full border-2 border-white/35 border-t-white" /> : <Check size={15} />}{saving ? '保存中...' : '保存'}</UiButton>}</div>
      </footer>
      {floating && (['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'] as ResizeDirection[]).map((direction) => <button key={direction} type="button" aria-label={`调整${title}窗口大小`} onPointerDown={(event) => startResize(event, direction)} style={{ cursor: RESIZE_CURSORS[direction] }} className={`absolute z-10 bg-transparent ${direction === 'n' ? 'inset-x-3 top-0 h-1' : ''} ${direction === 's' ? 'inset-x-3 bottom-0 h-1' : ''} ${direction === 'e' ? 'inset-y-3 right-0 w-1' : ''} ${direction === 'w' ? 'inset-y-3 left-0 w-1' : ''} ${direction === 'ne' ? 'right-0 top-0 size-3' : ''} ${direction === 'nw' ? 'left-0 top-0 size-3' : ''} ${direction === 'se' ? 'bottom-0 right-0 size-3' : ''} ${direction === 'sw' ? 'bottom-0 left-0 size-3' : ''}`} />)}
    </section>
  </div>

  return floating && typeof document !== 'undefined' ? createPortal(dialogContent, document.body) : dialogContent
}
