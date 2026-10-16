import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import type { ImportedProduct } from './quoteImport'
import { productSortScrollStep, reorderProducts, type ProductDropTarget } from './newQuoteProductOrder'

type DragState = { id: string; x: number; y: number; target: ProductDropTarget | null }
type PointerDrag = DragState & { pointerId: number; startX: number; startY: number; active: boolean; handle: HTMLButtonElement }

export function useNewQuoteProductSort(products: ImportedProduct[], enabled: boolean, onReorder: (sourceId: string, target: ProductDropTarget) => void) {
  const listRef = useRef<HTMLDivElement>(null)
  const pointerRef = useRef<PointerDrag | null>(null)
  const currentRef = useRef({ products, enabled, onReorder })
  currentRef.current = { products, enabled, onReorder }
  const [drag, setDrag] = useState<DragState | null>(null)
  const [announcement, setAnnouncement] = useState('')

  const moveProduct = (sourceId: string, target: ProductDropTarget) => {
    const current = currentRef.current
    if (!current.enabled) return
    const next = reorderProducts(current.products, sourceId, target)
    if (next === current.products) return
    const from = current.products.findIndex((product) => product.id === sourceId)
    const to = next.findIndex((product) => product.id === sourceId)
    current.onReorder(sourceId, target)
    setAnnouncement(`产品 ${from + 1} 已移至第 ${to + 1} 位，共 ${next.length} 款。`)
    requestAnimationFrame(() => {
      const handle = Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>('[data-product-sort-handle]') ?? [])
        .find((button) => button.dataset.productSortHandle === sourceId)
      handle?.focus({ preventScroll: true })
      handle?.scrollIntoView({ block: 'nearest' })
    })
  }
  const moveRef = useRef(moveProduct)
  moveRef.current = moveProduct

  useEffect(() => {
    let frame = 0
    const getTarget = (pointer: PointerDrag): ProductDropTarget | null => {
      const list = listRef.current
      const scroll = list?.closest<HTMLElement>('[data-new-quote-scroll]')
      if (!list || !scroll || !currentRef.current.enabled) return null
      const view = scroll.getBoundingClientRect()
      const bounds = list.getBoundingClientRect()
      if (pointer.x < bounds.left || pointer.x > bounds.right || pointer.y < Math.max(bounds.top, view.top) || pointer.y > Math.min(bounds.bottom, view.bottom)) return null
      const items = Array.from(list.querySelectorAll<HTMLElement>('[data-product-sort-item]'))
      const item = items.find((element) => element.getBoundingClientRect().bottom >= pointer.y) ?? items.at(-1)
      const id = item?.dataset.productSortItem
      if (!item || !id || id === pointer.id) return null
      const box = item.getBoundingClientRect()
      return { id, after: pointer.y > box.top + box.height / 2 }
    }
    const update = () => {
      const pointer = pointerRef.current
      if (!pointer?.active) return
      pointer.target = getTarget(pointer)
      setDrag({ id: pointer.id, x: pointer.x, y: pointer.y, target: pointer.target })
    }
    const autoScroll = () => {
      const pointer = pointerRef.current
      if (!pointer?.active) return
      const scroll = listRef.current?.closest<HTMLElement>('[data-new-quote-scroll]')
      if (scroll) {
        const box = scroll.getBoundingClientRect()
        const step = pointer.x >= box.left && pointer.x <= box.right ? productSortScrollStep(pointer.y, box.top, box.bottom) : 0
        if (step) {
          scroll.scrollTop += step
          update()
        }
      }
      frame = requestAnimationFrame(autoScroll)
    }
    const finish = (commit: boolean) => {
      const pointer = pointerRef.current
      pointerRef.current = null
      cancelAnimationFrame(frame)
      if (pointer?.handle.hasPointerCapture(pointer.pointerId)) pointer.handle.releasePointerCapture(pointer.pointerId)
      setDrag(null)
      if (commit && pointer?.active) {
        const target = getTarget(pointer)
        if (target) moveRef.current(pointer.id, target)
      }
    }
    const move = (event: globalThis.PointerEvent) => {
      const pointer = pointerRef.current
      if (!pointer || event.pointerId !== pointer.pointerId) return
      if (!currentRef.current.enabled || !currentRef.current.products.some((product) => product.id === pointer.id)) {
        finish(false)
        return
      }
      pointer.x = event.clientX
      pointer.y = event.clientY
      if (!pointer.active && Math.hypot(pointer.x - pointer.startX, pointer.y - pointer.startY) < 6) return
      event.preventDefault()
      if (!pointer.active) {
        pointer.active = true
        frame = requestAnimationFrame(autoScroll)
      }
      update()
    }
    const release = (event: globalThis.PointerEvent) => {
      const pointer = pointerRef.current
      if (!pointer || event.pointerId !== pointer.pointerId) return
      pointer.x = event.clientX
      pointer.y = event.clientY
      finish(event.type === 'pointerup')
    }
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || !pointerRef.current) return
      event.preventDefault()
      event.stopImmediatePropagation()
      finish(false)
      setAnnouncement('已取消调整产品顺序。')
    }
    const cancel = () => finish(false)
    window.addEventListener('pointermove', move, { passive: false })
    window.addEventListener('pointerup', release)
    window.addEventListener('pointercancel', release)
    window.addEventListener('keydown', escape, true)
    window.addEventListener('blur', cancel)
    return () => {
      cancelAnimationFrame(frame)
      pointerRef.current = null
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', release)
      window.removeEventListener('pointercancel', release)
      window.removeEventListener('keydown', escape, true)
      window.removeEventListener('blur', cancel)
    }
  }, [])

  const start = (event: PointerEvent<HTMLButtonElement>, id: string) => {
    if (!enabled || products.length < 2 || event.button !== 0 || !event.isPrimary) return
    event.preventDefault()
    event.currentTarget.focus({ preventScroll: true })
    event.currentTarget.setPointerCapture(event.pointerId)
    pointerRef.current = { id, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY, target: null, active: false, handle: event.currentTarget }
  }
  const keyDown = (event: KeyboardEvent<HTMLButtonElement>, id: string) => {
    if (!enabled || pointerRef.current || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
    event.preventDefault()
    const index = products.findIndex((product) => product.id === id)
    const target = products[index + (event.key === 'ArrowUp' ? -1 : 1)]
    if (target) moveProduct(id, { id: target.id, after: event.key === 'ArrowDown' })
  }

  return { listRef, drag, announcement, start, keyDown }
}
