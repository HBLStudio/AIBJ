import type { ReactNode } from 'react'
import { ChevronDown, LoaderCircle, TriangleAlert, X } from 'lucide-react'

export function ProductionPersonCellDisplay({ name, focused, hasValue, disabled, pickerDisabled, busy, error, pending, onEdit, onClear, children }: {
  name: string; focused: boolean; hasValue: boolean; disabled: boolean; pickerDisabled: boolean; busy: boolean; error?: string; pending: boolean; onEdit: () => void; onClear: () => void; children: ReactNode
}) {
  return <div className={'relative flex w-full min-w-0 items-center justify-center gap-1 rounded px-1.5 ' + (error ? 'border border-[#efb8ad] bg-[#fff2ef]' : pending ? 'bg-[#fffdf4]' : '')} style={{ height: 'calc(var(--production-row-height, 80px) - 1px)' }} title={error}>
    <div className="flex min-w-0 flex-1 items-center justify-center gap-1">
      <span className="min-w-0 truncate">{children}</span>
      {focused && hasValue && <button type="button" aria-label={'清空 ' + name} disabled={disabled} onClick={(event) => { event.stopPropagation(); onClear() }} onDoubleClick={(event) => event.stopPropagation()} className="shrink-0 rounded p-0.5 text-[#607078] hover:bg-[#d5e9e2] disabled:opacity-40"><X size={12} /></button>}
    </div>
    {!focused && busy && <LoaderCircle aria-label="正在保存" size={12} className="pointer-events-none absolute right-1.5 animate-spin text-[#087f68]" />}
    {!focused && !busy && error && <TriangleAlert aria-label="保存失败" size={12} className="pointer-events-none absolute right-1.5 text-danger" />}
    <button type="button" aria-hidden={!focused} tabIndex={focused ? 0 : -1} style={{ visibility: focused ? 'visible' : 'hidden' }} data-production-edit-trigger aria-label={'编辑 ' + name} disabled={pickerDisabled} title="双击单元格或点击箭头选择人员" onClick={(event) => { event.stopPropagation(); onEdit() }} onDoubleClick={(event) => event.stopPropagation()} className="shrink-0 rounded p-1 text-[#91aaa3] hover:bg-[#edf7f3] focus-visible:outline focus-visible:outline-[#087f68] disabled:opacity-40">
      {busy ? <LoaderCircle aria-hidden="true" size={12} className="animate-spin" /> : error ? <TriangleAlert aria-hidden="true" size={12} /> : <ChevronDown aria-hidden="true" size={12} />}
    </button>
  </div>
}
