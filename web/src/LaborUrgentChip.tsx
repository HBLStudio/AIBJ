export function LaborUrgentChip({ className }: { className?: string } = {}) {
  return (
    <span
      data-labor-urgent
      className={`inline-flex shrink-0 items-center rounded px-1.5 py-px text-[11px] font-semibold leading-4 text-danger bg-danger-surface ${className ?? ''}`}
    >
      【加急】
    </span>
  )
}
