import { ProductionListExtraCell } from './ProductionListExtraCell'
import { ProductionListProductImage, type ProductionAttachmentCellEdit } from './ProductionListAttachments'
import { formatBeijingDateTime } from './dateTime'
import { PersonBadge } from './PersonBadge'
import { StatusBadge } from './StatusBadge'
import { DataWorkspaceSelectTag } from './DataWorkspaceSelectTag'
import { productionStatusDisplayLabel } from '../../shared/production-order-workflow'
import { workspaceListTextClampStyle } from './workspaceListDensity'
import { productionFieldValue, type ProductionListRecord } from './productionWorkspaceTypes'

function personCell(person: ProductionListRecord['handler']) {
  if (!person) return <span className="text-[#607078]">未分配</span>
  return <PersonBadge person={{ unionId: person.unionId, name: person.name || person.unionId }} />
}

export function productionCell(field: string, record: ProductionListRecord, attachmentEdit: ProductionAttachmentCellEdit | undefined) {
  if (field === 'image') return <ProductionListProductImage record={record} edit={attachmentEdit} />
  if (field === 'mabangOrder') return <span className="line-clamp-3 whitespace-pre-wrap break-all leading-5" style={workspaceListTextClampStyle} title={record.mabangOrder || undefined}>{record.mabangOrder || '—'}</span>
  if (field === 'sku') {
    const source = record.followerSku ? '跟单 SKU' : record.businessSku ? '业务 SKU' : '未填写'
    return <span className="block truncate font-medium text-[#40525b]" title={`${record.sku || '未填写'} · 来源：${source}`}>{record.sku || '未填写'}</span>
  }
  if (field === 'businessSku') return <span className="block truncate" title={record.businessSku || undefined}>{record.businessSku || '—'}</span>
  if (field === 'followerSku') return <span className="block truncate" title={record.followerSku || undefined}>{record.followerSku || '—'}</span>
  if (field === 'productionRequirements') return <p className="line-clamp-3 whitespace-normal leading-5" style={workspaceListTextClampStyle}>{record.productionRequirements || '未填写'}</p>
  if (field === 'followerRequirements') return <p className="line-clamp-3 whitespace-normal leading-5" style={workspaceListTextClampStyle}>{record.followerRequirements || '未填写'}</p>
  if (field === 'orderType') return record.orderType ? <DataWorkspaceSelectTag value={record.orderType} /> : '—'
  if (field === 'status') return <StatusBadge status={record.outcome ?? record.status}>{productionStatusDisplayLabel(record.outcome ?? record.status, record.orderType, record.laborStatus)}</StatusBadge>
  if (field === 'orderStatus') return record.relatedQuoteAmbiguous ? <StatusBadge>关联工费记录不唯一</StatusBadge> : record.orderStatus ? <StatusBadge>{record.orderStatus}</StatusBadge> : '—'
  if (field === 'salePrice') return record.salePrice ? <span className="font-medium">{record.salePrice.amount}</span> : '—'
  if (field === 'saleCurrency') return productionFieldValue(field, record) ? <DataWorkspaceSelectTag value={productionFieldValue(field, record)} /> : '—'
  if (field === 'saleExchangeRate') {
    if (!record.salePrice) return '—'
    const price = record.salePrice
    return <span title={`1 ${price.currency} = ${price.exchangeRate} CNY`}>{price.exchangeRate}</span>
  }
  if (field === 'salePriceRmb') return record.salePrice ? <span className="font-medium">{record.salePrice.rmb}</span> : '—'
  if (field === 'sampleResult') return record.sampleResult ? <DataWorkspaceSelectTag value={record.sampleResult} /> : '—'
  if (field === 'handler') return personCell(record.handler)
  if (field === 'salesperson') return personCell(record.salesperson)
  if (field === 'quoter') return personCell(record.quoter ?? null)
  if (field === 'purchaser') return personCell(record.purchaser ?? null)
  if (field === 'supplier') return <span className="block truncate" title={record.supplier || undefined}>{record.supplier || '—'}</span>
  if (field === 'createMethod') return record.createMethodLabel ? <DataWorkspaceSelectTag value={record.createMethodLabel} /> : '—'
  if (field === 'createdAt') return formatBeijingDateTime(record.createdAt)
  if (field === 'recordId') return <span className="block truncate font-mono text-xs" title={record.businessId || record.feishuRecordId || record.id}>{record.businessId || record.feishuRecordId || record.id}</span>
  return <ProductionListExtraCell field={field} record={record} edit={attachmentEdit} />
}

