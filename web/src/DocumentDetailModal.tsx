import { lazy, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft, ExternalLink, Flame, X } from 'lucide-react'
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
}: {
  record: DocumentNode
  onClose: () => void
  onSwitchRecord?: (next: DocumentNode) => void
  onMutated?: () => void
}) {
  const access = useDocumentDetailAccess()
  const permissions = useMemo(() => resolveDocumentDetailPermissions(access, record.kind), [access, record.kind])
  const [resolvedRecordId, setResolvedRecordId] = useState<string | null>(record.businessId)
  const [resolvedSku, setResolvedSku] = useState<string | null>(record.sku?.trim() || null)
  const [urgent, setUrgent] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false)
  const dialogRef = useRef<HTMLElement>(null)
  const backdropDownRef = useRef(false)
  const titleId = useId()

  useEffect(() => {
    setResolvedRecordId(record.businessId)
    setResolvedSku(record.sku?.trim() || null)
    setUrgent(false)
    setDirty(false)
    setConfirmCloseOpen(false)
  }, [record.kind, record.id, record.businessId, record.sku])

  const requestClose = useCallback(() => {
    if (dirty) {
      setConfirmCloseOpen(true)
      return
    }
    onClose()
  }, [dirty, onClose])

  useNewQuoteDialogFocus(dialogRef, false, requestClose)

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
              <UiButton size="sm" icon={ArrowLeft} data-dialog-initial-focus onClick={requestClose}>
                返回单据关系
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
              <UiButton size="sm" aria-label="关闭详情弹窗" title="关闭并返回单据关系" onClick={requestClose}>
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
      {confirmCloseOpen && (
        <ConfirmDialog
          title="有未保存的修改"
          message="返回单据关系后，尚未保存的内容将丢失。"
          cancelLabel="继续编辑"
          confirmLabel="仍要返回"
          variant="danger"
          onCancel={() => setConfirmCloseOpen(false)}
          onConfirm={() => {
            setConfirmCloseOpen(false)
            onClose()
          }}
        />
      )}
    </>,
    document.body,
  )
}
