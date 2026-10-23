import { displayAuxiliaryInfo } from './quote-detail-reference'
import type { DetailRow } from './quote-detail-model'

export function StoneDetailSummary({ row, material }: { row: DetailRow; material: string }) {
  const info = displayAuxiliaryInfo(row, material)
  const fields = new Map<string, string>()
  const extra: string[] = []
  for (const line of info.split('\n').filter(Boolean)) {
    const match = line.match(/^(石头材质|石头形状|石头规格|石头等级|石头颜色)\s*[：:]\s*(.+)$/)
    if (match && !fields.has(match[1])) fields.set(match[1], match[2])
    else extra.push(line)
  }
  const primary = ['石头材质', '石头形状'].map((key) => fields.get(key)).filter(Boolean).join(' · ')
  const secondary = ['石头规格', '石头等级', '石头颜色'].map((key) => fields.get(key)).filter(Boolean).join(' · ')
  return <div title={info} className="space-y-1 leading-5">
    {primary && <div className="font-medium text-[#2a3c45]">{primary}</div>}
    {secondary && <div className="text-[#607078]">{secondary}</div>}
    {extra.map((line, index) => <div key={index} className="text-[#607078]">{line}</div>)}
    {!info && '—'}
  </div>
}
