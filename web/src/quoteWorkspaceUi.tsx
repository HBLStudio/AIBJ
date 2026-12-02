import type { LucideIcon } from 'lucide-react'
import { Gem } from 'lucide-react'
import type { QuoteRow } from './quoteTypes'
import { WorkspaceStatusCell } from './WorkspaceStatusCell'
import { PersonBadge } from './PersonBadge'
import { formatBeijingDateTime } from './dateTime'
import { QuoteListProductThumb } from './QuoteListProductThumb'
import { QuoteCadPreview } from './QuoteCadPreview'
import { QuoteLegacySystemIdLink } from './QuoteLegacySystemIdLink'
import { QuoteMaterialStyleCell, formatQuoteListMoney, formatQuoteListNumber, type QuoteColumnId } from './QuoteListControls'
import { QuoteWorkflowProgressBar } from './QuoteWorkflowProgressBar'
import { HighlightedText } from './SearchHighlight'

export { downloadBlob } from './downloadFile'

export function StatCard({
  label,
  value,
  icon: Icon,
  selected = false,
  onClick,
}: {
  label: string
  value: string | number
  icon: typeof Gem | LucideIcon
  selected?: boolean
  onClick?: () => void
}) {
  const content = (
    <>
      <span className="grid size-8 place-items-center rounded-control bg-brand-surface text-brand"><Icon size={17} /></span>
      <strong className="mt-3 block text-[26px] font-semibold leading-none tabular-nums text-ink-strong">{value}</strong>
      <span className="mt-1.5 block text-[13px] text-muted">{label}</span>
    </>
  )
  const className = `min-h-[104px] rounded-card border p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 ${selected ? 'border-brand bg-brand-surface shadow-card' : 'border-border bg-surface hover:border-border-strong hover:bg-surface-muted'}`
  return onClick ? <button type="button" aria-pressed={selected} onClick={onClick} className={className}>{content}</button> : <div className={className}>{content}</div>
}

export function renderQuoteCell(columnId: QuoteColumnId, quote: QuoteRow, nowMs: number) {
  if (columnId === 'image') return <QuoteListProductThumb quote={quote} nowMs={nowMs} />
  if (columnId === 'cadImages') return <QuoteCadPreview images={quote.cadImages} thumbnail />
  if (columnId === 'materialStyle') return <QuoteMaterialStyleCell material={quote.material} style={quote.style} />
  if (columnId === 'sku') {
    const text = quote.sku?.trim() ?? ''
    return <span className="block truncate text-center" title={text || undefined}>{text ? <HighlightedText text={text} field="sku" /> : '未填写'}</span>
  }
  if (columnId === 'legacySystemId') return <QuoteLegacySystemIdLink id={quote.legacySystemId} url={quote.legacyQuoteUrl} highlightField="legacySystemId" />
  if (columnId === 'description') {
    return <p className="line-clamp-3 whitespace-normal leading-5" title={quote.description}>{quote.description ? <HighlightedText text={quote.description} field="description" snippet /> : '未填写'}</p>
  }
  if (columnId === 'customer') return quote.customer ? <HighlightedText text={quote.customer} field="customer" /> : '未填写'
  if (columnId === 'status') return <WorkspaceStatusCell workflow={quote.status} order={quote.orderStatus} />
  if (columnId === 'salesperson') return quote.salesperson ? <PersonBadge person={{ name: quote.salesperson, unionId: quote.salespersonUnionId, avatarUrl: quote.salespersonAvatarUrl }} highlightField="salesperson" /> : <span className="text-[#607078]">未分配</span>
  if (columnId === 'quoter') return quote.quoter ? <PersonBadge person={{ name: quote.quoter, unionId: quote.quoterUnionId, avatarUrl: quote.quoterAvatarUrl }} highlightField="quoter" /> : <span className="text-[#607078]">未分配</span>
  if (columnId === 'progress') return (
    <QuoteWorkflowProgressBar
      status={quote.status}
      submittedAt={quote.submittedAt}
      reviewSubmittedAt={quote.reviewSubmittedAt}
      approvedAt={quote.approvedAt}
      returnedAt={quote.returnedAt}
      createdBy={{ name: quote.salesperson, unionId: quote.salespersonUnionId, avatarUrl: quote.salespersonAvatarUrl }}
      submittedBy={{ name: quote.submittedByName, unionId: quote.submittedByUnionId, avatarUrl: quote.submittedByAvatarUrl }}
      approvedBy={{ name: quote.approvedByName, unionId: quote.approvedByUnionId, avatarUrl: quote.approvedByAvatarUrl }}
      returnedBy={{ name: quote.returnedByName, unionId: quote.returnedByUnionId, avatarUrl: quote.returnedByAvatarUrl }}
      quoter={{ name: quote.quoter, unionId: quote.quoterUnionId, avatarUrl: quote.quoterAvatarUrl }}
    />
  )
  if (columnId === 'submittedAt') return <span className="whitespace-nowrap">{formatBeijingDateTime(quote.submittedAt) || '—'}</span>
  if (columnId === 'reviewSubmittedAt') return <span className="whitespace-nowrap">{formatBeijingDateTime(quote.reviewSubmittedAt) || '—'}</span>
  if (columnId === 'approvedAt') return <span className="whitespace-nowrap">{formatBeijingDateTime(quote.approvedAt) || '未通过'}</span>
  if (columnId === 'totalWeight') return formatQuoteListNumber(quote.totalWeight)
  if (columnId === 'metalPrice') {
    return <span className="whitespace-nowrap tabular-nums">{formatQuoteListMoney(quote.metalPrice?.goldPrice ?? quote.metalPrice?.silverPrice)}</span>
  }
  if (columnId === 'purchaseCost') return <span className="whitespace-nowrap tabular-nums">{formatQuoteListMoney(quote.purchaseCost)}</span>
  if (columnId === 'designFees') {
    return <span className="whitespace-nowrap tabular-nums">{formatQuoteListMoney(quote.designFees?.plateFee ?? quote.designFees?.drawingFee)}</span>
  }
  return quote[columnId] || '未填写'
}
