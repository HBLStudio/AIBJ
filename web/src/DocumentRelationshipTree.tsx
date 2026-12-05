import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { ArrowLeft, ChevronDown, ChevronRight, Focus, Maximize, Minus, Plus } from 'lucide-react'
import {
  documentKindLabels, documentRelationshipLabels, type DocumentDirection, type DocumentKind,
  type DocumentNode, type DocumentRelationshipPage,
} from '../../shared/document-relationships'
import { AppRecordLink } from './AppRecordLink'
import { requestJson } from './apiClient'
import {
  branchKey, documentKey, layoutDocumentRelationships, relationshipCard, relationshipDirections,
  type RelationshipBranch, type RelationshipCard,
} from './documentRelationshipLayout'
import { UiButton } from './UiButton'

const detailPaths: Record<DocumentKind, string> = {
  quotation: '/quotes', production: '/production-orders', labor: '/labor-fee', contract: '/supplier-contracts',
}
const tones: Record<DocumentKind, string> = {
  quotation: 'bg-indigo-50 text-indigo-800', production: 'bg-emerald-50 text-emerald-800',
  labor: 'bg-amber-50 text-amber-900', contract: 'bg-sky-50 text-sky-800',
}
const directionLabel = { upstream: '上游', downstream: '下游' }
const nodeLabel = (node: DocumentNode) => node.businessId || documentKindLabels[node.kind]

export function DocumentRelationshipTree({ record }: { record: DocumentNode }) {
  const [path, setPath] = useState([record])
  const tree = useRef<HTMLDivElement>(null)
  const active = path.at(-1)!

  return <div ref={tree} tabIndex={-1} role="region" className="min-w-0 rounded-card border border-border bg-surface outline-none" aria-label="单据关系图">
    <RelationshipView key={documentKey(active)} record={active} onCenter={(node) => {
      tree.current?.focus({ preventScroll: true })
      setPath((current) => [...current, node])
    }} onBack={path.length > 1 ? () => {
      tree.current?.focus({ preventScroll: true })
      setPath((current) => current.slice(0, -1))
    } : undefined} />
  </div>
}

