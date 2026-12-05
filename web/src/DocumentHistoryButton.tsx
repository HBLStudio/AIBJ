import { lazy, Suspense, useState } from 'react'
import { GitFork, History } from 'lucide-react'
import type { DocumentNode } from '../../shared/document-relationships'
import { WorkspaceIconAction } from './WorkspaceActionButton'
import { useWorkspaceActionMenu } from './workspaceActionMenuContext'

const HistoryDialog = lazy(() => import('./DocumentHistoryDialog').then((module) => ({ default: module.DocumentHistoryDialog })))
const ContractHistoryDialog = lazy(() => import('./ContractHistoryDialog').then((module) => ({ default: module.ContractHistoryDialog })))

export function DocumentHistoryButton({ record, historyId, touch = false }: {
  record: DocumentNode & { kind: 'quotation' | 'labor' | 'contract' }; historyId: string; touch?: boolean
}) {
  const [view, setView] = useState<'default' | 'history' | 'relationships' | null>(null)
  const menu = useWorkspaceActionMenu()
  return <>
    <WorkspaceIconAction menuLabel="历史记录" aria-label={`单据关系与历史${record.businessId ? ` ${record.businessId}` : ''}`} title={menu ? '历史记录' : '单据关系与历史'}
      onClick={(event) => { event.stopPropagation(); setView(menu ? 'history' : 'default') }} onDoubleClick={(event) => event.stopPropagation()}
      className={`grid shrink-0 place-items-center rounded-control text-muted hover:bg-brand-surface hover:text-brand focus-visible:outline-2 focus-visible:outline-brand ${touch ? 'size-11' : 'size-8'}`}>
      {menu ? <History size={16} aria-hidden="true" /> : <GitFork size={16} aria-hidden="true" />}
    </WorkspaceIconAction>
    {menu && <WorkspaceIconAction menuLabel="单据关系" onClick={() => setView('relationships')}><GitFork size={16} aria-hidden="true" /></WorkspaceIconAction>}
    {view && <Suspense fallback={<span role="status" className="sr-only">正在加载弹窗…</span>}>
      {record.kind === 'contract'
        ? <ContractHistoryDialog record={record} recordId={historyId} recordLabel={record.businessId ?? ''} initialRelationships={view === 'relationships'} onClose={() => setView(null)} />
        : <HistoryDialog record={{ ...record, kind: record.kind }} historyId={historyId} initialRelationships={view !== 'history'} onClose={() => setView(null)} />}
    </Suspense>}
  </>
}
