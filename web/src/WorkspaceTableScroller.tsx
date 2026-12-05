import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject, type UIEvent } from 'react'
import { useListHorizontalScrollbarPosition } from './operationSettings'
import { useWorkspaceTableMenu } from './workspaceActionMenuContext'

export function workspaceTableOverflowsX(scrollWidth: number, clientWidth: number) {
  return scrollWidth > clientWidth + 1
}

function wheelDeltaY(event: WheelEvent) {
  if (event.deltaMode === 1) return event.deltaY * 16
  if (event.deltaMode === 2) return event.deltaY * window.innerHeight
  return event.deltaY
}

function attachPageVerticalWheel(node: HTMLElement) {
  const onWheel = (event: WheelEvent) => {
    if (event.ctrlKey || event.defaultPrevented) return
    if (event.shiftKey) return
    if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return
    event.preventDefault()
    window.scrollBy(0, wheelDeltaY(event))
  }
  node.addEventListener('wheel', onWheel, { passive: false })
  return () => node.removeEventListener('wheel', onWheel)
}

export function WorkspaceTableScroller({
  scrollerRef,
  onScroll,
  pageVerticalScroll = true,
  children,
}: {
  scrollerRef: RefObject<HTMLDivElement | null>
  onScroll?: (event: UIEvent<HTMLDivElement>) => void
  pageVerticalScroll?: boolean
  children: ReactNode
}) {
  const tableMenu = useWorkspaceTableMenu()
  const scrollbarPosition = useListHorizontalScrollbarPosition()
  const showReplica = pageVerticalScroll
  const replicaPosition = showReplica ? scrollbarPosition : 'none'
  const hScrollRef = useRef<HTMLDivElement>(null)
  const spacerRef = useRef<HTMLDivElement>(null)
  const syncingRef = useRef(false)
  const [overflowing, setOverflowing] = useState(false)

  useLayoutEffect(() => {
    const body = scrollerRef.current
    if (!body) return

    const syncMetrics = () => {
      const spacer = spacerRef.current
      const replica = hScrollRef.current
      if (!spacer) return
      spacer.style.width = `${Math.max(body.scrollWidth, body.clientWidth)}px`
      const nextOverflowing = workspaceTableOverflowsX(body.scrollWidth, body.clientWidth)
      setOverflowing((current) => (current === nextOverflowing ? current : nextOverflowing))
      if (replica && replica.scrollLeft !== body.scrollLeft) {
        syncingRef.current = true
        replica.scrollLeft = body.scrollLeft
        syncingRef.current = false
      }
    }

    syncMetrics()
    const observer = new ResizeObserver(syncMetrics)
    observer.observe(body)
    const table = body.querySelector('table')
    if (table) observer.observe(table)
    window.addEventListener('resize', syncMetrics)
    const detachBodyWheel = pageVerticalScroll ? attachPageVerticalWheel(body) : undefined
    const detachReplicaWheel = pageVerticalScroll && hScrollRef.current ? attachPageVerticalWheel(hScrollRef.current) : undefined
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', syncMetrics)
      detachBodyWheel?.()
      detachReplicaWheel?.()
    }
  }, [pageVerticalScroll, replicaPosition, scrollerRef])

  const handleBodyScroll = (event: UIEvent<HTMLDivElement>) => {
    if (!syncingRef.current) {
      const replica = hScrollRef.current
      if (replica && replica.scrollLeft !== event.currentTarget.scrollLeft) {
        syncingRef.current = true
        replica.scrollLeft = event.currentTarget.scrollLeft
        syncingRef.current = false
      }
    }
    onScroll?.(event)
  }

  const handleReplicaScroll = (event: UIEvent<HTMLDivElement>) => {
    if (syncingRef.current) return
    const body = scrollerRef.current
    if (!body || body.scrollLeft === event.currentTarget.scrollLeft) return
    syncingRef.current = true
    body.scrollLeft = event.currentTarget.scrollLeft
    syncingRef.current = false
  }

  const replica = showReplica ? (
    <div
      ref={hScrollRef}
      data-workspace-table-h-scroll
      {...(scrollbarPosition === 'bottom'
        ? { 'data-workspace-table-bottom-scroll': '' }
        : { 'data-workspace-table-top-scroll': '' })}
      data-position={scrollbarPosition}
      data-overflowing={overflowing ? 'true' : 'false'}
      aria-label="表格横向滚动"
      className={overflowing ? 'workspace-table-h-scroll' : 'h-0 overflow-hidden'}
      onScroll={handleReplicaScroll}
    >
      <div ref={spacerRef} data-workspace-table-h-spacer className="h-px" />
    </div>
  ) : null

  return (
    <div
      className={pageVerticalScroll ? 'contents' : 'flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden'}
      data-workspace-table-scroller
      {...tableMenu}
      data-page-vertical-scroll={pageVerticalScroll ? 'true' : 'false'}
      data-h-scroll-position={replicaPosition}
    >
      {replicaPosition === 'top' ? replica : null}
      <div
        ref={scrollerRef}
        className={pageVerticalScroll ? 'workspace-table-body-scroll' : 'workspace-table-body-scroll-y'}
        data-workspace-table-scroll
        data-page-vertical-scroll={pageVerticalScroll ? 'true' : 'false'}
        data-h-scroll-position={replicaPosition}
        onScroll={handleBodyScroll}
      >
        {children}
      </div>
      {replicaPosition === 'bottom' ? replica : null}
    </div>
  )
}