function RelationshipView({ record, onCenter, onBack }: { record: DocumentNode; onCenter: (node: DocumentNode) => void; onBack?: () => void }) {
  const [root, setRoot] = useState(record)
  const [branches, setBranches] = useState<Map<string, RelationshipBranch>>(new Map())
  const pending = useRef(new Map<string, AbortController>())
  const autoStarted = useRef(new Set<string>())
  const graph = useMemo(() => layoutDocumentRelationships(root, branches), [root, branches])

  const load = useCallback((node: DocumentNode, direction: DocumentDirection, page: number) => {
    const key = branchKey(node, direction)
    if (pending.current.has(key)) return
    const controller = new AbortController()
    pending.current.set(key, controller)
    setBranches((current) => new Map(current).set(key, { open: true, page, status: 'loading', items: current.get(key)?.items ?? [], hasMore: false }))
    void requestJson<DocumentRelationshipPage>(`/api/document-relationships/${node.kind}/${encodeURIComponent(node.id)}?direction=${direction}&page=${page}`, { signal: controller.signal })
      .then((result) => {
        if (controller.signal.aborted) return
        if (documentKey(node) === documentKey(record)) setRoot(result.root)
        setBranches((current) => new Map(current).set(key, {
          open: current.get(key)?.open ?? true, page, status: 'ready',
          items: page === 1 ? result.items : [...(current.get(key)?.items ?? []), ...result.items], hasMore: result.hasMore,
        }))
      })
      .catch(() => {
        if (controller.signal.aborted) return
        setBranches((current) => new Map(current).set(key, { ...current.get(key)!, status: 'error' }))
      })
      .finally(() => { if (pending.current.get(key) === controller) pending.current.delete(key) })
  }, [record])

  useEffect(() => {
    const requests = pending.current
    const started = autoStarted.current
    for (const direction of relationshipDirections) load(record, direction, 1)
    return () => {
      requests.forEach((controller) => controller.abort())
      requests.clear()
      started.clear()
    }
  }, [load, record])

  useEffect(() => {
    const loadingCount = Array.from(branches.values()).filter(({ status }) => status === 'loading').length
    const remaining = Math.min(10 - autoStarted.current.size, 4 - loadingCount)
    const candidates = graph.cards.filter(({ level }) => level !== 0 && Math.abs(level) < 3)
      .sort((left, right) => Math.abs(left.level) - Math.abs(right.level))
      .map(({ node, level }) => ({ node, direction: level < 0 ? 'upstream' as const : 'downstream' as const }))
      .filter(({ node, direction }) => !branches.has(branchKey(node, direction)) && !autoStarted.current.has(branchKey(node, direction)))
    for (const { node, direction } of candidates.slice(0, Math.max(0, remaining))) {
      autoStarted.current.add(branchKey(node, direction))
      load(node, direction, 1)
    }
  }, [branches, graph, load])

  function toggle(node: DocumentNode, direction: DocumentDirection) {
    const key = branchKey(node, direction)
    const branch = branches.get(key)
    if (!branch) load(node, direction, 1)
    else setBranches((current) => new Map(current).set(key, { ...current.get(key)!, open: !branch.open }))
  }

  const rootBranches = relationshipDirections.map((direction) => ({ direction, branch: branches.get(branchKey(root, direction)) }))
  const loading = !rootBranches.every(({ branch }) => branch && branch.status !== 'loading')
    || [...branches.values()].some(({ open, status }) => open && status === 'loading')
  const empty = rootBranches.every(({ branch }) => branch?.status === 'ready' && !branch.items.length)

  return <RelationshipCanvas graph={graph} onBack={onBack} loading={loading} footer={<>
    {empty && <span>暂无可查看的关联单据</span>}
    {rootBranches.map(({ direction, branch }) => branch?.status === 'error'
      ? <UiButton key={direction} size="sm" variant="warning" onClick={() => load(root, direction, branch.page)}>重试读取{directionLabel[direction]}</UiButton>
      : branch?.hasMore && <UiButton key={direction} size="sm" onClick={() => load(root, direction, branch.page + 1)}>更多{directionLabel[direction]}单据</UiButton>)}
  </>} renderCard={(card) => {
    const { node, level } = card
    const direction = level < 0 ? 'upstream' : 'downstream'
    const branch = branches.get(branchKey(node, direction))
    return <DocumentCard key={documentKey(node)} card={card} branch={branch} onCenter={onCenter} onToggle={() => toggle(node, direction)}
      onLoad={() => load(node, direction, branch?.status === 'error' ? branch.page : (branch?.page ?? 0) + 1)} />
  }} />
}

