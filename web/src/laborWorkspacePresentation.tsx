import { FileText, Gem } from 'lucide-react'
import { AppRecordLink } from './AppRecordLink'
import { formatBeijingDateTime } from './dateTime'
import { bindImageHover, useImagePreview } from './ImagePreview'
import { ListUrgentMark } from './ListUrgentMark'
import { PersonBadge } from './PersonBadge'
import { StatusBadge } from './StatusBadge'
import { displayContractStatus } from './contractTypes'
import { QuoteMaterialStyleCell } from './QuoteListControls'
import { laborIsUrgent } from '../../shared/labor-actions'
import { formatLaborAmount, laborRecordKey, type LaborListRecord } from './laborTypes'

export const laborActionLabels = {
  submit_review: '提交审核',
  urgent: '加急',
  withdraw_review: '撤回审核',
  withdraw_approval: '撤回审核',
  approve: '审核通过',
  return: '退回报价',
  return_to_follower: '退回跟单',
  update_labor: '更新工费',
  increase_labor: '涨价工费',
} as const

export const batchReasonCopy = {
  return: { title: '退回报价', message: '请填写退回原因后再继续。', confirmLabel: '退回报价' },
  return_to_follower: { title: '退回跟单', message: '请填写退回跟单原因后再继续。', confirmLabel: '退回跟单' },
} as const

export type LaborBatchReasonAction = keyof typeof batchReasonCopy

export function StatCard({ label, value, icon: Icon, selected, onClick }: { label: string; value: number; icon: typeof FileText; selected: boolean; onClick: () => void }) {
  return <button type="button" aria-pressed={selected} onClick={onClick} className={`min-h-[112px] rounded-lg border p-4 text-left transition ${selected ? 'border-[#6fb9aa] bg-[#ecfdf5] shadow-[inset_0_0_0_1px_rgba(16,185,129,0.16)]' : 'border-[#e5e7eb] bg-white hover:border-[#8fbcb0] hover:shadow-sm'}`}><span className="grid size-8 place-items-center rounded-md bg-[#ecfdf5] text-[#087f68]"><Icon size={17} /></span><strong className="mt-3 block text-[26px] font-semibold leading-none tabular-nums text-[#1f3038]">{value}</strong><span className="mt-1.5 block truncate whitespace-nowrap text-[13px] text-[#607078]">{label}</span></button>
}

function LaborListThumb({ record }: { record: LaborListRecord }) {
  const preview = useImagePreview()
  const urgent = laborIsUrgent(record.laborStatus, record.urgentAt)
  const name = `${record.sku || '工费记录'} 产品图`
  const image = record.image ? { url: record.image, name } : null
  return (
    <div className="mx-auto w-14">
      <div data-labor-list-thumb className="relative grid size-14 place-items-center overflow-hidden rounded-md bg-[#eaf8f3] text-[#087f68]">
        {image ? (
          <button type="button" aria-label={`放大查看 ${record.sku || record.feishuRecordId} 产品图`} onClick={(event) => { event.stopPropagation(); preview.open(image) }} {...bindImageHover(preview, image)} className="size-full cursor-zoom-in">
            <img src={image.url} alt={name} loading="lazy" decoding="async" className="size-full object-cover" />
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
  if (field === 'sku') return <span className="block truncate" title={record.sku ?? undefined}>{record.sku || '未填写'}</span>
  if (field === 'productionRequirements') {
    return <p className="line-clamp-3 whitespace-normal leading-5" title={record.productionRequirements ?? undefined}>{record.productionRequirements || '未填写'}</p>
  }
  if (field === 'relatedQuoteId') return record.relatedQuoteId ? <AppRecordLink to={`/quotes/${encodeURIComponent(record.relatedQuoteId)}`} className="max-w-full truncate font-mono text-xs text-[#087f68] underline decoration-[#b9d8cf] underline-offset-2 hover:text-[#066b58]" title={`打开报价 ${record.relatedQuoteId}`}>{record.relatedQuoteId}</AppRecordLink> : <span className="text-[#607078]">—</span>
  if (field === 'legacyLaborId') return record.legacyLaborId && record.legacyLaborUrl
    ? <a href={record.legacyLaborUrl} target="_blank" rel="noreferrer" onClick={(event) => event.stopPropagation()} className="font-mono text-xs text-[#087f68] underline decoration-[#b9d8cf] underline-offset-2 hover:text-[#066b58]" title="打开旧系统工费记录">{record.legacyLaborId}</a>
    : <span className="text-[#607078]">—</span>
  if (field === 'supplier') return record.supplierName || '未填写'
  if (field === 'quantity') return record.quantity || '未填写'
  if (field === 'laborType') return record.laborType || '未填写'
  if (field === 'laborStatus') return <StatusBadge>{record.laborStatus || '未知状态'}</StatusBadge>
  if (field === 'orderStatus') return <StatusBadge>{displayContractStatus(record.contractStatus)}</StatusBadge>
  if (field === 'quoter') return record.quoter ? <PersonBadge person={{ name: record.quoter.name, unionId: record.quoter.unionId }} /> : <span className="text-[#607078]">未分配</span>
  if (field === 'finalAmount') return formatLaborAmount(record.finalAmount)
  if (field === 'purchaseCost') return formatLaborAmount(record.purchaseCost)
  if (field === 'plateFee') return formatLaborAmount(record.plateFee)
  if (field === 'finalPlateFee') return formatLaborAmount(record.finalPlateFee)
  if (field === 'updatedAt') return formatBeijingDateTime(record.updatedAt) || '—'
  if (field === 'recordId') return <AppRecordLink to={detailHref}>{record.feishuRecordId || record.id}</AppRecordLink>
  return record.syncStatus
}

