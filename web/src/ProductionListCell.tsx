import { ProductionListExtraCell } from './ProductionListExtraCell'
import { ProductionListProductImage, type ProductionAttachmentCellEdit } from './ProductionListAttachments'
import { formatBeijingDateTime } from './dateTime'
import { ProductionPersonValue } from './ProductionPersonValue'
import { WorkspaceStatusCell } from './WorkspaceStatusCell'
import { DataWorkspaceSelectTag } from './DataWorkspaceSelectTag'
import { productionStatusDisplayLabel } from '../../shared/production-order-workflow'
import { workspaceListTextClampStyle } from './workspaceListDensity'
import { productionFieldById, productionFieldValue, type ProductionListRecord } from './productionWorkspaceTypes'
import { ProductionSkuCell } from './ProductionSkuCell'
import { HighlightedText } from './SearchHighlight'

function personCell(person: ProductionListRecord['handler'], field: string) {
  return <ProductionPersonValue person={person ? { ...person, name: person.name || person.unionId } : null} highlightField={field} />
}

export function productionCell(field: string, record: ProductionListRecord, attachmentEdit: ProductionAttachmentCellEdit | undefined) {
  const label = productionFieldById.get(field)?.label
  if (label && record.supplierMissingDetails?.includes(label)) return <span className="font-medium text-danger">{field === 'orderQuantity' ? '未填写' : '未选择'}</span>
  if (field === 'image') return <ProductionListProductImage record={record} edit={attachmentEdit} />
  if (field === 'mabangOrder') return <span className="line-clamp-3 whitespace-pre-wrap break-all leading-5" style={workspaceListTextClampStyle} title={record.mabangOrder || undefined}>{record.mabangOrder ? <HighlightedText text={record.mabangOrder} field="mabangOrder" /> : '—'}</span>
  if (field === 'sku') return <ProductionSkuCell record={record} combined />
  if (field === 'businessSku') return <span className="block truncate" title={record.businessSku || undefined}>{record.businessSku ? <HighlightedText text={record.businessSku} field="businessSku" /> : '—'}</span>
  if (field === 'followerSku') return <ProductionSkuCell record={record} />
  if (field === 'productionRequirements') return <p className="line-clamp-3 whitespace-normal leading-5" style={workspaceListTextClampStyle} title={record.productionRequirements || undefined}>{record.productionRequirements ? <HighlightedText text={record.productionRequirements} field="productionRequirements" snippet /> : '未填写'}</p>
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
  if (field === 'recordId') {
    const idText = record.businessId || record.feishuRecordId || record.id
    return <span className="block truncate font-mono text-xs" title={idText}><HighlightedText text={idText} field="recordId" /></span>
  }
  return <ProductionListExtraCell field={field} record={record} edit={attachmentEdit} />
}
