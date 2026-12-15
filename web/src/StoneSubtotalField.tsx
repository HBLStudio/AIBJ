import { automaticSubtotal, cellValue } from './quote-detail-calculations'
import type { DetailRow } from './quote-detail-model'
import { stoneType } from './quote-detail-model'
import { DecimalInput } from './DecimalInput'

export function stonePriceUnit(row: DetailRow) {
  if (!['莫桑', '天然钻', '培育钻'].includes(stoneType(row))) return '元/PCS'
  const unit = cellValue(row, 'unit').toLowerCase() || 'ct'
  return unit === 'pcs' || unit === '粒' ? '元/PCS' : '元/CT'
}

function calculationHint(row: DetailRow, material: string) {
  const automatic = automaticSubtotal(row, material)
  if (!cellValue(row, 'unitPrice').trim() && cellValue(row, 'stoneCost').trim()) return `参考石头成本：${automatic || '—'} 元`
  const terms = ['单价']
  if (stonePriceUnit(row) === '元/CT') terms.push('单颗重量')
  terms.push('数量')
  if (stonePriceUnit(row) === '元/CT' || stoneType(row) === '培育钻') terms.push('损耗系数')
  return `${terms.join(' × ')} = ${automatic || '—'} 元`
}

export function StoneSubtotalField({ row, material, index, value, inputClass, onChange }: {
  row: DetailRow; material: string; index: number; value: string; inputClass: string; onChange: (value: string) => void
}) {
  const invalid = row.invalidNumbers?.subtotal !== undefined
  const manual = invalid || Boolean(cellValue(row, 'subtotal').trim())
  const hint = calculationHint(row, material)
  return <div className="space-y-1.5">
    <DecimalInput label={`第${index + 1}行小计`} title={hint} invalid={invalid} value={value} onChange={onChange} className={`${inputClass} ${manual ? 'border-[#e4c994] bg-[#fffdf7]' : 'bg-[#f7fbf9]'}`} />
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] leading-4">
      <span title={hint} className={manual ? 'text-[#946723]' : 'text-brand'}>{manual ? '手填' : '自动'}</span>
      {manual && <button type="button" title={hint} onClick={() => onChange('')} className="whitespace-nowrap text-brand hover:underline">恢复自动</button>}
    </div>
  </div>
}
