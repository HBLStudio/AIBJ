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
    const observerBox: { current?: ResizeObserver } = {}
    let lastWidth = parent?.clientWidth ?? 0

    const apply = () => {
      observerBox.current?.disconnect()
      el.style.overflowY = 'hidden'
      // Collapse first so scrollHeight is the content, not the current box.
      el.style.height = '0px'
      const next = clampTextareaHeight(el.scrollHeight)
      el.style.height = `${next.height}px`
      el.style.overflowY = next.scrollable ? 'auto' : 'hidden'
      setHeight(next.height)
      setScrollable(next.scrollable)
      if (parent && observerBox.current) observerBox.current.observe(parent)
    }

    apply()
    if (!parent || typeof ResizeObserver === 'undefined') return undefined
    observerBox.current = new ResizeObserver(() => {
      const width = parent.clientWidth
      if (width === lastWidth) return
      lastWidth = width
      apply()
    })
    observerBox.current.observe(parent)
    return () => observerBox.current?.disconnect()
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
      className={`w-full resize-none overflow-x-hidden rounded-md border border-[#dce5e6] px-3 py-2 text-sm leading-6 break-words text-[#2a3c45] outline-none [overflow-wrap:anywhere] ${
        scrollable ? 'overflow-y-auto' : 'overflow-y-hidden'
      } ${readOnly ? 'cursor-default bg-[#f8fafb]' : 'bg-white focus:border-[#79b8a7] focus:ring-2 focus:ring-[#d9f1e8]'}`}
      style={{ height, overscrollBehavior: 'contain' }}
    />
  )
}
