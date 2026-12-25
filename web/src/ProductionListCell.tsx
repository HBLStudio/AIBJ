import { ProductionListExtraCell } from './ProductionListExtraCell'
import { ProductionListProductImage, type ProductionAttachmentCellEdit } from './ProductionListAttachments'
import { formatBeijingDateTime } from './dateTime'
import { ProductionPersonValue } from './ProductionPersonValue'
import { WorkspaceStatusCell } from './WorkspaceStatusCell'
import { DataWorkspaceSelectTag } from './DataWorkspaceSelectTag'
import { productionStatusDisplayLabel } from '../../shared/production-order-workflow'
import { isProductionTimelinessColumn } from '../../shared/production-custom-export'
import { workspaceListTextClampStyle } from './workspaceListDensity'
import { isMissingSupplierDetail, productionFieldValue, type ProductionListRecord } from './productionWorkspaceTypes'
import { ProductionSkuCell } from './ProductionSkuCell'
import { ProductionMabangCell } from './ProductionMabangCell'
import { HighlightedText } from './SearchHighlight'
import { LoaderCircle, Sparkles } from 'lucide-react'

function personCell(person: ProductionListRecord['handler'], field: string) {
  return <ProductionPersonValue person={person ? { ...person, name: person.name || person.unionId } : null} highlightField={field} />
}

export function productionCell(field: string, record: ProductionListRecord, attachmentEdit: ProductionAttachmentCellEdit | undefined, skuGeneration?: { busy: boolean; disabled: boolean; draftPending: boolean; onGenerate: () => void }) {
  if (isMissingSupplierDetail(record, field)) return <span className="font-medium text-danger">{field === 'orderQuantity' ? '未填写' : '未选择'}</span>
  if (field === 'image') return <ProductionListProductImage record={record} edit={attachmentEdit} />
  if (field === 'mabangOrder') return record.mabangOrder ? <ProductionMabangCell key={record.mabangOrder} value={record.mabangOrder} /> : '—'
  if (field === 'sku') return <ProductionSkuCell record={record} combined />
  if (field === 'businessSku') return <span className="block truncate" title={record.businessSku || undefined}>{record.businessSku ? <HighlightedText text={record.businessSku} field="businessSku" /> : '—'}</span>
  if (field === 'followerSku') return <ProductionSkuCell record={record} />
  if (field === 'productionRequirements') return <p className="line-clamp-3 whitespace-normal leading-5" style={workspaceListTextClampStyle} title={record.productionRequirements || undefined}>{record.productionRequirements ? <HighlightedText text={record.productionRequirements} field="productionRequirements" snippet /> : '未填写'}</p>
  if (field === 'aiGeneratedSku') return <div className="flex min-w-0 items-center gap-2 text-left" aria-busy={skuGeneration?.busy || undefined}>
    <p className="line-clamp-3 min-w-0 flex-1 whitespace-pre-wrap break-words leading-5" style={workspaceListTextClampStyle} title={record.aiGeneratedSku || undefined}>{record.aiGeneratedSku || '尚未生成'}</p>
    <button type="button" disabled={!skuGeneration || skuGeneration.busy || skuGeneration.disabled || skuGeneration.draftPending} aria-label={skuGeneration?.busy ? '正在生成SKU' : 'AI生成SKU'} title={skuGeneration?.busy ? '生成期间此单元格不可编辑' : skuGeneration?.draftPending ? '请先保存或取消此格的手动修改' : '仅根据本单「跟单生产要求」生成SKU'} onPointerDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); skuGeneration?.onGenerate() }} onDoubleClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()} className="inline-flex min-h-8 shrink-0 items-center justify-center gap-1.5 rounded-md border border-brand/25 bg-brand/5 px-2.5 text-xs font-medium text-brand transition-colors hover:bg-brand/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:cursor-wait disabled:opacity-60">
      {skuGeneration?.busy ? <LoaderCircle aria-hidden="true" size={14} className="animate-spin" /> : <Sparkles aria-hidden="true" size={14} />}
      {skuGeneration?.busy ? '生成中…' : 'AI生成SKU'}
    </button>
  </div>
  if (field === 'followerRequirements') return <p className="line-clamp-3 whitespace-normal leading-5" style={workspaceListTextClampStyle} title={record.followerRequirements || undefined}>{record.followerRequirements ? <HighlightedText text={record.followerRequirements} field="followerRequirements" snippet /> : '未填写'}</p>
  if (field === 'orderType') return record.orderType ? <DataWorkspaceSelectTag value={record.orderType} /> : '—'
  if (field === 'status') return <WorkspaceStatusCell tone={record.outcome ?? record.status} workflow={productionStatusDisplayLabel(record.outcome ?? record.status, record.orderType, record.laborStatus)} order={record.relatedQuoteAmbiguous ? '关联工费记录不唯一' : record.orderStatus} />
  if (field === 'salePrice') return record.salePrice ? <span className="font-medium">{record.salePrice.amount}</span> : '—'
  if (field === 'saleCurrency') return productionFieldValue(field, record) ? <DataWorkspaceSelectTag value={productionFieldValue(field, record)} /> : '—'
  if (field === 'saleExchangeRate') {
    if (!record.salePrice) return '—'
    const price = record.salePrice
    return <span title={`1 ${price.currency} = ${price.exchangeRate} CNY`}>{price.exchangeRate}</span>
  }
  if (field === 'salePriceRmb') return record.salePrice ? <span className="font-medium">{record.salePrice.rmb}</span> : '—'
  if (field === 'sampleResult') return record.sampleResult ? <DataWorkspaceSelectTag value={record.sampleResult} /> : '—'
  if (field === 'handler') return personCell(record.handler, 'handler')
  if (field === 'salesperson') return personCell(record.salesperson, 'salesperson')
  if (field === 'quoter') return personCell(record.quoter ?? null, 'quoter')
  if (field === 'purchaser') return personCell(record.purchaser ?? null, 'purchaser')
  if (field === 'supplier') return <span className="block truncate" title={record.supplier || undefined}>{record.supplier ? <HighlightedText text={record.supplier} field="supplier" /> : '—'}</span>
  if (field === 'createMethod') return record.createMethodLabel ? <DataWorkspaceSelectTag value={record.createMethodLabel} /> : '—'
  if (field === 'createdAt' || field === 'updatedAt' || field === 'pushedAt') return formatBeijingDateTime(record[field]) || '—'
  if (isProductionTimelinessColumn(field)) return productionFieldValue(field, record)
  if (field === 'recordId') {
    const idText = record.businessId || record.feishuRecordId || record.id
    return <span className="block truncate font-mono text-xs" title={idText}><HighlightedText text={idText} field="recordId" /></span>
  }
  return <ProductionListExtraCell field={field} record={record} edit={attachmentEdit} />
}
