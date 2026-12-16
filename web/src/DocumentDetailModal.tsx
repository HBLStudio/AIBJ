import { lazy, Suspense, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft, ChevronLeft, ChevronRight, ExternalLink, Flame, Maximize2, Minimize2, X } from 'lucide-react'
import { documentKindLabels, type DocumentKind, type DocumentNode } from '../../shared/document-relationships'
import { isMobileProductionClient } from '../../shared/production-media'
import { AsyncLoadBoundary } from './AsyncLoadBoundary'
import { ConfirmDialog } from './ConfirmDialog'
import { resolveDocumentDetailPermissions, useDocumentDetailAccess } from './documentDetailAccessContext'
import { documentKindVisuals } from './documentKindStyles'
import { UiButton } from './UiButton'
import { useNewQuoteDialogFocus } from './useNewQuoteDialogFocus'
import { WorkspaceLoading } from './WorkspaceLoading'

const QuoteDetailPage = lazy(() => import('./QuoteDetailPage').then(({ QuoteDetailPage: page }) => ({ default: page })))
const LaborDetailPage = lazy(() => import('./LaborDetailPage').then(({ LaborDetailPage: page }) => ({ default: page })))
const ContractDetailPage = lazy(() => import('./ContractDetailPage').then(({ ContractDetailPage: page }) => ({ default: page })))
const ProductionDetailPage = lazy(() => import('./ProductionDetailPage').then(({ ProductionDetailPage: page }) => ({ default: page })))

const externalDetailBase: Record<DocumentKind, string> = {
  quotation: '/quotes',
  production: '/production-orders',
  labor: '/labor-fee',
  contract: '/supplier-contracts',
}

function detailTargetId(record: DocumentNode) {
  return record.kind === 'production' ? record.id : (record.businessId || record.id)
}

function externalDetailHref(record: DocumentNode, resolvedId: string | null) {
  if (record.kind === 'production') {
    const mobile = typeof navigator !== 'undefined' && isMobileProductionClient(navigator.userAgent, navigator.platform, navigator.maxTouchPoints)
    if (!mobile) return null
    return `${externalDetailBase.production}/${encodeURIComponent(record.id)}`
  }
  const key = resolvedId || record.businessId || record.id
  return `${externalDetailBase[record.kind]}/${encodeURIComponent(key)}`
}

