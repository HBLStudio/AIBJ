import { useLayoutEffect, useRef, useState } from 'react'

export const CLAMPED_TEXTAREA_MIN_HEIGHT = 120
export const CLAMPED_TEXTAREA_MAX_HEIGHT = 258

export function clampTextareaHeight(scrollHeight: number, minHeight = CLAMPED_TEXTAREA_MIN_HEIGHT, maxHeight = CLAMPED_TEXTAREA_MAX_HEIGHT) {
  return {
    height: Math.min(maxHeight, Math.max(minHeight, scrollHeight)),
    scrollable: scrollHeight > maxHeight,
  }
}

export function ClampedTextarea({
  value,
  onChange,
  readOnly = false,
  placeholder,
  required = false,
}: {
  value: string
  onChange?: (value: string) => void
  readOnly?: boolean
  placeholder?: string
  required?: boolean
}) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const [height, setHeight] = useState(CLAMPED_TEXTAREA_MIN_HEIGHT)
  const [scrollable, setScrollable] = useState(false)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const parent = el.parentElement
    let lastWidth = parent?.clientWidth ?? 0
    let pendingFrame: number | undefined

    const apply = () => {
      el.style.overflowY = 'hidden'
      // Collapse first so scrollHeight is the content, not the current box.
      el.style.height = '0px'
      const next = clampTextareaHeight(el.scrollHeight)
      el.style.height = `${next.height}px`
      el.style.overflowY = next.scrollable ? 'auto' : 'hidden'
      setHeight(next.height)
      setScrollable(next.scrollable)
    }

    apply()
    if (!parent || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(() => {
      if (pendingFrame !== undefined || parent.clientWidth === lastWidth) return
      pendingFrame = requestAnimationFrame(() => {
        pendingFrame = undefined
        const width = parent.clientWidth
        if (width === lastWidth) return
        lastWidth = width
        apply()
      })
    })
    observer.observe(parent)
    return () => {
      observer.disconnect()
      if (pendingFrame !== undefined) cancelAnimationFrame(pendingFrame)
    }
  }, [value])

  return (
    <textarea
      ref={ref}
      value={value}
      readOnly={readOnly}
      aria-required={required || undefined}
      placeholder={placeholder}
      rows={4}
      onChange={readOnly || !onChange ? undefined : (event) => onChange(event.target.value)}
      className={`w-full resize-none overflow-x-hidden rounded-md border border-border px-3 py-2 text-sm leading-6 break-words text-ink outline-none [overflow-wrap:anywhere] ${
        scrollable ? 'overflow-y-auto' : 'overflow-y-hidden'
      } ${readOnly ? 'cursor-default bg-surface-muted' : 'bg-white focus:border-brand-soft focus:ring-2 focus:ring-brand-surface-hover'}`}
      style={{ height, overscrollBehavior: 'contain' }}
    />
  )
}
