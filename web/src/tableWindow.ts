import { useLayoutEffect, useState, type RefObject } from 'react'

export const WORKSPACE_LIST_ROW_HEIGHT = 80
export const TABLE_WINDOW_OVERSCAN = 8

export type TableWindowRange = {
  start: number
  end: number
  topPad: number
  bottomPad: number
}

export function tableWindowRange(input: {
  scrollTop: number
  viewportHeight: number
  rowCount: number
  rowHeight: number
  overscan?: number
}): TableWindowRange {
  const rowCount = Math.max(0, input.rowCount)
  const rowHeight = Math.max(1, input.rowHeight)
  const overscan = input.overscan ?? TABLE_WINDOW_OVERSCAN
  if (rowCount === 0) return { start: 0, end: 0, topPad: 0, bottomPad: 0 }
  const visibleCount = Math.ceil(Math.max(0, input.viewportHeight) / rowHeight) + overscan * 2
  const start = Math.min(
    Math.max(0, Math.floor(Math.max(0, input.scrollTop) / rowHeight) - overscan),
    Math.max(0, rowCount - visibleCount),
  )
  const end = Math.min(rowCount, start + visibleCount)
  return {
    start,
    end,
    topPad: start * rowHeight,
    bottomPad: Math.max(0, (rowCount - end) * rowHeight),
  }
}

export function useWorkspaceTableWindow(input: {
  scrollerRef: RefObject<HTMLElement | null>
  rowCount: number
  rowHeight: number
  pageVerticalScroll?: boolean
  overscan?: number
}): TableWindowRange {
  const { scrollerRef, rowCount, rowHeight, pageVerticalScroll = true, overscan } = input
  const [metrics, setMetrics] = useState({ scrollTop: 0, viewportHeight: 480 })

  useLayoutEffect(() => {
    const read = () => {
      if (pageVerticalScroll) {
        const top = scrollerRef.current?.getBoundingClientRect().top ?? 0
        const scrollTop = Math.max(0, -top)
        const viewportHeight = window.innerHeight
        setMetrics((current) => (
          current.scrollTop === scrollTop && current.viewportHeight === viewportHeight
            ? current
            : { scrollTop, viewportHeight }
        ))
        return
      }
      const node = scrollerRef.current
      if (!node) return
      const scrollTop = node.scrollTop
      const viewportHeight = node.clientHeight
      setMetrics((current) => (
        current.scrollTop === scrollTop && current.viewportHeight === viewportHeight
          ? current
          : { scrollTop, viewportHeight }
      ))
    }
    read()
    const node = scrollerRef.current
    const observer = node ? new ResizeObserver(read) : undefined
    if (node) observer?.observe(node)
    window.addEventListener('scroll', read, { passive: true })
    window.addEventListener('resize', read)
    node?.addEventListener('scroll', read, { passive: true })
    return () => {
      observer?.disconnect()
      window.removeEventListener('scroll', read)
      window.removeEventListener('resize', read)
      node?.removeEventListener('scroll', read)
    }
  }, [scrollerRef, rowCount, pageVerticalScroll])

  return tableWindowRange({
    scrollTop: metrics.scrollTop,
    viewportHeight: metrics.viewportHeight,
    rowCount,
    rowHeight,
    overscan,
  })
}
