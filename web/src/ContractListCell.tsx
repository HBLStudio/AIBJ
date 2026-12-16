import { Gem } from 'lucide-react'
import { displayWorkspaceSyncStatus } from './workspaceSyncStatus'
import { AppRecordLink } from './AppRecordLink'
import { bindImageHover, useImagePreview } from './ImagePreview'
import { PersonBadge } from './PersonBadge'
import { StatusBadge } from './StatusBadge'
import { DataWorkspaceSelectTag } from './DataWorkspaceSelectTag'
import { QuoteMaterialStyleCell } from './QuoteListControls'
import { displayContractLaborType, displayContractStatus, formatLaborAmount, laborRecordKey, type ContractListRecord } from './contractTypes'
import { formatBeijingDateTime } from './dateTime'
import { DisplayImage } from './DisplayImage'
import { HighlightedText } from './SearchHighlight'

function ContractListThumb({ record }: { record: ContractListRecord }) {
  const preview = useImagePreview()
  if (!record.image) return <div className="mx-auto grid size-14 place-items-center overflow-hidden rounded-md bg-brand-surface text-brand"><Gem size={24} /></div>
  const name = `${record.sku || '合同记录'} 产品图`
  const image = { url: record.image, name }
  return <div className="mx-auto grid size-14 place-items-center overflow-hidden rounded-md bg-brand-surface text-brand"><button type="button" aria-label={`放大查看 ${record.sku || record.businessId || record.feishuRecordId} 产品图`} onClick={(event) => { event.stopPropagation(); preview.open(image) }} {...bindImageHover(preview, image)} className="size-full cursor-zoom-in"><DisplayImage src={record.image} size="thumb" alt={name} loading="lazy" decoding="async" className="size-full object-cover" /></button></div>
}

export function contractCell(field: string, record: ContractListRecord) {
  const detailHref = `/supplier-contracts/${encodeURIComponent(laborRecordKey(record))}`
  if (field === 'image') return <ContractListThumb record={record} />
  if (field === 'materialStyle') return <QuoteMaterialStyleCell material={record.material} style={record.style} />
  if (field === 'sku') return <span className="block break-all" title={record.sku ?? undefined}>{record.sku ? <HighlightedText text={record.sku} field="sku" /> : '未填写'}</span>
  if (field === 'productionRequirements') {
    return <p className="whitespace-pre-wrap break-words leading-5" title={record.productionRequirements ?? undefined}>{record.productionRequirements ? <HighlightedText text={record.productionRequirements} field="productionRequirements" snippet /> : '未填写'}</p>
  }
  if (field === 'supplier') return record.supplierName ? <HighlightedText text={record.supplierName} field="supplier" /> : '未填写'
  if (field === 'quoter') return record.quoter ? <PersonBadge person={{ name: record.quoter.name, unionId: record.quoter.unionId }} highlightField="quoter" /> : <span className="text-muted">未分配</span>
  if (field === 'purchaser') return record.purchaser ? <PersonBadge person={{ name: record.purchaser.name, unionId: record.purchaser.unionId }} highlightField="purchaser" /> : <span className="text-muted">未分配</span>
  if (field === 'laborType') {
    const laborType = displayContractLaborType(record.laborType)
    return laborType ? <DataWorkspaceSelectTag value={laborType} /> : '—'
  }
  if (field === 'quantity') return record.quantity || '未填写'
  if (field === 'finalPrice') return formatLaborAmount(record.finalPrice, 3)
  if (field === 'finalPlateFee') return formatLaborAmount(record.finalPlateFee)
  if (field === 'sampleFee') return formatLaborAmount(record.sampleFee ?? null)
  if (field === 'contractStatus') return <StatusBadge status={record.contractStatus ?? '未下发'}>{displayContractStatus(record.contractStatus)}</StatusBadge>
  if (field === 'ownerConfirmedAt') return formatBeijingDateTime(record.ownerConfirmedAt) || '—'
  if (field === 'exportedAt') return formatBeijingDateTime(record.exportedAt) || '—'
  if (field === 'voidedAt') return formatBeijingDateTime(record.voidedAt) || '—'
  if (field === 'updatedAt') return formatBeijingDateTime(record.updatedAt) || '—'
  if (field === 'recordId') return <AppRecordLink to={detailHref}><HighlightedText text={record.businessId || record.feishuRecordId || record.id} field="recordId" /></AppRecordLink>
  return displayWorkspaceSyncStatus(record.syncStatus)
}

export const contractLeftAligned = new Set(['productionRequirements', 'supplier', 'quoter', 'purchaser', 'recordId'])
export const contractRightAligned = new Set(['finalPrice', 'finalPlateFee', 'sampleFee'])