function DocumentCard({ card: { node, level, x, y }, branch, onCenter, onToggle, onLoad }: {
  card: RelationshipCard; branch: RelationshipBranch | undefined; onCenter: (node: DocumentNode) => void; onToggle: () => void; onLoad: () => void
}) {
  const center = level === 0
  const direction = level < 0 ? '上游' : '下游'
  const label = nodeLabel(node)
  const businessId = node.businessId || '编号未登记'
  const expandable = branch?.status !== 'ready' || branch.items.length > 0 || branch.hasMore
  return <article data-relationship-node={documentKey(node)} data-relationship-level={level} aria-label={`${documentKindLabels[node.kind]} ${businessId}`}
    className={`absolute flex flex-col justify-between rounded-card border bg-surface px-3 py-2 text-sm shadow-card ${center ? 'border-brand ring-2 ring-brand/20' : 'border-border-strong'}`}
    style={{ left: x, top: y, ...relationshipCard }}>
    <div className="flex items-center justify-between gap-1">
      <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${tones[node.kind]}`}>{documentKindLabels[node.kind]}</span>
      {center && <span className="text-xs font-semibold text-brand">关系中心</span>}
    </div>
    {center ? <span title={businessId} className="truncate font-semibold text-ink">{businessId}</span>
      : <button type="button" title={`以${label}为中心`} aria-label={`以${label}为中心`} onClick={() => onCenter(node)}
        className="w-fit max-w-full truncate rounded text-left font-semibold text-ink hover:text-brand hover:underline focus-visible:outline-2">{businessId}</button>}
    <div className="flex min-h-7 items-center justify-between gap-1 border-t border-border pt-1 text-xs font-medium">
      <AppRecordLink to={`${detailPaths[node.kind]}/${encodeURIComponent(node.kind === 'production' ? node.id : node.businessId || node.id)}`}
        className="rounded py-0.5 text-brand underline underline-offset-2" title={`${label}详情`}>详情</AppRecordLink>
      {!center && <span className="flex items-center gap-0.5">
        {branch?.open && branch.status === 'loading' ? <span className="text-muted">读取中</span>
          : branch?.open && branch.status === 'error' ? <button type="button" className="rounded px-1 py-0.5 text-danger hover:underline" onClick={onLoad} aria-label={`重试读取${label}的${direction}`}>重试</button>
            : expandable && <button type="button" onClick={onToggle} aria-expanded={branch?.open ?? false}
              aria-label={`${branch?.open ? '收起' : '展开'}${label}的${direction}`} className="inline-flex items-center rounded px-1 py-0.5 text-brand hover:bg-brand-surface">
              {branch?.open ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}{branch?.open ? '收起' : `查${direction}`}</button>}
        {branch?.open && branch.hasMore && <button type="button" onClick={onLoad} aria-label={`查看${label}的更多${direction}单据`} title={`更多${direction}单据`} className="rounded p-0.5 text-brand hover:bg-brand-surface"><Plus size={15} aria-hidden="true" /></button>}
      </span>}
    </div>
  </article>
}

type Graph = ReturnType<typeof layoutDocumentRelationships>

function RelationshipCanvas({ graph, loading, onBack, footer, renderCard }: {
  graph: Graph; loading: boolean; onBack?: () => void; footer: ReactNode; renderCard: (card: RelationshipCard) => ReactNode
}) {
  const viewport = useRef<HTMLDivElement>(null)
  const arrowId = useId()
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 })
  const [zoom, setZoom] = useState<number | 'fit' | 'auto'>('auto')
  const fit = Math.min(1, dimensions.width / graph.width, dimensions.height / graph.height)
  const scale = (zoom === 'fit' ? fit : zoom === 'auto' ? (fit >= 0.62 ? fit : 1) : zoom) || 1
  const width = Math.ceil(graph.width * scale)
  const height = Math.ceil(graph.height * scale)
  const offsetX = Math.max(0, (dimensions.width - width) / 2)
  const offsetY = Math.max(0, (dimensions.height - height) / 2)
  const center = graph.cards.find(({ level }) => level === 0)!
  const centerLeft = offsetX + (center.x + relationshipCard.width / 2) * scale
  const centerTop = offsetY + (center.y + relationshipCard.height / 2) * scale
  const previousCenter = useRef<{ left: number; top: number } | null>(null)
  const centerNext = useRef(true)
  const drag = useRef<{ pointer: number; x: number; y: number; left: number; top: number } | null>(null)
  const [dragging, setDragging] = useState(false)

  useLayoutEffect(() => {
    const element = viewport.current!
    function measure() { setDimensions({ width: element.clientWidth, height: element.clientHeight }) }
    measure()
    const resize = new ResizeObserver(measure)
    resize.observe(element)
    return () => resize.disconnect()
  }, [])

  useLayoutEffect(() => {
    const element = viewport.current!
    const previous = previousCenter.current
    if (centerNext.current || !previous) {
      element.scrollTo(centerLeft - dimensions.width / 2, centerTop - dimensions.height / 2)
      centerNext.current = false
    } else {
      element.scrollBy(centerLeft - previous.left, centerTop - previous.top)
    }
    previousCenter.current = { left: centerLeft, top: centerTop }
  }, [dimensions.width, dimensions.height, centerLeft, centerTop])

  function locateCenter() {
    viewport.current?.scrollTo(centerLeft - dimensions.width / 2, centerTop - dimensions.height / 2)
  }

  function changeZoom(next: number | 'fit') {
    centerNext.current = next === 'fit'
    setZoom(next)
  }

  function startDrag(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType !== 'mouse' || event.button !== 0 || (event.target as Element).closest('article,button,a')) return
    const element = event.currentTarget
    drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, left: element.scrollLeft, top: element.scrollTop }
    element.setPointerCapture(event.pointerId)
    setDragging(true)
  }

  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current
    if (start?.pointer !== event.pointerId) return
    event.currentTarget.scrollTo(start.left + start.x - event.clientX, start.top + start.y - event.clientY)
  }

  function stopDrag() { drag.current = null; setDragging(false) }

  return <>
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-border px-3 py-2">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium text-muted">
        <span>上游来源</span><span aria-hidden="true" className="text-brand">→</span><span>当前单据</span><span aria-hidden="true" className="text-brand">→</span><span>下游去向</span>
      </div>
      <div className="flex flex-wrap items-center gap-1" role="group" aria-label="画布工具">
        {onBack && <UiButton size="sm" icon={ArrowLeft} onClick={onBack}>返回上一单据</UiButton>}
        <UiButton size="sm" icon={Minus} aria-label="缩小" title="缩小" disabled={scale <= 0.25} onClick={() => changeZoom(Math.max(0.25, scale - 0.15))} />
        <span aria-label="缩放比例" className="min-w-10 text-center text-xs tabular-nums text-muted">{Math.round(scale * 100)}%</span>
        <UiButton size="sm" icon={Plus} aria-label="放大" title="放大" disabled={scale >= 1.5} onClick={() => changeZoom(Math.min(1.5, scale + 0.15))} />
        <UiButton size="sm" icon={Maximize} onClick={() => changeZoom('fit')}>全图</UiButton>
        <UiButton size="sm" icon={Focus} onClick={locateCenter}>定位</UiButton>
      </div>
    </div>
    <div ref={viewport} role="region" aria-label="关系画布" tabIndex={0} onPointerDown={startDrag} onPointerMove={moveDrag} onLostPointerCapture={stopDrag}
      data-relationship-canvas className={`relative h-[clamp(245px,52dvh,520px)] w-full overflow-auto overscroll-contain bg-[#f6faf9] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brand ${dragging ? 'cursor-grabbing select-none' : 'cursor-grab'}`}
      style={{ backgroundImage: 'radial-gradient(#ccdcd7 1px, transparent 1px)', backgroundSize: '16px 16px' }}>
      <div className="relative isolate overflow-hidden" style={{ width: Math.max(width, dimensions.width), height: Math.max(height, dimensions.height) }}>
        <div className="absolute origin-top-left" style={{ width: graph.width, height: graph.height, left: offsetX, top: offsetY, transform: `scale(${scale})` }}>
          <svg width={graph.width} height={graph.height} className="pointer-events-none absolute inset-0" aria-hidden="true">
            <defs><marker id={arrowId} markerWidth="7" markerHeight="7" refX="7" refY="4" viewBox="0 0 8 8" orient="auto"><path d="M 0 0 L 8 4 L 0 8 Z" fill="context-stroke" /></marker></defs>
            {graph.edges.map((edge) => <path key={edge.key} data-relationship-edge={edge.key} d={edge.path} fill="none"
              stroke={edge.outside ? '#a76a28' : '#528176'} strokeWidth="2" strokeDasharray={edge.outside ? '5 4' : undefined} markerEnd={`url(#${arrowId})`} />)}
          </svg>
          {graph.edges.map((edge) => {
            const text = edge.relations.map((relation) => documentRelationshipLabels[relation]).join('、')
            return <span key={edge.key} data-relationship-label={edge.key} title={text}
              className={`absolute max-w-36 -translate-x-1/2 -translate-y-1/2 truncate rounded-full border px-1.5 py-0.5 text-xs leading-4 ${edge.outside ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-[#d8e7e2] bg-[#f6faf9] text-[#365d53]'}`}
              style={{ left: edge.labelX, top: edge.labelY }}>{text}</span>
          })}
          {graph.cards.map(renderCard)}
        </div>
      </div>
    </div>
    <div className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1 border-t border-border px-3 py-1.5 text-xs text-muted" aria-live="polite">
      {loading ? <span>正在读取关联单据…</span> : <span>已显示 {graph.cards.length} 张单据 · {graph.edges.length} 条关系</span>}
      {graph.edges.some(({ outside }) => outside) && <span>虚线表示跨层或回连</span>}
      {footer}
    </div>
  </>
}
