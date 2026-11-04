import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { productionAttachmentLayout } from './productionAttachmentLayout'

export function ProductionAttachmentGrid({ count, children }: { count: number; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const element = root.current
    if (!element) return
    const measure = () => {
      const { width, height } = element.getBoundingClientRect()
      setSize((previous) => previous.width === width && previous.height === height ? previous : { width, height })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const layout = productionAttachmentLayout(count, size.width, size.height)
  return <div ref={root} data-production-attachment-grid className="production-attachment-grid">
    <div className="production-attachment-tiles" style={{ gridTemplateColumns: `repeat(${layout.columns}, minmax(0, 1fr))`, gridAutoRows: `${layout.rowHeight}px`, '--production-last-tile-span': count % layout.columns ? layout.columns - count % layout.columns + 1 : 1 } as CSSProperties}>{children}</div>
  </div>
}
