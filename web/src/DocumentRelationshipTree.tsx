import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowLeft, ArrowUp, ChevronDown, ChevronRight, GitFork } from 'lucide-react'
import {
  documentKindLabels, documentRelationshipLabels, type DocumentDirection, type DocumentKind,
  type DocumentNode, type DocumentRef, type DocumentRelationship, type DocumentRelationshipPage,
} from '../../shared/document-relationships'
import { AppRecordLink } from './AppRecordLink'
import { requestJson } from './apiClient'
import { LoadingStatus } from './LoadingStatus'
import { UiButton } from './UiButton'

const detailPaths: Record<DocumentKind, string> = {
  quotation: '/quotes', production: '/production-orders', labor: '/labor-fee', contract: '/supplier-contracts',
}
const tones: Record<DocumentKind, string> = {
  quotation: 'bg-indigo-50 text-indigo-800', production: 'bg-emerald-50 text-emerald-800',
  labor: 'bg-amber-50 text-amber-900', contract: 'bg-sky-50 text-sky-800',
}

const nodeKey = (node: DocumentRef) => `${node.kind}/${node.id}`

function DocumentLabel({ node }: { node: DocumentNode }) {
  return <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
    <span className={`rounded px-2 py-0.5 text-xs font-semibold ${tones[node.kind]}`}>{documentKindLabels[node.kind]}</span>
    <span className="break-all font-semibold text-ink">{node.businessId || '编号未登记'}</span>
  </span>
}

function RelationshipBranch({ item, direction, ancestors, onFocus }: {
  item: DocumentRelationship; direction: DocumentDirection; ancestors: string[]; onFocus: (node: DocumentNode) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const key = nodeKey(item.node)
  const repeated = ancestors.includes(key)
  const next = direction === 'upstream' ? '上游' : '下游'
  const Chevron = expanded ? ChevronDown : ChevronRight
  const Arrow = direction === 'upstream' ? ArrowUp : ArrowDown
  const indent = ancestors.length <= 5

  return <li className={`relative min-w-0 pb-3 ${indent ? 'border-l border-border-strong pl-3' : ''}`}>
    {indent && <span aria-hidden="true" className="absolute left-0 top-3 w-3 border-t border-border-strong" />}
    <div>
      <div className="flex items-center gap-1.5 pb-1 text-xs font-medium text-muted">
        <Arrow size={14} className="shrink-0 text-brand" aria-hidden="true" />
        <span>{item.relations.map((relation) => documentRelationshipLabels[relation]).join('、')}</span>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-border bg-surface px-3 py-2.5 text-sm shadow-card">
        <button type="button" title="以此单据为中心" aria-label={`以${item.node.businessId || documentKindLabels[item.node.kind]}为中心`}
          className="min-w-0 rounded-control text-left hover:underline focus-visible:outline-2" onClick={() => onFocus(item.node)}>
          <DocumentLabel node={item.node} />
        </button>
        <div className="flex flex-wrap items-center gap-2">
          {repeated ? <span className="text-xs text-muted">本分支已出现</span> : <button
            type="button" aria-expanded={expanded} aria-label={`${expanded ? '收起' : '展开'}${item.node.businessId || documentKindLabels[item.node.kind]}的${next}`}
            className="inline-flex min-h-8 items-center gap-1 rounded-control px-2 font-medium text-brand hover:bg-brand-surface focus-visible:outline-2"
            onClick={() => setExpanded((value) => !value)}
          ><Chevron size={15} aria-hidden="true" />{expanded ? '收起' : '展开'}{next}</button>}
          <AppRecordLink to={`${detailPaths[item.node.kind]}/${encodeURIComponent(item.node.kind === 'production' ? item.node.id : item.node.businessId || item.node.id)}`}
            className="inline-flex min-h-8 items-center rounded-control px-2 text-sm text-brand underline underline-offset-2 hover:bg-brand-surface" title={item.node.businessId || documentKindLabels[item.node.kind]}>详情</AppRecordLink>
        </div>
      </div>
      {expanded && !repeated && <div className={`pt-2 ${ancestors.length < 4 ? 'sm:pl-3' : ''}`}>
        <RelationshipBranches node={item.node} direction={direction} ancestors={[...ancestors, key]} onFocus={onFocus} />
      </div>}
    </div>
  </li>
}

function RelationshipBranches({ node, direction, ancestors, onRoot, onFocus }: {
  node: DocumentRef; direction: DocumentDirection; ancestors: string[]; onRoot?: (node: DocumentNode) => void; onFocus: (node: DocumentNode) => void
}) {
  const [items, setItems] = useState<DocumentRelationship[]>([])
  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    void requestJson<DocumentRelationshipPage>(`/api/document-relationships/${node.kind}/${encodeURIComponent(node.id)}?direction=${direction}&page=${page}`, { signal: controller.signal })
      .then((result) => {
        if (controller.signal.aborted) return
        onRoot?.(result.root)
        setItems((current) => page === 1 ? result.items : [...current, ...result.items.filter((item) => !current.some((entry) => nodeKey(entry.node) === nodeKey(item.node)))])
        setHasMore(result.hasMore)
      })
      .catch(() => { if (!controller.signal.aborted) setError(true) })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [node.kind, node.id, direction, page, attempt, onRoot])

  function loadMore() {
    setLoading(true)
    if (error) {
      setError(false)
      setAttempt((value) => value + 1)
    } else setPage((value) => value + 1)
  }

  return <>
    {items.length > 0 && <ul aria-label={direction === 'upstream' ? '上游单据' : '下游单据'}>
      {items.map((item) => <RelationshipBranch key={nodeKey(item.node)} item={item} direction={direction} ancestors={ancestors} onFocus={onFocus} />)}
    </ul>}
    {loading && <LoadingStatus>正在读取关联单据…</LoadingStatus>}
    {error && <div className="flex flex-wrap items-center gap-2"><p role="alert" className="text-sm text-danger">关联单据暂时无法读取。</p><UiButton size="sm" onClick={loadMore}>重试</UiButton></div>}
    {!loading && !error && !items.length && <p className="text-sm text-muted">暂无可查看的关联单据</p>}
    {!loading && !error && hasMore && <UiButton size="sm" onClick={loadMore}>查看更多关联单据</UiButton>}
  </>
}

