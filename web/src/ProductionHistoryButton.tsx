import { lazy, Suspense, useState } from 'react'
import { GitFork } from 'lucide-react'
import type { ProductionListRecord } from './productionWorkspaceTypes'
import { WorkspaceIconAction } from './WorkspaceActionButton'
import { useWorkspaceActionMenu } from './workspaceActionMenuContext'

const HistoryDialog = lazy(() => import('./ProductionHistoryDialog').then((module) => ({ default: module.ProductionHistoryDialog })))

export function ProductionHistoryButton({ record }: { record: ProductionListRecord }) {
  const [view, setView] = useState<'history' | 'relationships' | null>(null)
  const menu = useWorkspaceActionMenu()
  const label = record.businessId || record.id
  return <>
    <WorkspaceIconAction menuLabel="历史记录" aria-label={'单据关系与历史 ' + label} title={menu ? '历史记录' : '单据关系与历史'} onClick={(event) => { event.stopPropagation(); setView('history') }} onDoubleClick={(event) => event.stopPropagation()} className="grid size-8 shrink-0 place-items-center rounded text-[#087f68] hover:bg-[#e8f5ef] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#087f68]"><GitFork size={16} aria-hidden="true" /></WorkspaceIconAction>
    {menu && <WorkspaceIconAction menuLabel="单据关系" onClick={() => setView('relationships')}><GitFork size={16} aria-hidden="true" /></WorkspaceIconAction>}
    {view && <Suspense fallback={<span role="status" className="sr-only">正在加载历史弹窗…</span>}><HistoryDialog recordId={record.id} recordLabel={label} businessId={record.businessId ?? null} sku={record.sku || ''} initialRelationships={view === 'relationships'} onClose={() => setView(null)} /></Suspense>}
  </>
}
