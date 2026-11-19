import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import { createPortal } from 'react-dom'
import { CircleHelp } from 'lucide-react'
import { popupMenuPosition } from './popupMenuPosition'

export const WorkspaceFilterPopoverOwner = createContext<string | null>(null)

export function isWorkspaceFilterPopoverTarget(target: EventTarget | null, owner: string) {
  return target instanceof Element
    && target.closest('[data-workspace-filter-popover-owner]')?.getAttribute('data-workspace-filter-popover-owner') === owner
}

export function WorkspaceFilterPopover({
  anchorRef,
  label,
  role = 'listbox',
  width,
  maxHeight,
  placement = 'auto',
  kind,
  className = '',
  onClose,
  children,
}: {
  anchorRef: RefObject<HTMLElement | null>
  label: string
  role?: 'dialog' | 'listbox'
  width: number
  maxHeight: number
  placement?: 'auto' | 'below'
  kind?: 'filter' | 'sort' | 'summary'
  className?: string
  onClose?: () => void
  children: ReactNode
}) {
  const owner = useContext(WorkspaceFilterPopoverOwner)
  const menuRef = useRef<HTMLDivElement>(null)
  const [style, setStyle] = useState<CSSProperties>()
  const positioned = style !== undefined

  useLayoutEffect(() => {
    if (role !== 'listbox' || !positioned) return
    const selected = menuRef.current?.querySelector<HTMLInputElement>('input')
      ?? menuRef.current?.querySelector<HTMLButtonElement>('[role="option"][aria-selected="true"]')
      ?? menuRef.current?.querySelector<HTMLButtonElement>('[role="option"]:not(:disabled)')
    selected?.focus({ preventScroll: true })
  }, [positioned, role])

  useLayoutEffect(() => {
    const update = () => {
      const rect = anchorRef.current?.getBoundingClientRect()
      if (!rect) return
      const actualWidth = Math.min(width, window.innerWidth - 24)
      const position = popupMenuPosition(rect, { width: window.innerWidth, height: window.innerHeight }, {
        menuWidth: actualWidth, preferredHeight: maxHeight, margin: 12, gap: role === 'dialog' ? 6 : 4,
      })
      const top = rect.bottom + 6
      setStyle({
        left: position.left,
        width: actualWidth,
        ...(placement === 'below'
          ? { top, maxHeight: Math.max(0, Math.min(maxHeight, window.innerHeight - top - 12)) }
          : {
              maxHeight: position.maxHeight,
              ...(position.placement === 'below' ? { top: position.top } : { bottom: position.bottom }),
            }),
      })
    }
    const scroll = (event: Event) => {
      if (menuRef.current?.contains(event.target as Node)) return
      update()
    }
    update()
    const observer = new ResizeObserver(update)
    if (anchorRef.current) observer.observe(anchorRef.current)
    window.addEventListener('resize', update)
    window.addEventListener('scroll', scroll, true)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', scroll, true)
    }
  }, [anchorRef, maxHeight, placement, role, width])

  useEffect(() => {
    if (!onClose) return
    const outside = (event: PointerEvent) => {
      const target = event.target as Node
      if (!anchorRef.current?.contains(target) && !menuRef.current?.contains(target)) onClose()
    }
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229) return
      event.preventDefault()
      event.stopImmediatePropagation()
      onClose()
      anchorRef.current?.focus({ preventScroll: true })
    }
    const scroll = (event: Event) => {
      if (!menuRef.current?.contains(event.target as Node)) onClose()
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', escape, true)
    window.addEventListener('scroll', scroll, true)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('keydown', escape, true)
      window.removeEventListener('scroll', scroll, true)
    }
  }, [anchorRef, onClose])

  const navigate = (event: KeyboardEvent<HTMLDivElement>) => {
    if (role !== 'listbox' || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
    const options = [...(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]:not(:disabled)') ?? [])]
    if (!options.length) return
    const input = event.target instanceof HTMLInputElement
    if (event.key === 'Enter' && input) {
      event.preventDefault()
      options[0]!.click()
      return
    }
    if (!['ArrowDown', 'ArrowUp', ...(!input ? ['Home', 'End'] : [])].includes(event.key)) return
    event.preventDefault()
    const current = options.indexOf(document.activeElement as HTMLButtonElement)
    const index = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1
      : event.key === 'ArrowDown' ? (current + 1) % options.length : (current < 0 ? options.length - 1 : (current - 1 + options.length) % options.length)
    options[index]?.focus({ preventScroll: true })
    options[index]?.scrollIntoView({ block: 'nearest' })
  }

  return createPortal(
    <div ref={menuRef} role={role} aria-label={label}
      data-workspace-filter-popover-owner={owner ?? undefined}
      data-workspace-filter-sort-panel={kind === 'filter' ? '' : undefined}
      data-workspace-filter-panel={kind === 'filter' ? '' : undefined}
      data-workspace-sort-panel={kind === 'sort' ? '' : undefined}
      style={{ ...style, visibility: style ? undefined : 'hidden' }}
      onPointerDown={(event) => event.stopPropagation()} onKeyDown={navigate}
      className={`fixed ${role === 'dialog' ? 'z-[70]' : 'z-[100]'} flex min-h-0 flex-col overflow-hidden rounded-lg border border-[#d4e0df] bg-white text-left text-[#2a3c45] shadow-xl shadow-[#17352b]/15 outline-none ${className}`}>
      {children}
    </div>,
    document.body,
  )
}

export function WorkspaceFilterPanel({ mode, anchorRef, width, onClear, children }: {
  mode: 'filter' | 'sort'
  anchorRef: RefObject<HTMLElement | null>
  width: number
  onClear?: () => void
  children: ReactNode
}) {
  const label = mode === 'filter' ? '设置筛选条件' : '设置排序条件'
  return <WorkspaceFilterPopover anchorRef={anchorRef} label={label} role="dialog" width={width} maxHeight={mode === 'filter' ? 402 : 342} placement="below" kind={mode}>
    <header className="flex shrink-0 items-center justify-between gap-3 border-b border-[#edf1f2] px-3 py-2.5">
      <h2 className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#2a3c45]">{label} <CircleHelp size={14} className="text-[#8a989d]" aria-label={mode === 'filter' ? '筛选条件会应用到当前视图' : '越靠前的排序条件优先级越高'} /></h2>
      {onClear && <button type="button" onClick={onClear} className="rounded px-1.5 py-1 text-xs text-[#a94a36] hover:bg-[#fff7f5]">清除</button>}
    </header>
    <div data-workspace-filter-panel-scroll className="min-h-0 overflow-y-auto overscroll-contain px-3 py-2.5">{children}</div>
  </WorkspaceFilterPopover>
}
