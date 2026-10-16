import { Filter, RotateCcw } from 'lucide-react'
import { useEffect, useState } from 'react'

export type ReferenceTableFilter = { field: string; value: string }
export type ReferenceTableFilterField = { label: string; type: 'text' | 'select' | 'number' | 'image' | 'date'; options: string[] }

type Props = {
  fields: ReferenceTableFilterField[]
  appliedFilter: ReferenceTableFilter
  onApply: (filter: ReferenceTableFilter) => void
}

export function ReferenceTableFilters({ fields, appliedFilter, onApply }: Props) {
  const [field, setField] = useState(appliedFilter.field)
  const [value, setValue] = useState(appliedFilter.value)

  useEffect(() => {
    setField(appliedFilter.field)
    setValue(appliedFilter.value)
  }, [appliedFilter.field, appliedFilter.value])

  const clear = () => {
    setField('')
    setValue('')
    onApply({ field: '', value: '' })
  }
  const selectedField = fields.find((item) => item.label === field)

  return <div className="flex flex-wrap items-center gap-2">
    <select aria-label="筛选字段" value={field} onChange={(event) => { setField(event.target.value); setValue('') }} className="h-9 min-w-32 rounded-md border border-[#dce5e6] bg-white px-2 text-sm text-[#40525b] outline-none focus:border-[#8fbcb0]">
      <option value="">选择字段</option>
      {fields.filter((item) => item.type === 'text' || item.type === 'select').map((item) => <option key={item.label} value={item.label}>{item.label}</option>)}
    </select>
    {selectedField?.type === 'select'
      ? <select aria-label="筛选条件" value={value} onChange={(event) => setValue(event.target.value)} disabled={!field} className="h-9 w-40 rounded-md border border-[#dce5e6] bg-white px-2 text-sm text-[#2a3c45] outline-none focus:border-[#8fbcb0] disabled:cursor-not-allowed disabled:bg-[#f8fafb]"><option value="">选择内容</option>{selectedField.options.map((option) => <option key={option} value={option}>{option}</option>)}</select>
      : <input aria-label="筛选条件" value={value} onChange={(event) => setValue(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') onApply({ field, value }) }} disabled={!field} placeholder="包含内容" className="h-9 w-40 rounded-md border border-[#dce5e6] bg-white px-3 text-sm text-[#2a3c45] outline-none focus:border-[#8fbcb0] disabled:cursor-not-allowed disabled:bg-[#f8fafb]" />}
    <button type="button" aria-label="应用字段筛选" title="筛选" disabled={!field || !value.trim()} onClick={() => onApply({ field, value })} className="grid size-9 place-items-center rounded-md border border-[#b9d8cf] text-[#087f68] hover:bg-[#eaf8f3] disabled:cursor-not-allowed disabled:opacity-50"><Filter size={16} /></button>
    {(appliedFilter.field || appliedFilter.value) && <button type="button" aria-label="清除字段筛选" title="清除筛选" onClick={clear} className="grid size-9 place-items-center rounded-md border border-[#dce5e6] text-[#607078] hover:bg-[#f4f7f6]"><RotateCcw size={15} /></button>}
  </div>
}
