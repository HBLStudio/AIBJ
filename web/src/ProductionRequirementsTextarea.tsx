import { useLayoutEffect, useRef } from 'react'

export function ProductionRequirementsTextarea({ value, onChange, className }: { value: string; onChange: (value: string) => void; className: string }) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const parent = element.parentElement
    let width = parent?.clientWidth ?? 0
    const resize = () => {
      element.style.height = '0px'
      element.style.height = `${Math.max(200, element.scrollHeight + 2)}px`
    }
    resize()
    if (!parent || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      if (parent.clientWidth === width) return
      width = parent.clientWidth
      resize()
    })
    observer.observe(parent)
    return () => observer.disconnect()
  }, [value])
  return <textarea ref={ref} aria-label="生产要求（业务填写）" maxLength={8000} rows={8} value={value} onChange={(event) => onChange(event.target.value)} className={`${className} min-h-[200px] resize-none overflow-x-hidden overflow-y-hidden [overflow-wrap:anywhere]`} placeholder="请输入生产要求" />
}
