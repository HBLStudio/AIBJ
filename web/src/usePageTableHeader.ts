import { useLayoutEffect, type RefObject } from 'react'
import { useListPageVerticalScroll } from './operationSettings'

// Horizontal scroll containers keep CSS sticky headers from following the page.
// Move the original cells so their filters, resize grips and frozen columns stay active.
export function usePageTableHeader(headRef: RefObject<HTMLTableSectionElement | null>) {
  const pageVerticalScroll = useListPageVerticalScroll()

  useLayoutEffect(() => {
    const head = headRef.current
    const table = head?.closest('table')
    if (!pageVerticalScroll || !head || !table || !head.closest('[data-page-vertical-scroll="true"]')) return
    const appHeader = document.querySelector('[data-app-header-bar]')?.closest('header')
    let frame = 0

    const update = () => {
      frame = 0
      const tableBox = table.getBoundingClientRect()
      const headBox = head.getBoundingClientRect()
      const top = Math.max(0, appHeader?.getBoundingClientRect().bottom ?? 0)
      const offset = Math.min(Math.max(0, top - headBox.top), Math.max(0, tableBox.bottom - headBox.bottom))
      head.style.setProperty('--workspace-page-header-offset', `${offset}px`)
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update)
    }
    update()
    const observer = new ResizeObserver(schedule)
    observer.observe(head)
    observer.observe(table)
    // Status messages and wrapped controls can move the table without resizing it.
    const page = table.closest('[data-app-page-shell]')
    if (page) observer.observe(page)
    if (appHeader) observer.observe(appHeader)
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
      head.style.removeProperty('--workspace-page-header-offset')
    }
  }, [headRef, pageVerticalScroll])
}
