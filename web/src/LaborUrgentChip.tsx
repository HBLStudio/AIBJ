export function LaborUrgentChip({ className }: { className?: string } = {}) {
  return (
    <span
      data-labor-urgent
      className={`inline-flex shrink-0 items-center rounded px-1.5 py-px text-[11px] font-semibold leading-4 text-[#a94a36] bg-[#fff7f5] ${className ?? ''}`}
    >
      【加急】
    </span>
  )
}