export function DocumentRelationshipTree({ record }: { record: DocumentNode }) {
  const [path, setPath] = useState([record])
  const tree = useRef<HTMLDivElement>(null)
  const active = path.at(-1)!
  function center(node: DocumentNode) {
    tree.current?.focus({ preventScroll: true })
    setPath((current) => [...current, node])
  }
  function goBack() {
    tree.current?.focus({ preventScroll: true })
    setPath((current) => current.slice(0, -1))
  }

  return <div ref={tree} tabIndex={-1} role="region" className="rounded-card border border-border bg-canvas p-3 outline-none sm:p-5" aria-label="单据关系图">
    <p className="mb-4 text-sm leading-6 text-muted">展开分支可继续追溯。点击单据编号可切换关系中心。</p>
    <RelationshipView key={nodeKey(active)} record={active} onFocus={center} onBack={path.length > 1 ? goBack : undefined} />
  </div>
}

function RelationshipView({ record, onFocus, onBack }: { record: DocumentNode; onFocus: (node: DocumentNode) => void; onBack?: () => void }) {
  const [root, setRoot] = useState(record)
  const ancestors = [nodeKey(record)]

  return <>
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-card border-2 border-brand bg-surface px-3 py-3 text-sm sm:px-4">
      <div aria-live="polite">
        <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-brand"><GitFork size={15} aria-hidden="true" />关系中心</p>
        <DocumentLabel node={root} />
      </div>
      {onBack && <UiButton size="sm" icon={ArrowLeft} onClick={onBack}>返回上一单据</UiButton>}
    </div>
    <div className="grid items-start gap-5 pt-5 sm:grid-cols-2">
      <section className="min-w-0" aria-label="上游来源">
        <h3 className="mb-3 flex items-center gap-1.5 font-semibold text-ink"><ArrowUp size={16} aria-hidden="true" />上游来源</h3>
        <RelationshipBranches node={record} direction="upstream" ancestors={ancestors} onRoot={setRoot} onFocus={onFocus} />
      </section>
      <section className="min-w-0" aria-label="下游去向">
        <h3 className="mb-3 flex items-center gap-1.5 font-semibold text-ink"><ArrowDown size={16} aria-hidden="true" />下游去向</h3>
        <RelationshipBranches node={record} direction="downstream" ancestors={ancestors} onRoot={setRoot} onFocus={onFocus} />
      </section>
    </div>
  </>
}
