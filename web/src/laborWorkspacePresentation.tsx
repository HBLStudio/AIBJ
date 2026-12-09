import { Gem } from 'lucide-react'
import { AppRecordLink } from './AppRecordLink'
import { formatBeijingDateTime } from './dateTime'
import { bindImageHover, useImagePreview } from './ImagePreview'
import { ListUrgentMark } from './ListUrgentMark'
import { PersonBadge } from './PersonBadge'
import { WorkspaceStatusCell } from './WorkspaceStatusCell'
import { DataWorkspaceSelectTag } from './DataWorkspaceSelectTag'
import { QuoteMaterialStyleCell } from './QuoteListControls'
import { LegacyRecordLink } from './LegacyRecordLink'
import { laborIsUrgent } from '../../shared/labor-actions'
import { formatLaborAmount, laborRecordKey, type LaborListRecord } from './laborTypes'
import { DisplayImage } from './DisplayImage'
import { HighlightedText } from './SearchHighlight'
import { displayLaborStatus } from '../../shared/workspace-status-labels'

export const laborActionLabels = {
  submit_review: '提交审核',
  urgent: '加急',
  withdraw_review: '撤回提交',
  withdraw_approval: '撤销通过',
  approve: '审核通过',
  return: '退回报价员',
  return_to_follower: '退回跟单',
  update_labor: '更新工费',
  increase_labor: '涨价工费',
} as const

export const batchReasonCopy = {
  return: { title: '退回报价员', message: '请填写退回原因后再继续。', confirmLabel: '退回报价员' },
  return_to_follower: { title: '退回跟单', message: '请填写退回跟单原因后再继续。', confirmLabel: '退回跟单' },
} as const

export type LaborBatchReasonAction = keyof typeof batchReasonCopy

function LaborListThumb({ record }: { record: LaborListRecord }) {
  const preview = useImagePreview()
  const urgent = laborIsUrgent(record.laborStatus, record.urgentAt)
  const name = `${record.sku || '工费记录'} 产品图`
  const image = record.image ? { url: record.image, name } : null
  return (
    <div className="mx-auto w-14">
      <div data-labor-list-thumb className="relative grid size-14 place-items-center overflow-hidden rounded-md bg-brand-surface text-brand">
        {image ? (
          <button type="button" aria-label={`放大查看 ${record.sku || record.businessId || record.feishuRecordId} 产品图`} onClick={(event) => { event.stopPropagation(); preview.open(image) }} {...bindImageHover(preview, image)} className="size-full cursor-zoom-in">
            <DisplayImage src={image.url} size="thumb" alt={name} loading="lazy" decoding="async" className="size-full object-cover" />
          </button>
        ) : <Gem size={24} />}
        {urgent ? <ListUrgentMark /> : null}
      </div>
    </div>
  )
}

export function displayValue(field: string, record: LaborListRecord) {
  const detailHref = `/labor-fee/${encodeURIComponent(laborRecordKey(record))}`
  if (field === 'image') return <LaborListThumb record={record} />
  if (field === 'materialStyle') return <QuoteMaterialStyleCell material={record.material} style={record.style} />
  if (field === 'sku') return <span className="block truncate" title={record.sku ?? undefined}>{record.sku ? <HighlightedText text={record.sku} field="sku" /> : '未填写'}</span>
  if (field === 'productionRequirements') {
    return <p className="line-clamp-3 whitespace-normal leading-5" title={record.productionRequirements ?? undefined}>{record.productionRequirements ? <HighlightedText text={record.productionRequirements} field="productionRequirements" snippet /> : '未填写'}</p>
  }
  if (field === 'relatedQuoteId') {
    const relatedText = record.relatedQuoteBusinessId ?? record.relatedQuoteId
    return record.relatedQuoteId ? <AppRecordLink to={`/quotes/${encodeURIComponent(relatedText!)}`} className="max-w-full truncate font-mono text-xs text-brand underline decoration-border-strong underline-offset-2 hover:text-brand-hover" title={`打开报价 ${record.relatedQuoteId}`}><HighlightedText text={relatedText} field="relatedQuoteId" /></AppRecordLink> : <span className="text-muted">—</span>
  }
  if (field === 'legacyLaborId') return <LegacyRecordLink id={record.legacyLaborId} url={record.legacyLaborUrl} recordType="工费" highlightField="legacyLaborId" className="font-mono text-xs text-brand underline decoration-border-strong underline-offset-2 hover:text-brand-hover" />
  if (field === 'supplier') return record.supplierName ? <HighlightedText text={record.supplierName} field="supplier" /> : '未填写'
  if (field === 'supplierNotes') return <p className="line-clamp-3 whitespace-pre-line break-words text-left leading-5" title={record.supplierNotes || undefined}>{record.supplierNotes ? <HighlightedText text={record.supplierNotes} field="supplierNotes" snippet /> : '未填写'}</p>
  if (field === 'quantity') return record.quantity || '未填写'
  if (field === 'orderType') return record.orderType ? <DataWorkspaceSelectTag value={record.orderType} highlightField="orderType" /> : '未填写'
  if (field === 'laborType') return record.laborType ? <DataWorkspaceSelectTag value={record.laborType} /> : '未填写'
  if (field === 'laborStatus') return <WorkspaceStatusCell workflow={displayLaborStatus(record.laborStatus) || '未知状态'} order={record.contractStatus || '未下发'} tone={record.laborStatus ?? undefined} />
  if (field === 'salesperson') return record.salesperson ? <div className="w-full min-w-0 overflow-hidden"><PersonBadge person={{ name: record.salesperson.name, unionId: record.salesperson.unionId }} highlightField="salesperson" /></div> : <span className="text-muted">未分配</span>
  if (field === 'quoter') return record.quoter ? <div className="w-full min-w-0 overflow-hidden"><PersonBadge person={{ name: record.quoter.name, unionId: record.quoter.unionId }} highlightField="quoter" /></div> : <span className="text-muted">未分配</span>
  if (field === 'finalAmount') return formatLaborAmount(record.finalAmount, 3)
  if (field === 'purchaseCost') return formatLaborAmount(record.purchaseCost)
  if (field === 'plateFee') return formatLaborAmount(record.plateFee)
  if (field === 'finalPlateFee') return formatLaborAmount(record.finalPlateFee)
  if (field === 'sampleFee') return formatLaborAmount(record.sampleFee ?? null)
  if (field === 'createdAt' || field === 'updatedAt') return formatBeijingDateTime(record[field]) || '—'
  if (field === 'recordId') return <AppRecordLink to={detailHref}><HighlightedText text={record.businessId || record.feishuRecordId || record.id} field="recordId" /></AppRecordLink>
  return record.syncStatus
}

