import { useEffect, useRef } from 'react'
import { LoaderCircle, TriangleAlert } from 'lucide-react'

export function ProductionBooleanCell({ name, value, indeterminate = false, disabled = false, pending, busy, error, onChange }: { name: string; value: string; indeterminate?: boolean; disabled?: boolean; pending?: boolean; busy?: boolean; error?: string; onChange?: (value: string) => void }) {
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => { if (input.current) input.current.indeterminate = indeterminate }, [indeterminate])
  return <div className={'relative flex min-h-9 items-center justify-center rounded border border-transparent ' + (error ? 'border-[#efb8ad] bg-[#fff2ef]' : pending ? 'border-[#e2d6ac] bg-[#fffdf4]' : '')} title={error || (onChange ? '勾选为是，取消为否；点击页面保存按钮后提交' : '只读')}>
    <label className="inline-flex size-9 items-center justify-center" onClick={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}>
      <input ref={input} type="checkbox" aria-label={name} checked={value === '是'} disabled={disabled || !onChange} onChange={(event) => onChange?.(event.target.checked ? '是' : '否')} onKeyDown={(event) => {
        if (event.key === ' ') event.stopPropagation()
        if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); onChange?.(value === '是' ? '否' : '是') }
      }} className="size-4 cursor-pointer accent-[#087f68] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087f68] disabled:cursor-not-allowed" />
      <span className="sr-only">{value || '未选择'}</span>
    </label>
    {busy ? <LoaderCircle aria-label="正在保存" size={12} className="pointer-events-none absolute right-0 top-0 animate-spin text-[#087f68]" /> : error ? <TriangleAlert aria-label="保存失败" size={12} className="pointer-events-none absolute right-0 top-0 text-danger" /> : null}
    {onChange && <button type="button" hidden tabIndex={-1} data-production-edit-trigger aria-label={'编辑 ' + name} disabled={disabled} onClick={(event) => { event.stopPropagation(); input.current?.focus() }} />}
  </div>
}
