import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { ArrowLeft, Focus, Maximize, Minus, Plus } from 'lucide-react'
import {
  documentKindLabels, documentRelationshipLabels, type DocumentKind, type DocumentNode, type DocumentRelationshipGraph,
} from '../../shared/document-relationships'
import { AppRecordLink } from './AppRecordLink'
import { requestJson } from './apiClient'
import { documentKey, layoutDocumentRelationships, relationshipCard, type RelationshipCard } from './documentRelationshipLayout'
import { UiButton } from './UiButton'

const detailPaths: Record<DocumentKind, string> = {
  quotation: '/quotes', production: '/production-orders', labor: '/labor-fee', contract: '/supplier-contracts',
}
const tones: Record<DocumentKind, string> = {
  quotation: 'bg-indigo-50 text-indigo-800', production: 'bg-emerald-50 text-emerald-800',
  labor: 'bg-amber-50 text-amber-900', contract: 'bg-sky-50 text-sky-800',
}
const nodeLabel = (node: DocumentNode) => node.businessId || documentKindLabels[node.kind]

export function DocumentRelationshipTree({ record }: { record: DocumentNode }) {
  return <DocumentRelationshipView key={documentKey(record)} record={record} />
}

function DocumentRelationshipView({ record }: { record: DocumentNode }) {
  const [result, setResult] = useState<DocumentRelationshipGraph | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [path, setPath] = useState<DocumentNode[]>([])
  const tree = useRef<HTMLDivElement>(null)
  const active = path.at(-1) ?? result?.root ?? record
  const layout = useMemo(() => result ? layoutDocumentRelationships(result, active) : null, [result, active])
  const { kind, id } = record
  useEffect(() => {
    const controller = new AbortController()
    void requestJson<DocumentRelationshipGraph>(`/api/document-relationships/${kind}/${encodeURIComponent(id)}/graph`, { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setResult(data) })
      .catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => controller.abort()
  }, [kind, id, attempt])

  return <div ref={tree} tabIndex={-1} role="region" className="min-w-0 rounded-card border border-border bg-surface outline-none" aria-label="单据关系图">
    {layout ? <RelationshipCanvas key={documentKey(active)} graph={layout} onBack={path.length > 0 ? () => {
      tree.current?.focus({ preventScroll: true })
      setPath((current) => current.slice(0, -1))
    } : undefined} renderCard={(card) => <DocumentCard key={documentKey(card.node)} card={card} onCenter={(node) => {
      tree.current?.focus({ preventScroll: true })
      setPath((current) => [...current, node])
    }} />} /> : <div className="flex min-h-40 flex-wrap items-center justify-center gap-3 p-4 text-sm text-muted" role="status">
      {failed ? <>关联单据暂时无法读取。<UiButton size="sm" variant="warning" onClick={() => { setFailed(false); setAttempt((value) => value + 1) }}>重新读取</UiButton></> : '正在读取关联单据…'}
    </div>}
  </div>
}

function DocumentCard({ card: { node, level, x, y }, onCenter }: { card: RelationshipCard; onCenter: (node: DocumentNode) => void }) {
  const center = level === 0
  const label = nodeLabel(node)
  const businessId = node.businessId || '编号未登记'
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
    </div>
  </article>
}

type Graph = ReturnType<typeof layoutDocumentRelationships>
const minimumScale = 0.04
const maximumScale = 2

