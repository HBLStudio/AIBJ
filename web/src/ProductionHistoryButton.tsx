import { lazy, Suspense, useState } from 'react'
import { History } from 'lucide-react'
import type { ProductionListRecord } from './productionWorkspaceTypes'

const HistoryDialog = lazy(() => import('./ProductionHistoryDialog').then((module) => ({ default: module.ProductionHistoryDialog })))

export function ProductionHistoryButton({ record }: { record: ProductionListRecord }) {
  const [open, setOpen] = useState(false)
  const label = record.businessId || record.id
  return <>
    <button type="button" aria-label={'历史 ' + label} title="查看历史记录与单据关系" onClick={(event) => { event.stopPropagation(); setOpen(true) }} onDoubleClick={(event) => event.stopPropagation()} className="grid size-8 shrink-0 place-items-center rounded text-[#087f68] hover:bg-[#e8f5ef] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087f68]"><History size={16} aria-hidden="true" /></button>
    {open && <Suspense fallback={<span role="status" className="sr-only">正在加载历史弹窗…</span>}><HistoryDialog recordId={record.id} recordLabel={label} businessId={record.businessId ?? null} sku={record.sku || ''} onClose={() => setOpen(false)} /></Suspense>}
  </>
}
