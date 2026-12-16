import { MouseEvent, PointerEvent, useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, Download, RotateCcw, X, ZoomIn, ZoomOut } from 'lucide-react'

export type ImageViewerItem = {
  url: string
  name?: string
}

type ImageViewerProps = {
  images: ImageViewerItem[]
  index: number
  onClose: () => void
  onIndexChange?: (index: number) => void
  zIndex?: number
}

const MIN_ZOOM = 0.05
const ZOOM_STEP = 1.2

export function ImageViewer({ images, index, onClose, onIndexChange, zIndex }: ImageViewerProps) {
  const image = images[index]
  const imageUrl = image?.url
  const [zoom, setZoom] = useState(1)
  const [zoomInput, setZoomInput] = useState('100')
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const [dragging, setDragging] = useState(false)
  const viewportRef = useRef<HTMLDivElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const zoomRef = useRef(1)
  const offsetRef = useRef({ x: 0, y: 0 })
  const dragRef = useRef<{ pointerId: number; startX: number; startY: number; offsetX: number; offsetY: number } | null>(null)

  const resetView = useCallback(() => {
    zoomRef.current = 1
    offsetRef.current = { x: 0, y: 0 }
    setZoom(1)
    setZoomInput('100')
    setOffset({ x: 0, y: 0 })
  }, [])

  useEffect(() => {
    resetView()
  }, [index, imageUrl, resetView])

  const applyZoom = useCallback((nextZoom: number, pointerX = 0, pointerY = 0) => {
    const currentZoom = zoomRef.current
    const clamped = Math.max(MIN_ZOOM, nextZoom)
    const ratio = clamped / currentZoom
    const currentOffset = offsetRef.current
    const nextOffset = {
      x: currentOffset.x + (pointerX - currentOffset.x) * (1 - ratio),
      y: currentOffset.y + (pointerY - currentOffset.y) * (1 - ratio),
    }
    zoomRef.current = clamped
    offsetRef.current = nextOffset
    setZoom(clamped)
    setZoomInput(String(Math.round(clamped * 100)))
    setOffset(nextOffset)
  }, [])

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeButtonRef.current?.focus()
    return () => {
      if (previousFocus?.isConnected) previousFocus.focus()
    }
  }, [])

  useEffect(() => {
    if (!imageUrl) return
    const html = document.documentElement
    const body = document.body
    const previousHtmlOverflow = html.style.overflow
    const previousBodyOverflow = body.style.overflow
    const previousHtmlOverscroll = html.style.overscrollBehavior
    const previousBodyOverscroll = body.style.overscrollBehavior
    html.style.overflow = 'hidden'
    body.style.overflow = 'hidden'
    html.style.overscrollBehavior = 'none'
    body.style.overscrollBehavior = 'none'

    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      event.stopPropagation()
      if (event.deltaY === 0) return
      const viewport = viewportRef.current
      if (!viewport) return
      const rect = viewport.getBoundingClientRect()
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) return
      const pointerX = event.clientX - rect.left - rect.width / 2
      const pointerY = event.clientY - rect.top - rect.height / 2
      applyZoom(zoomRef.current * (event.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP), pointerX, pointerY)
    }
    // React onWheel is passive, so preventDefault cannot stop the page behind the overlay.
    window.addEventListener('wheel', onWheel, { passive: false, capture: true })
    return () => {
      window.removeEventListener('wheel', onWheel, { capture: true })
      html.style.overflow = previousHtmlOverflow
      body.style.overflow = previousBodyOverflow
      html.style.overscrollBehavior = previousHtmlOverscroll
      body.style.overscrollBehavior = previousBodyOverscroll
    }
  }, [applyZoom, imageUrl])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Tab') {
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
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
        return
      }
      if (!onIndexChange || images.length <= 1) return
      if (event.key === 'ArrowLeft') {
        event.preventDefault()
        onIndexChange((index - 1 + images.length) % images.length)
      } else if (event.key === 'ArrowRight') {
        event.preventDefault()
        onIndexChange((index + 1) % images.length)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [images.length, index, onClose, onIndexChange])

  if (!image) return null

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    if (event.target instanceof Element && event.target.closest('button,a,input')) return
    event.currentTarget.setPointerCapture(event.pointerId)
    const currentOffset = offsetRef.current
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      offsetX: currentOffset.x,
      offsetY: currentOffset.y,
    }
    setDragging(true)
  }

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    const nextOffset = {
      x: drag.offsetX + event.clientX - drag.startX,
      y: drag.offsetY + event.clientY - drag.startY,
    }
    offsetRef.current = nextOffset
    setOffset(nextOffset)
  }

  const handlePointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId === event.pointerId) {
      dragRef.current = null
      setDragging(false)
    }
  }

  const handleDoubleClick = (event: MouseEvent<HTMLDivElement>) => {
    if (event.target instanceof Element && event.target.closest('button,a,input')) return
    const viewport = viewportRef.current
    if (!viewport) return
    if (Math.abs(zoomRef.current - 1) > 0.05) {
      resetView()
      return
    }
    const rect = viewport.getBoundingClientRect()
    applyZoom(2, event.clientX - rect.left - rect.width / 2, event.clientY - rect.top - rect.height / 2)
  }

  return createPortal(
    <div className="ui-overlay fixed inset-0 z-[80] grid place-items-center overflow-hidden overscroll-none bg-[#162328]/65 p-4 sm:p-8" style={zIndex === undefined ? undefined : { zIndex }} onClick={(event) => { event.stopPropagation(); onClose() }}>
      <div ref={dialogRef} data-image-viewer-dialog role="dialog" aria-modal="true" aria-label={image.name || '图片预览'} onClick={(event) => event.stopPropagation()} className="ui-dialog flex h-[min(820px,calc(100vh-2rem))] w-[min(1180px,calc(100vw-2rem))] flex-col overflow-hidden rounded-panel bg-surface-muted shadow-2xl sm:h-[min(820px,calc(100vh-4rem))] sm:w-[min(1180px,calc(100vw-4rem))]">
        <div className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border bg-surface px-3">
          <div className="flex shrink-0 items-center gap-1.5 text-text">
            <button type="button" aria-label="缩小图片" title="缩小图片" onClick={() => applyZoom(zoomRef.current / ZOOM_STEP)} className="grid size-8 place-items-center rounded-control border border-border transition-colors hover:border-border-strong hover:bg-brand-surface hover:text-brand"><ZoomOut size={16} /></button>
            <label className="flex h-8 items-center gap-1 rounded-control border border-border bg-surface px-1.5 text-sm transition-colors focus-within:border-brand focus-within:ring-2 focus-within:ring-brand-surface-hover">
              <input aria-label="缩放比例" type="number" min="5" inputMode="decimal" value={zoomInput} onChange={(event) => { const value = event.target.value; setZoomInput(value); const nextZoom = Number(value); if (value && Number.isFinite(nextZoom) && nextZoom > 0) applyZoom(nextZoom / 100) }} onBlur={() => setZoomInput(String(Math.round(zoomRef.current * 100)))} className="w-12 border-0 bg-transparent p-0 text-right text-sm tabular-nums text-ink-strong outline-none" />
              <span className="text-muted">%</span>
            </label>
            <button type="button" aria-label="放大图片" title="放大图片" onClick={() => applyZoom(zoomRef.current * ZOOM_STEP)} className="grid size-8 place-items-center rounded-control border border-border transition-colors hover:border-border-strong hover:bg-brand-surface hover:text-brand"><ZoomIn size={16} /></button>
            <button type="button" aria-label="重置缩放" title="重置缩放与位置" onClick={resetView} className="grid size-8 place-items-center rounded-control border border-border text-muted transition-colors hover:border-border-strong hover:bg-brand-surface hover:text-brand"><RotateCcw size={15} /></button>
            {images.length > 1 && <span aria-live="polite" className="inline-flex h-7 items-center rounded-full bg-brand-surface px-2.5 text-xs font-semibold tabular-nums text-brand">{index + 1} / {images.length}</span>}
            <a href={image.url} download={image.name || '图片'} aria-label={`下载 ${image.name || '图片'}`} title={`下载 ${image.name || '图片'}`} className="grid size-8 place-items-center rounded-control border border-border text-text transition-colors hover:border-border-strong hover:bg-brand-surface hover:text-brand"><Download size={15} /></a>
          </div>
          <span title={image.name || '图片预览'} className="hidden min-w-0 flex-1 truncate text-center text-sm font-medium text-text sm:block">{image.name || '图片预览'}</span>
          <button type="button" ref={closeButtonRef} aria-label="关闭图片预览" onClick={onClose} className="grid size-8 shrink-0 place-items-center rounded-control border border-border text-text transition-colors hover:border-border-strong hover:bg-surface-muted"><X size={18} /></button>
        </div>
        <div className="min-h-0 flex-1 p-3 sm:p-5">
          <div ref={viewportRef} data-image-viewer-viewport className={`relative size-full overflow-hidden rounded-card border border-border bg-surface touch-none select-none overscroll-none ${dragging ? 'cursor-grabbing' : 'cursor-grab'}`} onPointerDown={handlePointerDown} onPointerMove={handlePointerMove} onPointerUp={handlePointerUp} onPointerCancel={handlePointerUp} onDoubleClick={handleDoubleClick}>
            <div className="absolute left-1/2 top-1/2" style={{ transform: `translate(-50%, -50%) translate3d(${offset.x}px, ${offset.y}px, 0)` }}>
              <img src={image.url} alt={image.name || '图片预览'} draggable={false} className="block max-h-[calc(100vh-152px)] max-w-[calc(100vw-88px)] object-contain" style={{ transform: `scale(${zoom})`, transformOrigin: 'center center' }} />
            </div>
            {images.length > 1 && onIndexChange && <>
              <button type="button" aria-label="上一张图片" title="上一张（←）" onClick={() => onIndexChange((index - 1 + images.length) % images.length)} className="absolute left-3 top-1/2 grid size-10 -translate-y-1/2 place-items-center rounded-control bg-brand-deep/75 text-white backdrop-blur-xs transition-colors hover:bg-brand-deep"><ChevronLeft size={22} /></button>
              <button type="button" aria-label="下一张图片" title="下一张（→）" onClick={() => onIndexChange((index + 1) % images.length)} className="absolute right-3 top-1/2 grid size-10 -translate-y-1/2 place-items-center rounded-control bg-brand-deep/75 text-white backdrop-blur-xs transition-colors hover:bg-brand-deep"><ChevronRight size={22} /></button>
            </>}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}
