import type { PointerEvent } from 'react'

export function DataWorkspaceFillHandle({
  column,
  disabled,
  onPointerDown,
}: {
  column: string
  disabled?: boolean
  onPointerDown: (event: PointerEvent<HTMLButtonElement>) => void
}) {
  return (
    <button
      type="button"
      aria-label={`向下填充${column}`}
      title="向下填充"
      disabled={disabled}
      onMouseDown={(event) => {
        event.preventDefault()
        event.stopPropagation()
      }}
      onPointerDown={(event) => {
        event.preventDefault()
        event.stopPropagation()
        if (disabled || event.button !== 0) return
        onPointerDown(event)
      }}
      className="absolute bottom-0 right-0 z-[2] size-2.5 translate-x-1/2 translate-y-1/2 cursor-ns-resize rounded-[1px] border border-white bg-[#087f68] p-0 disabled:opacity-50"
    />
  )
}
