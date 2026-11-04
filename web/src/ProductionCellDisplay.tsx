import type { ReactNode } from 'react'
import { LoaderCircle, TriangleAlert } from 'lucide-react'

export function ProductionCellDisplay({ name, label, disabled, busy, error, pending, number, onEdit, children }: { name: string; label: string; disabled: boolean; busy: boolean; error?: string; pending: boolean; number: boolean; onEdit: () => void; children: ReactNode }) {
  const Icon = busy ? LoaderCircle : error ? TriangleAlert : null
  return <div data-production-cell-content className={'group/cell relative flex min-h-9 w-full items-center rounded py-1 ' + (error ? 'ring-1 ring-inset ring-[#efb8ad] bg-[#fff2ef]' : pending ? 'ring-1 ring-inset ring-[#e2d6ac] bg-[#fffdf4]' : '')}>
    <span className={'min-w-0 flex-1 ' + (number ? 'text-center' : 'text-left')}>{children}</span>
    {Icon && <Icon aria-label={busy ? '正在保存' : '保存失败'} size={12} className={'pointer-events-none absolute -right-1 -top-1 ' + (busy ? 'animate-spin text-[#087f68]' : 'text-danger')} />}
    <button type="button" hidden tabIndex={-1} data-production-edit-trigger aria-label={'编辑 ' + name} title={error || label + '：编辑原文；也可双击或按 Enter / F2'} disabled={disabled} onClick={(event) => { event.stopPropagation(); onEdit() }} onDoubleClick={(event) => event.stopPropagation()} />
  </div>
}