function RelationshipCanvas({ graph, onBack, renderCard }: {
  graph: Graph; onBack?: () => void; renderCard: (card: RelationshipCard) => ReactNode
}) {
  const viewport = useRef<HTMLDivElement>(null)
  const arrowId = useId()
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 })
  const [zoom, setZoom] = useState<number | 'fit'>('fit')
  const fit = Math.min(1, dimensions.width / graph.width, dimensions.height / graph.height) || 1
  const scale = zoom === 'fit' ? fit : zoom
  const width = graph.width * scale
  const height = graph.height * scale
  const insetX = zoom === 'fit' ? Math.max(0, (dimensions.width - width) / 2) : dimensions.width / 2
  const insetY = zoom === 'fit' ? Math.max(0, (dimensions.height - height) / 2) : dimensions.height / 2
  const lowerScale = Math.min(minimumScale, fit)
  const center = graph.cards.find(({ level }) => level === 0)!
  const anchor = useRef<{ x: number; y: number; clientX: number; clientY: number } | null>(null)
  const drag = useRef<{ pointer: number; x: number; y: number; left: number; top: number } | null>(null)
  const [dragging, setDragging] = useState(false)

  useLayoutEffect(() => {
    const element = viewport.current!
    function measure() {
      const bounds = element.getBoundingClientRect()
      const width = Math.floor(bounds.width)
      const height = Math.floor(bounds.height)
      setDimensions((current) => current.width === width && current.height === height ? current : { width, height })
    }
    measure()
    const resize = new ResizeObserver(measure)
    resize.observe(element)
    return () => resize.disconnect()
  }, [])

  useLayoutEffect(() => {
    const element = viewport.current!
    const point = anchor.current
    if (point) {
      element.scrollTo({ left: insetX + point.x * scale - point.clientX, top: insetY + point.y * scale - point.clientY, behavior: 'instant' })
      anchor.current = null
    } else if (zoom === 'fit') element.scrollTo({ left: 0, top: 0, behavior: 'instant' })
  }, [insetX, insetY, scale, zoom])

  const zoomAt = useCallback((ratio: number, clientX: number, clientY: number) => {
    const element = viewport.current!
    const next = Math.min(maximumScale, Math.max(lowerScale, scale * ratio))
    if (next === scale) return
    anchor.current = {
      x: (element.scrollLeft + clientX - insetX) / scale,
      y: (element.scrollTop + clientY - insetY) / scale,
      clientX, clientY,
    }
    setZoom(next)
  }, [insetX, insetY, lowerScale, scale])

  useLayoutEffect(() => {
    const element = viewport.current!
    function onWheel(event: WheelEvent) {
      if (!event.deltaY) return
      const bounds = element.getBoundingClientRect()
      const clientX = event.clientX - bounds.left
      const clientY = event.clientY - bounds.top
      if (clientX >= element.clientWidth || clientY >= element.clientHeight) return
      event.preventDefault()
      const units = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientHeight : 1
      const displacement = Math.max(-180, Math.min(180, event.deltaY * units))
      flushSync(() => zoomAt(Math.exp(-displacement * 0.002), clientX, clientY))
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => element.removeEventListener('wheel', onWheel)
  }, [zoomAt])

  function zoomFromCenter(ratio: number) {
    const element = viewport.current!
    zoomAt(ratio, element.clientWidth / 2, element.clientHeight / 2)
  }

  function locateCenter() {
    const element = viewport.current!
    const centerX = center.x + relationshipCard.width / 2
    const centerY = center.y + relationshipCard.height / 2
    if (zoom === 'fit') {
      anchor.current = { x: centerX, y: centerY, clientX: element.clientWidth / 2, clientY: element.clientHeight / 2 }
      setZoom(Math.max(1, scale))
    } else {
      element.scrollTo({ left: insetX + centerX * scale - element.clientWidth / 2, top: insetY + centerY * scale - element.clientHeight / 2, behavior: 'instant' })
    }
  }

  function startDrag(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType !== 'mouse' || event.button !== 0 || (event.target as Element).closest('article,button,a')) return
    const element = viewport.current!
    drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, left: element.scrollLeft, top: element.scrollTop }
    event.currentTarget.setPointerCapture(event.pointerId)
    setDragging(true)
  }

  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current
    if (start?.pointer !== event.pointerId) return
    viewport.current?.scrollTo({ left: start.left + start.x - event.clientX, top: start.top + start.y - event.clientY, behavior: 'instant' })
  }

  function stopDrag() { drag.current = null; setDragging(false) }

  return <>
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-border px-3 py-2">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium text-muted">
        <span>上游来源</span><span aria-hidden="true" className="text-brand">→</span><span>当前单据</span><span aria-hidden="true" className="text-brand">→</span><span>下游去向</span>
      </div>
      <div className="flex flex-wrap items-center gap-1" role="group" aria-label="画布工具">
        {onBack && <UiButton size="sm" icon={ArrowLeft} onClick={onBack}>返回上一单据</UiButton>}
        <UiButton size="sm" icon={Minus} aria-label="缩小" title="缩小" disabled={scale <= lowerScale} onClick={() => zoomFromCenter(1 / 1.2)} />
        <span aria-label="缩放比例" className="min-w-10 text-center text-xs tabular-nums text-muted">{Math.round(scale * 100)}%</span>
        <UiButton size="sm" icon={Plus} aria-label="放大" title="放大" disabled={scale >= maximumScale} onClick={() => zoomFromCenter(1.2)} />
        <UiButton size="sm" icon={Maximize} onClick={() => setZoom('fit')}>全图</UiButton>
        <UiButton size="sm" icon={Focus} onClick={locateCenter}>定位</UiButton>
      </div>
    </div>
    <div ref={viewport} role="region" aria-label="关系画布" tabIndex={0}
      data-relationship-canvas className={`relative h-[clamp(245px,52dvh,520px)] w-full overscroll-contain bg-[#f6faf9] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brand ${zoom === 'fit' ? 'overflow-hidden' : 'overflow-auto'}`}>
      <div className={`relative isolate overflow-hidden ${dragging ? 'cursor-grabbing select-none' : 'cursor-grab'}`}
        onPointerDown={startDrag} onPointerMove={moveDrag} onLostPointerCapture={stopDrag}
        style={{ width: Math.round(width + 2 * insetX), height: Math.round(height + 2 * insetY), backgroundImage: 'radial-gradient(#ccdcd7 1px, transparent 1px)', backgroundSize: '16px 16px' }}>
        <div className="absolute origin-top-left" style={{ width: graph.width, height: graph.height, left: insetX, top: insetY, transform: `scale(${scale})` }}>
          <GraphContent graph={graph} arrowId={arrowId} renderCard={renderCard} />
        </div>
      </div>
    </div>
    <div className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1 border-t border-border px-3 py-1.5 text-xs text-muted" aria-live="polite">
      <span>已显示 {graph.cards.length} 张单据 · {graph.edges.length} 条关系</span>
      {graph.edges.some(({ outside }) => outside) && <span>虚线表示跨层或回连</span>}
      {!graph.edges.length && <span>暂无可查看的关联单据</span>}
    </div>
  </>
}

const GraphContent = memo(function GraphContent({ graph, arrowId, renderCard }: {
  graph: Graph; arrowId: string; renderCard: (card: RelationshipCard) => ReactNode
}) {
  return <>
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
  </>
})