export function DocumentDetailModal({
  record,
  onClose,
  onSwitchRecord,
  onMutated,
  listNavigation,
}: {
  record: DocumentNode
  onClose: () => void
  onSwitchRecord?: (next: DocumentNode) => void
  onMutated?: () => void
  listNavigation?: { index: number; total: number; step: (direction: -1 | 1) => void }
}) {
  const access = useDocumentDetailAccess()
  const permissions = useMemo(() => resolveDocumentDetailPermissions(access, record.kind), [access, record.kind])
  const [resolvedRecordId, setResolvedRecordId] = useState<string | null>(record.businessId)
  const [resolvedSku, setResolvedSku] = useState<string | null>(record.sku?.trim() || null)
  const [urgent, setUrgent] = useState(false)
  const [maximized, setMaximized] = useState(false)
  const [productionTools, setProductionTools] = useState<HTMLSpanElement | null>(null)
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [pendingExit, setPendingExit] = useState<-1 | 0 | 1 | null>(null)
  const dialogRef = useRef<HTMLElement>(null)
  const backdropDownRef = useRef(false)
  const titleId = useId()

  useLayoutEffect(() => {
    setResolvedRecordId(record.businessId)
    setResolvedSku(record.sku?.trim() || null)
    setUrgent(false)
    setDirty(false)
    setPendingExit(null)
  }, [record.kind, record.id, record.businessId, record.sku])

  const returnLabel = listNavigation ? '返回生产列表' : '返回单据关系'
  const leave = (direction: -1 | 0 | 1) => {
    if (direction === 0) onClose()
    else listNavigation?.step(direction)
  }
  const requestExit = (direction: -1 | 0 | 1) => {
    if (busy) return
    if (dirty) setPendingExit(direction)
    else leave(direction)
  }
  const requestClose = () => requestExit(0)

  useNewQuoteDialogFocus(dialogRef, busy, requestClose)

  useEffect(() => {
    const elements = [document.documentElement, document.body]
    const previous = elements.map((element) => ({ overflow: element.style.overflow, overscroll: element.style.overscrollBehavior }))
    elements.forEach((element) => {
      element.style.overflow = 'hidden'
      element.style.overscrollBehavior = 'none'
    })
    return () => {
      elements.forEach((element, index) => {
        element.style.overflow = previous[index]!.overflow
        element.style.overscrollBehavior = previous[index]!.overscroll
      })
    }
  }, [])

  const handleRecordIdChange = useCallback((nextId: string | null) => {
    setResolvedRecordId(nextId || record.businessId)
  }, [record.businessId])

  const handleSkuChange = useCallback((nextSku: string | null) => {
    setResolvedSku(nextSku?.trim() || record.sku?.trim() || null)
  }, [record.sku])

  const handleEmbeddedDeleted = useCallback(() => {
    onMutated?.()
    onClose()
  }, [onClose, onMutated])

  const handleOpenEmbeddedLabor = useCallback((nextId: string) => {
    onMutated?.()
    onSwitchRecord?.({ kind: 'labor', id: nextId, businessId: null, sku: null })
  }, [onMutated, onSwitchRecord])

  const visual = documentKindVisuals[record.kind]
  const KindIcon = visual.icon
  const targetId = detailTargetId(record)
  const displayId = resolvedRecordId || record.businessId || record.id
  const displaySku = resolvedSku || record.sku?.trim() || ''
  const externalHref = externalDetailHref(record, resolvedRecordId)
  const detailKey = `${access.workspaceViewKey}:${record.kind}:${record.id}`

  return createPortal(
    <>
      <div
        data-document-detail-overlay
        data-maximized={maximized || undefined}
        className="ui-overlay fixed inset-0 z-[48] grid place-items-center bg-[#122420]/50 p-1.5 backdrop-blur-[1.5px] sm:p-3 lg:p-4"
        role="presentation"
        onMouseDown={(event) => {
          event.stopPropagation()
          backdropDownRef.current = event.target === event.currentTarget
        }}
        onClick={(event) => {
          event.stopPropagation()
          const shouldClose = backdropDownRef.current && event.target === event.currentTarget
          backdropDownRef.current = false
          if (shouldClose) requestClose()
        }}
        onDoubleClick={(event) => event.stopPropagation()}
      >
        <section
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          tabIndex={-1}
          data-document-detail-dialog={`${record.kind}/${record.id}`}
          className="flex h-[min(94dvh,960px)] w-[min(1480px,calc(100vw-12px))] flex-col overflow-hidden rounded-panel border border-border-strong bg-canvas shadow-[0_24px_64px_-12px_rgba(15,35,30,0.38)] outline-none sm:w-[min(1480px,calc(100vw-24px))]"
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
        >
          <div aria-hidden="true" className={`h-1 w-full shrink-0 ${visual.dot}`} />
          <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-surface px-3 py-2.5 sm:px-5">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
              <UiButton size="sm" icon={ArrowLeft} data-dialog-initial-focus disabled={busy} onClick={requestClose}>
                {returnLabel}
              </UiButton>
              <span className={`inline-flex shrink-0 items-center gap-1 rounded-control px-2 py-0.5 text-xs font-semibold ${visual.badge}`}>
                <KindIcon size={13} aria-hidden="true" />
                {documentKindLabels[record.kind]}
              </span>
              <h2 id={titleId} className="min-w-0 truncate text-sm font-bold text-ink sm:text-base" title={displayId}>
                {displayId}
              </h2>
              {displaySku && (
                <span
                  data-document-detail-sku
                  title={`SKU: ${displaySku}`}
                  className="inline-flex max-w-[180px] items-center gap-1 truncate rounded-control border border-border bg-surface-muted px-2 py-0.5 text-xs font-medium text-text sm:max-w-[280px]"
                >
                  <span className="shrink-0 text-[10px] font-semibold text-muted">SKU</span>
                  <span className="truncate">{displaySku}</span>
                </span>
              )}
              {urgent && (
                <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-danger-surface px-2 py-0.5 text-xs font-semibold text-danger">
                  <Flame size={12} aria-hidden="true" />加急
                </span>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {record.kind === 'production' && <span ref={setProductionTools} className="contents" />}
              {listNavigation && <div role="group" aria-label="本页生产单" className="flex items-center gap-1.5">
                <UiButton size="sm" icon={ChevronLeft} disabled={busy || listNavigation.index === 0} onClick={() => requestExit(-1)}>上一单</UiButton>
                <span aria-live="polite" className="px-1 text-xs tabular-nums text-muted">本页 {listNavigation.index + 1} / {listNavigation.total}</span>
                <UiButton size="sm" disabled={busy || listNavigation.index + 1 >= listNavigation.total} onClick={() => requestExit(1)}>下一单<ChevronRight size={14} aria-hidden="true" /></UiButton>
              </div>}
              {externalHref && (
                <a
                  href={externalHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="在新标签页打开完整详情"
                  className="inline-flex h-8 items-center gap-1 rounded-control border border-border bg-surface px-2.5 text-xs font-medium text-muted transition-colors hover:border-border-strong hover:text-brand focus-visible:outline-2 focus-visible:outline-brand"
                >
                  <ExternalLink size={14} aria-hidden="true" />
                  <span className="hidden sm:inline">新标签页</span>
                </a>
              )}
              <UiButton size="sm" aria-label={maximized ? '还原详情窗口' : '最大化详情窗口'} title={maximized ? '还原详情窗口' : '最大化详情窗口'} onClick={() => setMaximized(value => !value)}>
                {maximized ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
              </UiButton>
              <UiButton size="sm" aria-label="关闭详情弹窗" title={'关闭并' + returnLabel} disabled={busy} onClick={requestClose}>
                <X size={16} />
              </UiButton>
            </div>
          </header>
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-2.5 sm:p-4">
            <AsyncLoadBoundary>
              <Suspense fallback={<WorkspaceLoading />}>
                {record.kind === 'quotation' && (
                  <QuoteDetailPage
                    key={detailKey}
                    recordId={targetId}
                    embedded
                    onRecordIdChange={handleRecordIdChange}
                    onSkuChange={handleSkuChange}
                    onUrgentChange={setUrgent}
                    onDirtyChange={setDirty}
                    canConfigureReferenceTables={permissions.canConfigureReferenceTables}
                    workflowRoles={permissions.actingRoles}
                    workflowEnabled={permissions.workflowEnabled}
                    canEditDescription={permissions.canEditDescription}
                  />
                )}
                {record.kind === 'labor' && (
                  <LaborDetailPage
                    key={detailKey}
                    recordId={targetId}
                    embedded
                    onRecordIdChange={handleRecordIdChange}
                    onSkuChange={handleSkuChange}
                    onUrgentChange={setUrgent}
                    onDirtyChange={setDirty}
                    onOpenEmbeddedRecord={handleOpenEmbeddedLabor}
                    canEdit={permissions.canEditLabor}
                    roleCodes={permissions.actingRoles}
                    currentUnionId={permissions.actingUnionId}
                  />
                )}
                {record.kind === 'contract' && (
                  <ContractDetailPage
                    key={detailKey}
                    recordId={targetId}
                    embedded
                    onRecordIdChange={handleRecordIdChange}
                    onSkuChange={handleSkuChange}
                    onDirtyChange={setDirty}
                  />
                )}
                {record.kind === 'production' && (
                  <ProductionDetailPage
                    key={detailKey}
                    recordId={targetId}
                    embedded
                    onRecordIdChange={handleRecordIdChange}
                    onSkuChange={handleSkuChange}
                    onDirtyChange={setDirty}
                    onCloseEmbedded={handleEmbeddedDeleted}
                    toolsHost={productionTools}
                    onBusyChange={setBusy}
                    onSaved={listNavigation ? onMutated : undefined}
                    canEditFields={permissions.canEditProductionFields}
                    canSalesAct={permissions.canSalesActProduction}
                    canFollowAct={permissions.canFollowActProduction}
                    canCloseAct={permissions.canReviewProductionClose}
                    canComment={permissions.canCommentProduction}
                  />
                )}
              </Suspense>
            </AsyncLoadBoundary>
          </div>
        </section>
      </div>
      {pendingExit !== null && (
        <ConfirmDialog
          title="有未保存的修改"
          message={`${pendingExit ? '切换生产单' : returnLabel}后，尚未保存的内容将丢失。`}
          cancelLabel="继续编辑"
          confirmLabel={pendingExit ? '放弃并切换' : '仍要返回'}
          busy={busy}
          variant="danger"
          onCancel={() => setPendingExit(null)}
          onConfirm={() => {
            setPendingExit(null)
            leave(pendingExit)
          }}
        />
      )}
    </>,
    document.body,
  )
}
